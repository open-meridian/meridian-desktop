'use strict';
// A desktop window is one BaseWindow holding two WebContentsViews (spec, decision 1):
// - the strip, loaded from the application (app://desk/), the only view with a preload. It names what the window
//   shows (deployment, plugin) and holds the controls; for the bar it also holds the deployments, the desktop
//   layouts, the shortcut and Quit;
// - under it, the deployment view, in that deployment's partition, with no preload, no Node, no IPC and no
//   <webview>, showing a page top-level: a plugin's full page on its own host, entered through
//   `/plugins/{instance}/enter` (the default, requirement 2 as amended 2026-12-08), or a dashboard page: a plugin's
//   area page (`/plugins/{instance}?level=&tab=`), or for the bar, the dashboard's bar page (`/bar`) in a panel
//   beneath the strip (requirement 7). A dashboard that has no bar page shows the plugins home there instead.
// A page never draws the strip, and the two share no DOM and no channel.
const path = require('node:path');
const { BaseWindow, WebContentsView, screen, app } = require('electron');
const {
  onDeployment, areaInstance, pluginInstance, openedFromBar, openedFromBarPage, staysInBar, onDashboardAt, fullPagePath, BAR_PAGE,
} = require('./origins');
const { snap, centredIn } = require('./snap');

// The dashboard's sign-in and sign-out, as a window's path.
const SIGNING = /^\/sign-(in|out)(\?|$)/;
const PRELOAD = path.join(__dirname, '..', 'preload', 'strip.js');
const STRIP = { bar: 84, plugin: 36, dashboard: 36 };
const MIN = { minWidth: 320, minHeight: 200 };
// The bar's panel, the bar page beneath the strip, opens no less than H high (widgets spec requirement 21).
const PANEL = 640;
const SIZE = { bar: { width: 420, height: STRIP.bar + PANEL }, plugin: { width: 1100, height: 760 }, dashboard: { width: 1100, height: 760 } };

const STRIP_PREFS = {
  preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
  webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, spellcheck: false, devTools: !app.isPackaged,
};
function pagePrefs(partition) {
  return {
    partition, contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
    safeDialogs: true, navigateOnDragDrop: false, spellcheck: false, devTools: !app.isPackaged,
  };
}

class Desk {
  // hooks: partitionFor(deployment) -> partition name, hardened; openOutside(url); notify(); onClosed(win);
  // onSignedOut(deployment, win), when a page of the deployment has signed the person out; metSessionEnd(win), when a
  // window's page has gone to the dashboard's sign-in (session-end.js)
  constructor(hooks) { this.hooks = hooks; this.all = new Set(); this.notices = new Map(); }

  byStrip(webContents) { return [...this.all].find((w) => w.strip.webContents === webContents) || null; }
  ofKind(kind) { return [...this.all].filter((w) => w.kind === kind); }
  bar() { return this.ofKind('bar')[0] || null; }

  // A window given no place opens centred on the display of the window it was opened from, or else the bar's.
  open(kind, deployment, target, { bounds, pinned, near } = {}) {
    const placed = kind === 'bar' || (bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y))
      ? bounds : this.placeNear(near, bounds || SIZE[kind]);
    const win = new DeskWindow(this, kind, deployment, target, { bounds: placed, pinned });
    this.all.add(win);
    return win;
  }

  placeNear(near, size) {
    const from = [near, this.bar()].find((w) => w && this.all.has(w) && !w.win.isDestroyed());
    if (!from) return size;
    return centredIn(size, screen.getDisplayMatching(from.win.getBounds()).workArea);
  }

  // What every strip of a deployment shows, for example a certificate to accept or a sign-in to do in the browser.
  setNotice(deploymentId, notice) {
    if (notice) this.notices.set(deploymentId, notice); else this.notices.delete(deploymentId);
    for (const w of this.all) if (w.deployment?.id === deploymentId || w.kind === 'bar') w.update();
  }
}

// A view whose page is still there: Electron leaves a view without its webContents once the page has ended.
const alive = (v) => !!v && !!v.webContents && !v.webContents.isDestroyed();

class DeskWindow {
  constructor(desk, kind, deployment, target, { bounds, pinned }) {
    this.desk = desk; this.kind = kind; this.deployment = deployment; this.stripHeight = STRIP[kind];
    const size = bounds || SIZE[kind];
    this.win = new BaseWindow({
      ...size, ...MIN, frame: false, show: true, backgroundColor: '#111318',
      title: kind === 'bar' ? 'Meridian Desktop' : 'Meridian Desktop window',
    });
    if (pinned) this.win.setAlwaysOnTop(true, 'floating');
    this.strip = new WebContentsView({ webPreferences: STRIP_PREFS });
    this.win.contentView.addChildView(this.strip);
    this.strip.webContents.loadURL(`app://desk/${kind === 'bar' ? 'bar' : 'frame'}.html`);
    if (deployment) this.attach(deployment, target);
    this.layout();
    this.win.on('resize', () => this.layout());
    this.win.on('moved', () => this.snapNow());
    if (process.platform === 'linux') {
      let timer = null;
      this.win.on('move', () => { clearTimeout(timer); timer = setTimeout(() => this.snapNow(), 200); });
    }
    this.win.on('closed', () => {
      for (const v of [this.view, this.strip]) if (alive(v)) v.webContents.close();
      desk.all.delete(this);
      desk.hooks.onClosed(this);
    });
  }

  // The deployment view: replaced when the bar switches deployment.
  attach(deployment, target) {
    const old = this.view;
    this.view = null;
    if (old) { this.win.contentView.removeChildView(old); if (alive(old)) old.webContents.close(); }
    if (this.deployment?.id !== deployment.id) this.barMissing = false;
    this.deployment = deployment;
    this.view = new WebContentsView({ webPreferences: pagePrefs(this.desk.hooks.partitionFor(deployment)) });
    this.win.contentView.addChildView(this.view);
    this.unfit();
    this.openPanel();
    this.guard(this.view.webContents);
    this.attempted = new URL(target || '/', deployment.address).href;
    // The level a full page was entered at, which a desktop layout keeps with its path.
    const level = new URL(this.attempted).searchParams.get('level');
    this.level = ['admin', 'write', 'read'].includes(level) ? level : null;
    this.view.webContents.loadURL(this.attempted).catch(() => {});
    this.layout();
    this.update();
  }

  guard(wc) {
    const address = () => this.deployment.address;
    let at = null; // where the current main-frame navigation is now: the URL it began at, or last redirected to
    this.signingOut = false; // the page posted the dashboard's sign-out, and its answer is on the way
    // A page sent to the dashboard's sign-in has met the end of its session, unless it is signing out.
    const toSignIn = (url) => { if (!this.signingOut && onDashboardAt(address(), url, '/sign-in')) this.desk.hooks.metSessionEnd?.(this); };
    wc.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      at = details.url;
      const u = new URL(details.url);
      if (u.origin === address() && u.pathname === '/sign-out') this.signingOut = true;
      toSignIn(details.url);
    });
    // Signed out on any of the deployment's pages: the desktop closes its windows and shows sign-in (requirement 19).
    // The window counts as signing out until the desktop has begun to, so no session's end is taken from it meanwhile.
    wc.on('did-navigate', (_event, url) => {
      if (!this.signingOut) return;
      if (new URL(url).pathname === '/sign-out') { this.signingOut = false; return; } // refused there: still signed in
      setImmediate(() => { this.signingOut = false; this.desk.hooks.onSignedOut?.(this.deployment, this); });
    });
    // The bar shows the bar page. A link followed there opens in a window of its own, except the bar page's own
    // search and pages, and Sign out.
    const onBarPage = () => this.kind === 'bar' && !this.barMissing && onDashboardAt(address(), wc.getURL(), BAR_PAGE);
    wc.on('will-frame-navigate', (event) => {
      const url = event.url;
      if (url === 'about:blank' || url === 'about:srcdoc') return;
      if (!onDeployment(address(), url)) { event.preventDefault(); this.desk.hooks.openOutside(url); return; }
      if (!event.isMainFrame || this.kind !== 'bar') return;
      if (onBarPage()) {
        if (!staysInBar(address(), url)) { event.preventDefault(); this.openFromBarPage(url); }
      } else if (areaInstance(address(), url)) {
        event.preventDefault();
        this.desk.hooks.openPlugin(this.deployment, openedFromBar(address(), url), { near: this });
      }
    });
    wc.on('did-redirect-navigation', (details) => { if (details.isMainFrame) { at = details.url; toSignIn(details.url); } });
    wc.on('will-redirect', (event) => {
      // Sent to the dashboard's home, after signing in or out: the bar shows the bar page instead.
      if (event.isMainFrame && this.kind === 'bar' && !this.barMissing && onDashboardAt(address(), event.url, '/')) {
        event.preventDefault();
        setImmediate(() => this.show(BAR_PAGE));
        return;
      }
      if (onDeployment(address(), event.url)) return;
      event.preventDefault();
      const from = at && onDeployment(address(), at) ? new URL(at).pathname : '';
      if (event.isMainFrame && from === '/sign-in') {
        // Firm sign-in (OIDC) goes through the person's browser, and the hand-off to the desktop is L2.
        this.desk.setNotice(this.deployment.id, { kind: 'browser-sign-in' });
      } else if (event.isMainFrame) {
        this.desk.hooks.openOutside(event.url);
      }
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (!onDeployment(address(), url)) this.desk.hooks.openOutside(url);
      else if (onBarPage()) this.openFromBarPage(url);
      else if (areaInstance(address(), url)) this.desk.hooks.openPlugin(this.deployment, this.kind === 'bar' ? openedFromBar(address(), url) : pathOf(url), { near: this });
      else this.desk.hooks.openPage(this.deployment, url, { near: this });
      return { action: 'deny' };
    });
    // INTERIM(v32): a dashboard with no bar page answers /bar with 404 and the bar shows its plugins home, with openedFromBar's rule for its links. Ends when the desktop reads the bar page's markup.
    wc.on('did-navigate', (_event, url, code) => {
      if (this.kind !== 'bar' || code !== 404 || !onDashboardAt(address(), url, BAR_PAGE)) return;
      this.barMissing = true;
      setImmediate(() => this.show('/'));
    });
    // A page cannot quit or close its window: Electron ends a view whose page calls window.close(), so the window
    // opens the page again in a new view (requirement 19's Quit is the desktop's own).
    const view = this.view;
    wc.on('destroyed', () => {
      if (this.win.isDestroyed() || this.view !== view) return;
      setImmediate(() => { if (!this.win.isDestroyed() && this.view === view) this.attach(this.deployment, this.attempted); });
    });
    // What the window last tried to show: the page it reached, or the one that failed to load. A navigation the
    // desktop stopped (a link opened in a window of its own) is aborted, and leaves it as it was.
    wc.on('did-navigate', (_event, url) => { if (!url.startsWith('chrome-error:')) this.attempted = url; });
    // The last path the window showed that is not the dashboard's sign-in or sign-out: what a desktop layout keeps.
    const shown = () => { const p = this.currentPath(); if (p && !SIGNING.test(p)) this.lastShown = p; };
    wc.on('did-navigate', shown);
    wc.on('did-navigate-in-page', shown);
    wc.on('did-fail-load', (_event, code, _text, url, isMainFrame) => { if (isMainFrame && code !== -3 && url) this.attempted = url; });
    wc.on('did-navigate', () => this.update());
    wc.on('did-navigate-in-page', () => this.update());
    wc.on('page-title-updated', () => this.update());
  }

  // A link followed on the bar page, opened as it is in a window of its own (origins.js, openedFromBarPage).
  openFromBarPage(url) {
    const to = openedFromBarPage(this.deployment.address, url);
    if (to?.kind === 'plugin') this.desk.hooks.openPlugin(this.deployment, to.path, { near: this });
    else this.desk.hooks.openPage(this.deployment, to ? to.path : url, { near: this });
  }

  // Show a path of the deployment's dashboard in the window's view.
  show(path) {
    if (!alive(this.view)) return;
    this.view.webContents.loadURL(new URL(path, this.deployment.address).href).catch(() => {});
  }

  // Load again what the window last tried to show: a reload of Chromium's error page would reload the error.
  retry() {
    if (!alive(this.view)) return;
    this.view.webContents.loadURL(this.attempted || this.deployment.address).catch(() => {});
  }

  // The bar with no deployment open has no view, removed by the bar's own action.
  detach() {
    if (!this.view) return;
    const old = this.view;
    this.view = null; this.deployment = null;
    this.win.contentView.removeChildView(old);
    if (alive(old)) old.webContents.close();
    this.layout();
  }

  layout() {
    if (this.kind === 'bar' && !this.view) this.fit();
    const { width, height } = this.win.getContentBounds();
    // With no view, the strip is all the window shows, so it covers all of it (a maximised bar keeps its size).
    const h = this.view ? Math.min(this.stripHeight, height) : height;
    this.strip.setBounds({ x: 0, y: 0, width, height: h });
    if (this.view) this.view.setBounds({ x: 0, y: h, width, height: Math.max(0, height - h) });
  }

  // The bar with no deployment open is only its strip: the window takes the strip's height, so nothing shows below
  // the form, and takes its own height back when a deployment's view opens.
  fit() {
    if (this.win.isMaximized() || this.win.isFullScreen()) return;
    const { width, height } = this.win.getContentBounds();
    if (this.heightWithView == null) { this.heightWithView = height; this.win.setMinimumSize(MIN.minWidth, STRIP.bar); }
    if (height !== this.stripHeight) this.win.setContentSize(width, this.stripHeight);
  }

  unfit() {
    if (this.heightWithView == null) return;
    const { width } = this.win.getContentBounds();
    this.win.setMinimumSize(MIN.minWidth, MIN.minHeight);
    this.win.setContentSize(width, this.heightWithView);
    this.heightWithView = null;
  }

  // The bar with a deployment's view: the strip over the panel, the bar page, which is no less than PANEL high
  // whatever height the strip takes, within the display's work area. The window grows and shrinks with the strip by
  // `grownBy`, so the panel keeps its height.
  openPanel(grownBy = 0) {
    if (this.kind !== 'bar' || !this.view || this.win.isMaximized() || this.win.isFullScreen()) return;
    const area = screen.getDisplayMatching(this.win.getBounds()).workArea;
    const least = Math.min(this.stripHeight + PANEL, area.height);
    this.win.setMinimumSize(MIN.minWidth, least);
    const b = this.win.getBounds();
    const height = Math.min(Math.max(b.height + grownBy, least), area.height);
    if (height === b.height) return;
    this.win.setBounds({ ...b, y: Math.max(area.y, Math.min(b.y, area.y + area.height - height)), height });
  }

  // Where the window is, at the height it has with a view: what a desktop layout keeps, even while the bar is only its strip.
  bounds() {
    const b = this.win.getBounds();
    return this.heightWithView == null ? b : { ...b, height: b.height - this.win.getContentBounds().height + this.heightWithView };
  }

  setStripHeight(px) {
    const base = STRIP[this.kind];
    const before = this.stripHeight;
    this.stripHeight = Math.max(base, Math.min(Math.round(px), 420));
    this.openPanel(this.stripHeight - before);
    this.layout();
  }

  // Where the window shows now, as a path on the deployment's dashboard host it opens again at: the path itself, or
  // for a full page its way in at its path and level. Null for nothing, or a page between the two.
  currentPath() { return alive(this.view) ? this.pathAt(this.view.webContents.getURL()) : null; }

  // The path a desktop layout keeps of the window: the one it shows, or, sent to sign in when its session ended, the
  // one it showed before.
  keptPath() {
    const p = this.currentPath();
    return p && SIGNING.test(p) ? this.lastShown ?? null : p;
  }

  // The path the window shows, or while its first page is still on its way, the one it was opened at: what opening a
  // desktop layout finds an open window by.
  shownOrOpening() {
    if (!alive(this.view)) return null;
    return this.view.webContents.getURL() ? this.currentPath() : this.pathAt(this.attempted);
  }

  pathAt(url) {
    if (!url || !onDeployment(this.deployment.address, url)) return null;
    const u = new URL(url);
    return u.origin === this.deployment.address ? `${u.pathname}${u.search}` : fullPagePath(this.deployment.address, url, this.level);
  }

  info() {
    const url = alive(this.view) ? this.view.webContents.getURL() : '';
    const instance = this.deployment ? areaInstance(this.deployment.address, url) || pluginInstance(this.deployment.address, url) : null;
    return {
      kind: this.kind, pinned: this.win.isAlwaysOnTop(),
      deployment: this.deployment ? { id: this.deployment.id, name: this.deployment.name, colour: this.deployment.colour, address: this.deployment.address } : null,
      instance, path: this.currentPath(),
      notice: this.deployment ? this.desk.notices.get(this.deployment.id) || null : null,
    };
  }

  update() { if (!this.strip.webContents.isDestroyed()) this.strip.webContents.send('desk:update'); this.desk.hooks.notify?.(this); }

  snapNow() {
    if (this.win.isDestroyed() || this.win.isMaximized() || this.win.isFullScreen()) return;
    const bounds = this.win.getBounds();
    const others = [...this.desk.all].filter((w) => w !== this && !w.win.isDestroyed() && !w.win.isMinimized()).map((w) => w.win.getBounds());
    const area = screen.getDisplayMatching(bounds).workArea;
    const snapped = snap(bounds, others, area);
    if (snapped.x !== bounds.x || snapped.y !== bounds.y) this.win.setBounds(snapped);
  }
}

function pathOf(url) { const u = new URL(url); return `${u.pathname}${u.search}`; }

module.exports = { Desk, STRIP, PANEL, BAR_PAGE };
