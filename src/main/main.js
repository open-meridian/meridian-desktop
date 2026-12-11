'use strict';
// Meridian Desktop's main process: the app:// pages, the windows, the partitions, desktop layouts, the global
// shortcut and updates.
// spec/the-desktop-shows-the-same-pages (meridian-design), L1 of its decision 8.
const fs = require('node:fs');
const path = require('node:path');
const { app, protocol, ipcMain, shell, dialog, globalShortcut } = require('electron');
const { Store } = require('./store');
const { Desk, BAR_PAGE } = require('./windows');
const { Layouts } = require('./layouts');
const { SessionEnd, SESSION_FACTS } = require('./session-end');
const { Shortcut } = require('./shortcut');
const { refusal } = require('../renderer/keys');
const partitions = require('./partitions');
const updates = require('./updates');
const build = require('./build');
const pkg = require('../../package.json');
const { mayOpenOutside, signInCheckPath } = require('./origins');

const profile = app.commandLine.getSwitchValue('user-data-dir');
if (profile) app.setPath('userData', path.resolve(profile));
if (!app.requestSingleInstanceLock()) app.exit(0);

app.enableSandbox();
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }]);

const PAGES = path.join(__dirname, '..', 'renderer');
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; "
  + "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function log(line) { process.stdout.write(`${line}\n`); }

let store, desk, layouts, shortcut, sessionEnd;
const held = new Map(); // deployment id -> certificate verifications waiting on the person

// The person's answer to every held verification of a deployment: yes only for the certificate they accepted.
function answerHeld(id, accepted) {
  for (const h of held.get(id) || []) h.answer(accepted !== null && h.seen === accepted);
  held.delete(id);
}

function hardeningHooks() {
  return {
    store,
    onCertificate: (deployment, tell, answer) => {
      if (!held.has(deployment.id)) held.set(deployment.id, []);
      held.get(deployment.id).push({ seen: tell.seen, answer });
      desk.setNotice(deployment.id, { ...tell, kind: 'certificate', change: tell.kind });
    },
    askNotifications: async (deployment, origin) => {
      const { response } = await dialog.showMessageBox({
        type: 'question', buttons: ['Allow', 'Don\'t allow'], defaultId: 1, cancelId: 1,
        message: `Allow notifications from ${origin}?`, detail: `On ${deployment.name}. You can change this by removing the deployment.`,
      });
      store.allowNotifications(deployment.id, origin, response === 0);
      return response === 0;
    },
    // A request of a page, redirected or answered, that may say the deployment's session has ended.
    onAnswer: (deployment, details) => sessionEnd?.answered(deployment, details),
  };
}

function partitionFor(deployment) {
  partitions.forDeployment(deployment, hardeningHooks());
  return partitions.partitionOf(deployment);
}

function openOutside(url) { if (mayOpenOutside(url)) shell.openExternal(url); }
function openPlugin(deployment, target, opts) { return desk.open('plugin', deployment, target, opts); }
function openPage(deployment, target, opts) { return desk.open('dashboard', deployment, target, opts); }
function openWindow(deployment, target, opts) {
  return /^\/plugins\/[^/?]+(\/enter)?\/?(\?|$)/.test(target) ? openPlugin(deployment, target, opts) : openPage(deployment, target, opts);
}

// Whether the person has a session on the deployment: the dashboard sends somebody without one to /sign-in.
async function signedIn(deployment, target) {
  try {
    const ses = partitions.forDeployment(deployment, hardeningHooks());
    const res = await ses.fetch(new URL(signInCheckPath(target), deployment.address).href, { redirect: 'manual' });
    // Followed or not, a redirect from a page that needs a session is the way to sign-in.
    const redirected = res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
    const landed = res.url ? new URL(res.url).pathname : '';
    return !redirected && landed !== '/sign-in';
  } catch (failed) {
    // Electron's fetch refuses a redirect under `manual` by throwing: the page sent the person to sign in.
    if (/redirect/i.test(failed.message)) return false;
    log(`sign-in check on ${deployment.name}: ${failed.message}`);
    return true; // unreachable or refused: the windows open and say why
  }
}

// The dashboard's answer to its session's own facts route, read as a page of the deployment reads it: through the
// deployment's own partition, so with its own session and nothing more. The answer is never drawn or logged.
async function sessionFacts(deployment) {
  const ses = partitions.forDeployment(deployment, hardeningHooks());
  const res = await ses.fetch(new URL(SESSION_FACTS, deployment.address).href, { redirect: 'manual', cache: 'no-store' });
  return { status: res.status, body: res.status === 200 ? await res.json().catch(() => null) : null };
}

// The deployment's sign-in, in one small window that closes once the person has signed in, and then `then`.
function openSignIn(deployment, then) {
  const win = openPage(deployment, '/sign-in', { bounds: { width: 520, height: 640 } });
  win.afterSignIn = then;
  return win;
}

function onWindowUpdate(win) {
  sessionEnd?.shown(win);
  const p = win.currentPath();
  if (win.afterSignIn && p && !p.startsWith('/sign-in')) {
    const then = win.afterSignIn;
    win.afterSignIn = null;
    win.win.close();
    then();
  }
}

// Signed out on one of a deployment's pages (requirement 19): the desktop offers to save the desktop layout, closes
// that deployment's windows, and shows sign-in in the bar, the one sign-in window.
const signingOut = new Set();
// A sign-out of the deployment on its way: posted from one of its pages, or the desktop closing its windows for it.
const signingOutOf = (id) => signingOut.has(id) || [...desk.all].some((w) => w.deployment?.id === id && w.signingOut);
async function onSignedOut(deployment) {
  if (!deployment || signingOut.has(deployment.id)) return;
  signingOut.add(deployment.id);
  sessionEnd.forget(deployment.id);
  try {
    const theirs = [...desk.all].filter((w) => w.kind !== 'bar' && w.deployment?.id === deployment.id);
    if (theirs.some((w) => !w.win.isDestroyed() && w.currentPath())) {
      const name = layouts.current || `Before signing out, ${stamp(new Date())}`;
      const { response } = await dialog.showMessageBox({
        type: 'question', buttons: ['Save', 'Don\'t save'], defaultId: 0, cancelId: 1,
        message: `Save the desktop layout before ${deployment.name}'s windows close?`,
        detail: `The windows open now are saved as "${name}".`,
      });
      if (response === 0) layouts.save(name);
    }
    for (const w of theirs) if (!w.win.isDestroyed()) w.win.close();
    const bar = desk.bar();
    if (bar && store.deployment(deployment.id)) { store.setActive(deployment.id); bar.attach(store.deployment(deployment.id), '/sign-in'); }
  } finally { signingOut.delete(deployment.id); }
}
function stamp(d) {
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

// The bar brought forward, by the global shortcut or a second launch. Until the strip has its search box, the shortcut
// focuses the bar itself.
function bringBarForward() {
  const bar = desk?.bar();
  if (!bar || bar.win.isDestroyed()) return;
  if (bar.win.isMinimized()) bar.win.restore();
  bar.win.show();
  bar.win.focus();
  if (!bar.strip.webContents.isDestroyed()) bar.strip.webContents.focus();
}

// Quit, labelled as the operating system labels it (requirement 19).
const QUIT = process.platform === 'win32' ? 'Exit' : 'Quit';

// The strips' requests. Only a strip's own top frame, loaded from app://desk/, is answered.
function stripOf(event) {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame || !frame.url.startsWith('app://desk/')) return null;
  return desk.byStrip(event.sender);
}

function barState() {
  return {
    deployments: store.deployments().map(({ id, name, colour, address }) => ({ id, name, colour, address })),
    active: store.data.active, layouts: layouts.names(), launchLayout: store.data.launchLayout,
    shortcut: shortcut.state, quit: QUIT,
  };
}

const ACTIONS = {
  close: (w) => w.win.close(),
  minimize: (w) => w.win.minimize(),
  maximize: (w) => (w.win.isMaximized() ? w.win.unmaximize() : w.win.maximize()),
  pin: (w) => { w.win.setAlwaysOnTop(!w.win.isAlwaysOnTop(), 'floating'); w.update(); },
  duplicate: (w) => { if (w.kind !== 'bar' && w.currentPath()) openWindow(w.deployment, w.currentPath(), { near: w }); },
  reload: (w) => w.retry(),
  height: (w, px) => w.setStripHeight(Number(px) || 0),
  openInBrowser: (w) => w.deployment && openOutside(w.deployment.address),
  acceptCertificate: (w) => {
    const notice = desk.notices.get(w.deployment?.id);
    if (!notice || notice.kind !== 'certificate') return;
    store.pin(w.deployment.id, notice.seen);
    desk.setNotice(w.deployment.id, null);
    answerHeld(w.deployment.id, notice.seen);
  },
  dismissNotice: (w) => { if (!w.deployment) return; answerHeld(w.deployment.id, null); desk.setNotice(w.deployment.id, null); },
};
const BAR_ACTIONS = {
  quit: () => { app.quit(); },
  addDeployment: (w, form) => {
    const added = store.addDeployment(form || {});
    store.setActive(added.id);
    w.attach(added, BAR_PAGE);
    return barState();
  },
  removeDeployment: (w, id) => {
    for (const each of [...desk.all]) if (each.kind !== 'bar' && each.deployment?.id === id) each.win.close();
    store.removeDeployment(id);
    sessionEnd.forget(id);
    const next = store.deployment(store.data.active);
    if (next) w.attach(next, BAR_PAGE); else w.detach();
    return barState();
  },
  selectDeployment: (w, id) => { const d = store.deployment(id); if (d) { store.setActive(id); w.attach(d, BAR_PAGE); } return barState(); },
  saveLayout: (w, name) => { layouts.save(name); return barState(); },
  openLayout: async (w, name) => { await layouts.open(String(name)); return barState(); },
  renameLayout: (w, names) => { layouts.rename(String(names?.from), names?.to); return barState(); },
  removeLayout: async (w, name) => { await layouts.remove(String(name)); return barState(); },
  markForLaunch: (w, name) => { layouts.markForLaunch(typeof name === 'string' && name ? name : null); return barState(); },
  exportLayout: async (w, name) => { await layouts.exportTo(String(name)); return barState(); },
  importLayout: async () => { await layouts.importFrom(); return barState(); },
  setShortcut: (w, accelerator) => {
    const chosen = typeof accelerator === 'string' && accelerator.length <= 64 ? accelerator : null;
    store.data.shortcut = chosen;
    store.save();
    shortcut.set(chosen);
    desk.bar()?.update(); // the bar says what is set now, or why not, however the change came
    return barState();
  },
};

function wireIpc() {
  ipcMain.handle('desk:info', (event) => {
    const w = stripOf(event);
    if (!w) return null;
    return { ...w.info(), bar: w.kind === 'bar' ? barState() : null, version: app.getVersion(), build: build.label(pkg), platform: process.platform };
  });
  ipcMain.handle('desk:act', async (event, action, arg) => {
    const w = stripOf(event);
    if (!w || typeof action !== 'string') return { refused: 'not a strip' };
    const act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : (w.kind === 'bar' && Object.hasOwn(BAR_ACTIONS, action) ? BAR_ACTIONS[action] : null);
    if (!act) return { refused: `no action ${action}` };
    try { return { done: (await act(w, arg)) ?? null }; } catch (failed) { return { refused: failed.message }; }
  });
}

function servePages() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    if (url.host !== 'desk') return new Response('not found', { status: 404 });
    const file = path.normalize(path.join(PAGES, decodeURIComponent(url.pathname)));
    if (!file.startsWith(PAGES + path.sep) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
    return new Response(fs.readFileSync(file), {
      headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'content-security-policy': PAGE_CSP, 'x-content-type-options': 'nosniff' },
    });
  });
}

// Every web contents: no <webview>, no window the desktop did not make, nothing loaded outside its own rules.
app.on('web-contents-created', (_event, wc) => {
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (app.isPackaged) wc.on('devtools-opened', () => wc.closeDevTools());
});

app.whenReady().then(() => {
  app.setAboutPanelOptions(build.about(pkg));
  store = new Store(app.getPath('userData'));
  desk = new Desk({
    partitionFor, openOutside, openPlugin, openPage, notify: onWindowUpdate, onSignedOut,
    metSessionEnd: (w) => sessionEnd.met(w, true), onClosed: (w) => { if (w.kind === 'bar') app.quit(); },
  });
  layouts = new Layouts({ store, desk, openWindow, signedIn, openSignIn });
  sessionEnd = new SessionEnd({ desk, layouts, signedIn, openSignIn, signingOut: signingOutOf, facts: sessionFacts });
  shortcut = new Shortcut(globalShortcut, bringBarForward);
  shortcut.set(store.data.shortcut);
  if (shortcut.state.refused) log(refusal(shortcut.state.accelerator, process.platform));
  servePages();
  wireIpc();
  const active = store.deployment(store.data.active);
  const bar = desk.open('bar', active, BAR_PAGE, { bounds: store.data.last?.bar?.bounds });
  // The desktop layout marked to open at launch opens with the bar, once its deployments are signed in.
  if (store.data.launchLayout) layouts.open(store.data.launchLayout).catch((f) => log(f.message));
  updates.start(log);
  if (process.env.MERIDIAN_DESKTOP_TEST === '1' && !app.isPackaged) {
    globalThis.desktop = { store, desk, layouts, shortcut, partitions, bar, openPlugin, openWindow, signedIn, sessionEnd };
  }
});

app.on('before-quit', () => { if (layouts) layouts.keepLast(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
app.on('second-instance', bringBarForward);
