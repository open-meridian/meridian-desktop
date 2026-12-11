// The L1 done-when checks of spec/the-desktop-shows-the-same-pages (meridian-design), driven by Playwright.
// Run in order: each builds on the profile the one before left.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  launch, profile, windows, page, pluginPage, strip, deploymentA, standIn, certificate, until, barGeometry, barShot, REPO,
  signIn, onBarPage, signInInBar, listedIn, barLink, follow,
} from './harness.mjs';

test.describe.configure({ mode: 'serial' });

let A, B, oidc, app, dir;
const opened = (app) => app.evaluate(() => globalThis.openedOutside);
const areaOf = (i) => (u) => { const x = new URL(u); return x.origin === A.address && x.pathname === `/plugins/${i}`; };

// The bar's view of A: the bar page, or on a dashboard from before it (CI's released chart), the plugins home.
const barOfA = () => page(app, (u) => new URL(u).origin === A.address && ['/bar', '/'].includes(new URL(u).pathname), 'the bar\'s view of A');

test.beforeAll(async () => {
  A = await deploymentA();
  B = await standIn({ name: 'second' });
  oidc = await standIn({ name: 'firm', oidc: true });
  dir = profile();
});
test.afterAll(async () => {
  if (app) await app.close().catch(() => {});
  for (const s of [A, B, oidc]) await s?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('on first run the bar is only its form: no part of the window is left without a view', async () => {
  const fresh = profile();
  const shots = path.join(REPO, 'test-results', 'bar-shots');
  const first = await launch(fresh);
  // Waits for the bar's geometry to pass `check`, then pictures the window; the picture is taken red or green.
  const settle = async (what, check, shot) => {
    let g;
    try { g = await until(what, async () => { const now = await barGeometry(first); return check(now) ? now : null; }, 10_000); }
    catch (late) { await barShot(first, path.join(shots, shot)); throw new Error(`${late.message}: ${JSON.stringify(await barGeometry(first))}`); }
    await barShot(first, path.join(shots, shot));
    return g;
  };
  // The window is the strip's height, the form's own (as the strip asks it, between its base and its cap), and the
  // strip covers all of it.
  const onlyTheForm = (g) => !g.view && g.strip.y === 0 && g.strip.height === g.content.height
    && g.content.height === Math.max(84, Math.min(g.asked, 420));
  try {
    const bar = await strip(first);
    await bar.waitForSelector('#add input[name=address]');
    const alone = await settle('the bar to be only its form', onlyTheForm, '1-first-run.png');

    // A deployment added: its view opens below the strip and fills the window, which takes its size back.
    await bar.fill('#add input[name=address]', B.address);
    await bar.click('#add button[type=submit]');
    await page(first, (u) => new URL(u).origin === B.address, 'the bar\'s view of B');
    // The bar page's panel beneath the strip is 640 high, whatever height the strip takes.
    await settle('the view to fill the window', (g) => g.view && g.view.y === g.strip.height && g.view.x === 0
      && g.view.width === g.content.width && g.strip.height + g.view.height === g.content.height
      && g.view.height === 640 && g.content.width === alone.content.width, '2-deployment-added.png');

    // Removed again: the bar is only its form once more.
    await bar.click('#remove');
    await settle('the bar to be only its form again', onlyTheForm, '3-deployment-removed.png');
  } finally {
    await first.close();
    fs.rmSync(fresh, { recursive: true, force: true });
  }
});

test('a deployment is added, and its local account signs in inside the window', async () => {
  app = await launch(dir);
  const bar = await strip(app);
  await bar.fill('#add input[name=address]', A.address);
  await bar.fill('#add input[name=name]', 'Deployment A');
  await bar.click('#add button[type=submit]');
  const view = await page(app, (u) => new URL(u).origin === A.address, 'the bar\'s view of A');
  await signInInBar(view, A.person);
});

test('a build the release workflow did not mark signed says so on the bar', async () => {
  const bar = await strip(app);
  await until('the bar\'s build label', async () => (await bar.textContent('#build')) === 'Unsigned build' && await bar.isVisible('#build'));
});

test('after sign-in the bar shows the bar page, whose link opens every plugin the person may open on its area page, in a window', async () => {
  const view = await barOfA();
  // A stand-in has the bar page; CI's released chart is from before it, and shows its plugins home.
  if (!A.real) expect(new URL(view.url()).pathname).toBe('/bar');
  const before = view.url();
  const listed = await listedIn(view);
  // Every plugin launched for the run is listed; every one listed is opened below.
  expect(listed).toEqual(expect.arrayContaining(A.instances));
  expect(listed.length).toBeGreaterThan(0);
  for (const instance of listed) {
    await follow(app, view, barLink(view, instance, 'area'));
    const area = await page(app, areaOf(instance), `${instance}'s area page`);
    // Top-level: the window's own page is the dashboard's area page; the plugin page is framed on its own host.
    const host = `${instance}.plugins.${new URL(A.address).hostname}`;
    const framed = await pluginPage(area, instance, A.address);
    expect(areaOf(instance)(area.url())).toBe(true);
    expect(new URL(framed.url()).hostname).toBe(host);
    // The bar still shows what it showed: the area page opened in a window, not inside the bar.
    expect(view.url()).toBe(before);
  }
  const wins = await windows(app);
  for (const instance of listed) expect(wins.some((w) => w.kind === 'plugin' && w.path?.startsWith(`/plugins/${instance}`))).toBe(true);
});

test('no page finds require, process or a bridge; the strips are the only views with one', async () => {
  let checked = 0, pluginHosts = 0;
  for (const p of app.context().pages()) {
    const url = p.url();
    for (const frame of p.frames()) {
      const found = await frame.evaluate(() => ['require', 'process', 'desk', 'electron', 'ipcRenderer', 'module', 'Buffer']
        .filter((name) => typeof globalThis[name] !== 'undefined')).catch(() => null);
      if (found === null) continue;
      if (url.startsWith('app://desk/') && frame === p.mainFrame()) expect(found).toEqual(['desk']);
      else { expect(found, `${frame.url()} in ${url}`).toEqual([]); checked++; }
      if (frame.url().includes('.plugins.')) pluginHosts++;
    }
  }
  const wins = (await windows(app)).filter((w) => w.kind === 'plugin');
  // The bar's page; each area window's page and the plugin page it frames; each full page.
  const full = wins.filter((w) => w.url && w.url.includes('.plugins.')).length;
  expect(checked).toBeGreaterThanOrEqual(1 + 2 * (wins.length - full) + full);
  expect(pluginHosts).toBeGreaterThanOrEqual(wins.length);
});

test('another origin opens in the person\'s browser, never in a window', async () => {
  const instance = (await windows(app)).find((w) => w.kind === 'plugin').path.split('/')[2].split('?')[0];
  const area = await page(app, areaOf(instance));
  const before = area.url();
  await area.evaluate(() => { location.href = 'https://example.org/from-the-page'; });
  await until('the link outside', async () => (await opened(app)).includes('https://example.org/from-the-page'));
  await area.evaluate(() => window.open('https://example.org/a-new-window'));
  await until('the window outside', async () => (await opened(app)).includes('https://example.org/a-new-window'));
  expect(area.url()).toBe(before);
  expect((await windows(app)).every((w) => !w.url || !w.url.startsWith('https://example.org'))).toBe(true);
});

test('two windows dragged near each other snap edge to edge', async () => {
  const result = await app.evaluate(() => {
    const [a, b] = [...globalThis.desktop.desk.all].filter((w) => w.kind === 'plugin');
    a.win.setBounds({ x: 100, y: 120, width: 600, height: 420 });
    b.win.setBounds({ x: 707, y: 150, width: 500, height: 400 });
    b.win.emit('moved');
    return b.win.getBounds();
  });
  expect(result.x).toBe(700);
});

test('two deployments keep their sessions apart', async () => {
  const bar = await strip(app);
  await bar.click('button[data-open=add]');
  await bar.fill('#add input[name=address]', B.address);
  await bar.click('#add button[type=submit]');
  const view = await page(app, (u) => new URL(u).origin === B.address, 'the bar\'s view of B');
  await signInInBar(view, B.person);
  await view.waitForSelector('#cookies');
  const jars = await app.evaluate(async () => {
    const out = {};
    for (const d of globalThis.desktop.store.deployments()) {
      const ses = globalThis.desktop.partitions.forDeployment(d, {});
      out[d.address] = (await ses.cookies.get({})).map((c) => c.domain.replace(/^\./, ''));
    }
    return out;
  });
  const hostA = new URL(A.address).hostname, hostB = new URL(B.address).hostname;
  expect(jars[A.address]).toContain(hostA);
  expect(jars[A.address]).not.toContain(hostB);
  expect(jars[B.address]).toEqual([hostB]);
  expect(await view.textContent('#cookies')).not.toContain('meridian_session=');
  await bar.selectOption('#deployments', { label: 'Deployment A' });
  await barOfA();
});

test('the bar opens a plugin at the level its link names on its full page, top-level on its own host, the frame naming it', async () => {
  const view = await barOfA();
  const offered = onBarPage(view) ? await listedIn(view)
    : await view.$$eval('li[data-instance] a.plugin-level:not([data-level="admin"])', (as) => as.map((a) => a.closest('li').dataset.instance));
  test.skip(!offered.length, 'the deployment offers no plugin at Open or View to this person');
  const instance = offered[0];
  const href = await follow(app, view, barLink(view, instance, 'full'));
  const level = new URL(href, A.address).searchParams.get('level');
  const host = `${instance}.plugins.${new URL(A.address).hostname}`;
  const full = await page(app, (u) => new URL(u).hostname === host && !new URL(u).pathname.startsWith('/.meridian/'), `${instance}'s full page`);
  // Top-level: the window's own page is the plugin's, with no dashboard page around it.
  expect(full.frames().length).toBe(1);
  const named = await until('the full page\'s frame naming it', () => app.evaluate(async (_e, h) => {
    const w = [...globalThis.desktop.desk.all].find((x) => x.kind === 'plugin' && x.view.webContents.getURL().includes(h));
    return w ? w.strip.webContents.executeJavaScript("document.getElementById('what').textContent") : null;
  }, host));
  expect(named).toBe(`· ${instance}`);
  const kept = (await windows(app)).find((w) => w.url?.includes(host));
  expect(kept.path).toMatch(new RegExp(`^/plugins/${instance}/enter\\?path=`));
  expect(new URLSearchParams(kept.path.split('?')[1]).get('level')).toBe(level);
});

// Windows opened by `act`, waited for, checked by `check` and closed again, so later checks see only the plugins'.
async function opening(act, what) {
  const before = new Set((await windows(app)).map((w) => w.id));
  await act();
  const added = await until(what, async () => {
    const now = (await windows(app)).filter((w) => !before.has(w.id) && w.path);
    return now.length ? now : null;
  });
  await app.evaluate((_e, ids) => { for (const w of globalThis.desktop.desk.all) if (ids.includes(w.win.id)) w.win.close(); }, added.map((w) => w.id));
  return added;
}

test('the bar page\'s other links open in windows of their own: Connected clients in a dashboard window; its search stays in the bar', async () => {
  const view = await barOfA();
  test.skip(A.real && !onBarPage(view), 'this dashboard is from before the bar page');
  expect(new URL(view.url()).pathname).toBe('/bar');
  const shown = view.url();
  const clients = await opening(() => follow(app, view, 'a[href="/delegations"]'), 'Connected clients\' window');
  expect(clients.map((w) => [w.kind, w.path])).toEqual([['dashboard', '/delegations']]);
  // A link that leaves the bar page in the same window, the mark's link to the dashboard's home, opens a window too.
  const home = await opening(() => follow(app, view, 'header a.brand'), 'the home\'s window');
  expect(home.map((w) => [w.kind, w.path])).toEqual([['dashboard', '/']]);
  expect(view.url()).toBe(shown);
  // Search is the bar page's own: it stays in the bar.
  const instance = (await listedIn(view))[0];
  await app.evaluate((_e, words) => globalThis.desktop.desk.bar().view.webContents.executeJavaScript(
    `(() => { const f = document.querySelector('form.om-search'); f.querySelector('input[name=search]').value = ${JSON.stringify(words)}; f.requestSubmit(); })()`), instance);
  await until('the search in the bar', () => new URL(view.url()).searchParams.get('search') === instance);
  expect(new URL(view.url()).pathname).toBe('/bar');
  expect(await listedIn(view)).toContain(instance);
  await app.evaluate(() => { const b = globalThis.desktop.desk.bar(); b.show('/bar'); });
  await until('the bar page again', () => view.url() === shown);
});

test('a plugin window opened from the bar opens on the bar\'s display', async () => {
  const view = await barOfA();
  const instance = (await listedIn(view))[0];
  // The display the bar is on, as the screen answers it here: the right half of this machine's work area.
  const area = await app.evaluate(({ screen }) => {
    const real = screen.getPrimaryDisplay().workArea;
    const half = { x: real.x + Math.floor(real.width / 2), y: real.y, width: Math.floor(real.width / 2), height: real.height };
    globalThis.realDisplayMatching = screen.getDisplayMatching;
    screen.getDisplayMatching = (rect) => ({ ...globalThis.realDisplayMatching.call(screen, rect), workArea: half });
    return half;
  });
  try {
    const [win] = await opening(() => follow(app, view, barLink(view, instance, 'area')), `${instance}'s window`);
    const b = win.bounds;
    const inside = b.x >= area.x && b.y >= area.y && b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height;
    expect(inside, `${JSON.stringify(b)} in ${JSON.stringify(area)}`).toBe(true);
    expect(Math.abs(b.x + b.width / 2 - (area.x + area.width / 2))).toBeLessThanOrEqual(1);
  } finally {
    await app.evaluate(({ screen }) => { screen.getDisplayMatching = globalThis.realDisplayMatching; });
  }
});

test('a desktop layout is saved, and opening it puts back each window: its path, bounds and pin', async () => {
  const saved = await app.evaluate(() => {
    const plugins = [...globalThis.desktop.desk.all].filter((w) => w.kind === 'plugin');
    plugins[0].win.setAlwaysOnTop(true, 'floating');
    return plugins.map((w) => ({ path: w.currentPath(), bounds: w.win.getBounds(), pinned: w.win.isAlwaysOnTop() }));
  });
  const bar = await strip(app);
  await bar.click('button[data-open=saveas]');
  await bar.fill('#saveas input[name=name]', 'Morning');
  await bar.click('#saveas button[type=submit]');
  await until('the desktop layout saved', () => app.evaluate(() => !!globalThis.desktop.store.data.layouts.Morning));
  await app.close();
  app = await launch(dir);
  expect((await windows(app)).filter((w) => w.kind !== 'bar')).toEqual([]);
  const relaunchBar = await strip(app);
  await relaunchBar.selectOption('#layouts', 'Morning');
  await relaunchBar.click('#open');
  const back = await until('every window back', async () => {
    const wins = (await windows(app)).filter((w) => w.kind === 'plugin' && w.path);
    return wins.length === saved.length ? wins : null;
  });
  for (const s of saved) {
    const w = back.find((b) => b.path === s.path);
    expect(w, `${s.path} in ${JSON.stringify(back)}`).toBeTruthy();
    expect(w.bounds).toEqual(s.bounds);
    expect(w.pinned).toBe(s.pinned);
  }
});

test('a window whose plugin is gone shows the dashboard\'s refusal in place', async () => {
  await app.evaluate(() => {
    const { store } = globalThis.desktop;
    const id = store.byAddress(store.deployments()[0].address).id;
    store.data.layouts.Gone = { windows: [{ deployment: id, path: '/plugins/gone-plugin?level=admin', bounds: { x: 50, y: 60, width: 700, height: 500 }, display: null, pinned: false, snapGroup: null }], bar: null };
    store.save();
    globalThis.desktop.desk.bar().update();
  });
  const bar = await strip(app);
  await bar.selectOption('#layouts', 'Gone');
  await bar.click('#open');
  const refused = await page(app, areaOf('gone-plugin'), 'the lost plugin\'s window');
  await expect(refused.locator('body')).toContainText('No plugin gone-plugin runs in this deployment');
});

test('a desktop layout exported and imported on a fresh profile opens the same way, after sign-in', async () => {
  const file = path.join(dir, 'morning.json');
  await app.evaluate((_e, f) => globalThis.desktop.layouts.exportTo('Morning', f), file);
  const exported = fs.readFileSync(file, 'utf8');
  expect(exported).not.toMatch(/meridian_session|password|pins/);
  const expected = JSON.parse(exported).windows;
  await app.close();
  const fresh = profile();
  app = await launch(fresh);
  await app.evaluate((_e, f) => globalThis.desktop.layouts.importFrom(f), file);
  const bar = await strip(app);
  await app.evaluate(() => globalThis.desktop.layouts.open('Morning'));
  const signInView = await page(app, (u) => new URL(u).origin === A.address && new URL(u).pathname === '/sign-in', 'one sign-in window');
  await signIn(signInView, A.person);
  const back = await until('the imported desktop layout\'s windows', async () => {
    const wins = (await windows(app)).filter((w) => w.kind === 'plugin' && w.path);
    return wins.length === expected.length ? wins : null;
  });
  for (const e of expected) expect(back.find((w) => w.path === e.path)?.bounds).toEqual(e.bounds);
  await app.close();
  app = null;
  fs.rmSync(fresh, { recursive: true, force: true });
});

test('a deployment that signs in through a firm\'s identity provider says to use the browser', async () => {
  const fresh = profile();
  app = await launch(fresh);
  const bar = await strip(app);
  await bar.fill('#add input[name=address]', oidc.address);
  await bar.click('#add button[type=submit]');
  // The bar page sends somebody not signed in to the dashboard's sign-in, which leaves for the provider.
  await bar.waitForSelector('[data-notice="browser-sign-in"]');
  expect(app.context().pages().some((p) => p.url().includes('identity.example.invalid'))).toBe(false);
  expect((await opened(app)).some((u) => u.includes('identity.example.invalid'))).toBe(false);
  await app.close();
  app = null;
});

test('a dashboard from before the bar page shows its plugins home in the bar, as before', async () => {
  const older = await standIn({ name: 'older', bar: false });
  const fresh = profile();
  app = await launch(fresh);
  try {
    const bar = await strip(app);
    await bar.fill('#add input[name=address]', older.address);
    await bar.click('#add button[type=submit]');
    const view = await page(app, (u) => new URL(u).origin === older.address && new URL(u).pathname === '/', 'the older dashboard\'s home');
    await signInInBar(view, older.person);
    expect(new URL(view.url()).pathname).toBe('/');
    const [win] = await opening(() => follow(app, view, barLink(view, older.instances[0], 'area')), 'the plugin\'s window');
    expect(win.kind).toBe('plugin');
    expect(win.path).toBe(`/plugins/${older.instances[0]}?level=admin`);
  } finally {
    await app.close();
    app = null;
    fs.rmSync(fresh, { recursive: true, force: true });
    await older.close();
  }
});

test('a self-signed certificate is pinned when accepted, and a changed one is refused with both fingerprints', async () => {
  const fresh = profile();
  let pinned = await standIn({ name: 'pinned', tls: certificate('pinned', fresh) });
  const port = pinned.port;
  app = await launch(fresh);
  const bar = await strip(app);
  await bar.fill('#add input[name=address]', pinned.address);
  await bar.click('#add button[type=submit]');
  // The bar is narrow, so its fingerprints are behind a click: present, and read from the notice.
  await bar.waitForSelector('[data-notice="certificate"] code[data-fingerprint="seen"]', { state: 'attached' });
  const first = await bar.textContent('code[data-fingerprint="seen"]');
  await bar.click('button[data-act="acceptCertificate"]');
  const view = await page(app, (u) => new URL(u).origin === pinned.address, 'the pinned deployment');
  await view.waitForSelector('#name');
  expect(await app.evaluate(() => globalThis.desktop.store.deployments()[0].pins)).toEqual([first]);

  // The same address, now answering with another certificate.
  await pinned.close();
  const https = await import('node:https');
  const second = certificate('pinned', fresh);
  pinned = await new Promise((resolve) => {
    const s = https.createServer({ key: second.key, cert: second.cert }, (req, res) => { res.end('<p id="changed">served</p>'); });
    s.listen(port, '127.0.0.1', () => resolve({ close: () => new Promise((r) => { s.closeAllConnections(); s.close(r); }) }));
  });
  await view.evaluate(() => { location.reload(); }).catch(() => {});
  await bar.waitForSelector('code[data-fingerprint="pinned"]', { state: 'attached' });
  expect(await bar.textContent('code[data-fingerprint="pinned"]')).toBe(first);
  expect(await bar.textContent('code[data-fingerprint="seen"]')).not.toBe(first);
  expect(await view.locator('#changed').count()).toBe(0);
  // Refused: "Not now" answers the held verification no, and the page never loads.
  await bar.click('button[data-act="dismissNotice"]');
  await until('the refusal', () => app.context().pages().some((p) => p.url().startsWith('chrome-error:')));
  expect(await app.evaluate(() => globalThis.desktop.store.deployments()[0].pins)).toEqual([first]);
  await app.close();
  app = null;
  await pinned.close();
  fs.rmSync(fresh, { recursive: true, force: true });
});

// The bar's own part, on a fresh profile with deployment A signed in.
async function freshWithA() {
  const fresh = profile();
  app = await launch(fresh);
  const bar = await strip(app);
  await bar.fill('#add input[name=address]', A.address);
  await bar.fill('#add input[name=name]', 'Deployment A');
  await bar.click('#add button[type=submit]');
  const view = await page(app, (u) => new URL(u).origin === A.address, 'the bar\'s view of A');
  await signInInBar(view, A.person);
  return { fresh, bar, view };
}
// A plugin opened from the bar as the person opens it, on its area page; the window it opened.
async function openFromBar(instance) {
  const before = (await windows(app)).filter((w) => w.kind === 'plugin').length;
  const view = await barOfA();
  await follow(app, view, barLink(view, instance, 'area'));
  return until(`${instance}'s window`, async () => {
    const wins = (await windows(app)).filter((w) => w.kind === 'plugin' && w.path);
    return wins.length > before ? wins : null;
  });
}
// The person's answers to the desktop's own questions: each question is kept, and answered with `response`.
const answering = (response) => app.evaluate(({ dialog }, r) => {
  globalThis.asked = [];
  dialog.showMessageBox = async (...args) => { globalThis.asked.push(args.find((a) => a && a.message)); return { response: r, checkboxChecked: false }; };
}, response);
const done = async (fresh) => { await app.close(); app = null; fs.rmSync(fresh, { recursive: true, force: true }); };

test('the desktop layouts menu renames and removes a layout, and the one marked opens with the bar at launch', async () => {
  const { fresh, bar } = await freshWithA();
  try {
    await openFromBar(A.instances[0]);
    await bar.click('button[data-open=saveas]');
    await bar.fill('#saveas input[name=name]', 'Opening');
    await bar.click('#saveas button[type=submit]');
    await until('saved', () => app.evaluate(() => !!globalThis.desktop.store.data.layouts.Opening));
    const saved = await app.evaluate(() => globalThis.desktop.store.data.layouts.Opening.windows);

    await bar.selectOption('#layouts', 'Opening');
    await bar.click('button[data-open=rename]');
    await bar.fill('#rename input[name=name]', 'Start');
    await bar.click('#rename button[type=submit]');
    await until('renamed', () => app.evaluate(() => {
      const { layouts } = globalThis.desktop.store.data;
      return !!layouts.Start && !layouts.Opening;
    }));
    await bar.selectOption('#layouts', 'Start');
    await bar.click('#atlaunch');
    await until('marked to open at launch', () => app.evaluate(() => globalThis.desktop.store.data.launchLayout === 'Start'));
    expect(await bar.getAttribute('#atlaunch', 'aria-pressed')).toBe('true');

    // Relaunched: the bar, and with it the marked layout's windows, already signed in.
    await app.close();
    app = await launch(fresh);
    const back = await until('the marked layout\'s windows', async () => {
      const wins = (await windows(app)).filter((w) => w.kind === 'plugin' && w.path);
      return wins.length === saved.length ? wins : null;
    });
    expect(back.map((w) => w.path).sort()).toEqual(saved.map((w) => w.path).sort());
    expect((await windows(app)).filter((w) => w.kind === 'bar').length).toBe(1);

    // Removed, after the person says so: gone, and nothing opens at launch.
    await answering(0);
    const again = await strip(app);
    await again.selectOption('#layouts', 'Start');
    await again.click('#remove-layout');
    await until('removed', () => app.evaluate(() => !globalThis.desktop.store.data.layouts.Start));
    expect(await app.evaluate(() => globalThis.desktop.store.data.launchLayout)).toBeNull();
    expect((await app.evaluate(() => globalThis.asked)).length).toBe(1);
  } finally { await done(fresh); }
});

test('a desktop layout saved on three displays opens on the displays there are, every window on screen', async () => {
  const { fresh } = await freshWithA();
  try {
    const shown = await app.evaluate(({ screen }, i) => {
      const { store } = globalThis.desktop;
      const id = store.deployments()[0].id;
      // Three displays side by side, each window half way across and down its own; this machine has fewer.
      const right = Math.max(...screen.getAllDisplays().map((d) => d.bounds.x + d.bounds.width));
      const displays = [right + 100, right + 2020, right + 3940].map((x) => ({ x, y: 0, width: 1920, height: 1080 }));
      store.data.layouts.Three = {
        windows: displays.map((d) => ({ deployment: id, path: `/plugins/${i}?level=admin`, bounds: { x: d.x + 960, y: 540, width: 900, height: 500 }, display: d, pinned: false, snapGroup: null })),
        bar: null,
      };
      store.save();
      return screen.getAllDisplays().map((d) => d.workArea);
    }, A.instances[0]);
    await app.evaluate(() => globalThis.desktop.layouts.open('Three'));
    const placed = await until('three windows', async () => {
      const wins = (await windows(app)).filter((w) => w.kind === 'plugin');
      return wins.length === 3 ? wins : null;
    });
    for (const w of placed) {
      const on = shown.some((a) => w.bounds.x >= a.x && w.bounds.y >= a.y && w.bounds.x + w.bounds.width <= a.x + a.width && w.bounds.y + w.bounds.height <= a.y + a.height);
      expect(on, `${JSON.stringify(w.bounds)} on ${JSON.stringify(shown)}`).toBe(true);
    }
  } finally { await done(fresh); }
});

// Every window but the bar, as the main process knows it: which window, where, and pinned or not.
const notBar = async () => (await windows(app)).filter((w) => w.kind !== 'bar').map(({ id, path, bounds, pinned }) => ({ id, path, bounds, pinned }))
  .sort((a, b) => a.id - b.id);

test('opening a desktop layout makes the screen match it: a window already there is kept and put back, the rest close', async () => {
  const { fresh, bar } = await freshWithA();
  try {
    const [first] = await openFromBar(A.instances[0]);
    await app.evaluate(() => globalThis.desktop.layouts.save('Match'));
    const saved = await app.evaluate(() => globalThis.desktop.store.data.layouts.Match.windows);
    expect(saved.length).toBe(1);
    // The person moves and pins that window, and opens another.
    await app.evaluate((_e, id) => {
      const w = [...globalThis.desktop.desk.all].find((x) => x.win.id === id);
      const b = w.win.getBounds();
      w.win.setBounds({ ...b, x: b.x + 40, y: b.y + 30, width: b.width - 60 });
      w.win.setAlwaysOnTop(true, 'floating');
    }, first.id);
    await openFromBar(A.instances[A.instances.length > 1 ? 1 : 0]);
    expect((await notBar()).length).toBe(2);

    await app.evaluate(() => globalThis.desktop.desk.bar().update());
    await bar.selectOption('#layouts', 'Match');
    await bar.click('#open');
    const matched = await until('the screen as the layout has it', async () => {
      const now = await notBar();
      return now.length === 1 && now[0].id === first.id && now[0].pinned === false ? now : null;
    }, 10_000).catch(async (late) => { throw new Error(`${late.message}: ${JSON.stringify(await notBar())}`); });
    expect(matched).toEqual([{ id: first.id, path: saved[0].path, bounds: saved[0].bounds, pinned: false }]);

    // Opened again, from the bar and twice at once: nothing changes.
    await bar.click('#open');
    await bar.click('#open');
    await app.evaluate(() => Promise.all([globalThis.desktop.layouts.open('Match'), globalThis.desktop.layouts.open('Match')]));
    await new Promise((r) => setTimeout(r, 1500));
    expect(await notBar()).toEqual(matched);

    // Its window closed, the layout opened twice at once opens it once, the second finding it still loading.
    await app.evaluate((_e, id) => [...globalThis.desktop.desk.all].find((x) => x.win.id === id).win.close(), first.id);
    await until('closed', async () => (await notBar()).length === 0);
    await app.evaluate(() => {
      const { desk } = globalThis.desktop;
      const open = desk.open.bind(desk);
      globalThis.windowsOpened = 0;
      desk.open = (...args) => { globalThis.windowsOpened += 1; return open(...args); };
    });
    await app.evaluate(() => Promise.all([globalThis.desktop.layouts.open('Match'), globalThis.desktop.layouts.open('Match')]));
    const reopened = await until('the window back', async () => {
      const now = await notBar();
      return now.length === 1 && now[0].path ? now : null;
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(await notBar()).toEqual(reopened);
    expect(await app.evaluate(() => globalThis.windowsOpened)).toBe(1);
  } finally { await done(fresh); }
});

test('a desktop layout\'s sign-in left undone leaves the windows as they were; done, the windows not in the layout close', async () => {
  const { fresh } = await freshWithA();
  try {
    const [first] = await openFromBar(A.instances[0]);
    // The layout: that window, and a window on B, where the person is not signed in.
    await app.evaluate((_e, { address, instance }) => {
      const { store, layouts } = globalThis.desktop;
      const b = store.addDeployment({ address, name: 'B' });
      const layout = layouts.capture();
      layout.windows.push({ deployment: b.id, path: `/plugins/${instance}?level=admin`, bounds: { x: 80, y: 90, width: 700, height: 500 }, display: null, pinned: false, snapGroup: null });
      store.data.layouts.Both = layout;
      store.save();
    }, { address: B.address, instance: B.instances[0] });
    const [, extra] = await openFromBar(A.instances[A.instances.length > 1 ? 1 : 0]);
    const before = await notBar();
    expect(before.map((w) => w.id)).toEqual([first.id, extra.id]);

    // Sign-in to B is asked for, and the person closes it: every window stays as it was, and none opens.
    const signInWindow = () => app.evaluate(() => [...globalThis.desktop.desk.all].find((w) => w.afterSignIn)?.win.id ?? null);
    await app.evaluate(() => globalThis.desktop.layouts.open('Both'));
    await until('the sign-in window', signInWindow);
    await app.evaluate(() => [...globalThis.desktop.desk.all].find((w) => w.afterSignIn).win.close());
    await until('the sign-in window closed', async () => !(await signInWindow()));
    await new Promise((r) => setTimeout(r, 1000));
    expect(await notBar()).toEqual(before);

    // Opened again and signed in: the layout's windows, the one kept, and the window not in it closed.
    await app.evaluate(() => globalThis.desktop.layouts.open('Both'));
    const view = await page(app, (u) => new URL(u).origin === B.address && new URL(u).pathname === '/sign-in', 'B\'s sign-in');
    await signIn(view, B.person);
    const after = await until('the layout\'s windows', async () => {
      const now = (await windows(app)).filter((w) => w.kind !== 'bar');
      return now.length === 2 && now.every((w) => w.path) && !now.some((w) => w.id === extra.id) ? now : null;
    }, 30_000).catch(async (late) => { throw new Error(`${late.message}: ${JSON.stringify(await notBar())}`); });
    expect(after.find((w) => w.id === first.id)?.path).toBe(first.path);
    expect(after.filter((w) => w.id !== first.id).map((w) => w.path)).toEqual([`/plugins/${B.instances[0]}?level=admin`]);
  } finally { await done(fresh); }
});

test('Quit is the desktop\'s own, labelled as the operating system labels it, and a page cannot quit', async () => {
  const { fresh, bar } = await freshWithA();
  try {
    await openFromBar(A.instances[0]);
    const label = process.platform === 'win32' ? 'Exit' : 'Quit';
    expect((await bar.textContent('#quit')).trim()).toBe(label);
    const before = (await windows(app)).length;
    // Every deployment view tries to close its window: none closes, and the desktop stays.
    const paths = (await windows(app)).map((w) => w.path).sort();
    // The page's own timer closes it, as a page's script would.
    await app.evaluate(() => { for (const w of globalThis.desktop.desk.all) w.view?.webContents.executeJavaScript('setTimeout(() => window.close(), 50); 0').catch(() => {}); });
    await new Promise((r) => setTimeout(r, 1500));
    expect((await windows(app)).length).toBe(before);
    // Each window shows its page again, in a view of its own.
    await until('every page back', async () => app.evaluate(() => [...globalThis.desktop.desk.all]
      .every((w) => w.view?.webContents && !w.view.webContents.isDestroyed() && !w.view.webContents.isLoading() && w.view.webContents.getURL())));
    expect((await windows(app)).map((w) => w.path).sort()).toEqual(paths);
  } finally { await done(fresh); }
});

test('signing out closes that deployment\'s windows, offers to save the desktop layout, and shows the sign-in window', async () => {
  const { fresh } = await freshWithA();
  try {
    await openFromBar(A.instances[0]);
    await openFromBar(A.instances[A.instances.length > 1 ? 1 : 0]);
    const open = (await windows(app)).filter((w) => w.kind === 'plugin').map((w) => w.path);
    await answering(0);
    // As openFromBar does: a link the desktop stopped leaves Playwright waiting on a navigation that never ends.
    await app.evaluate(() => globalThis.desktop.desk.bar().view.webContents.executeJavaScript(
      `document.querySelector('form[action="/sign-out"] button').click()`));
    await until('the windows closed', async () => (await windows(app)).every((w) => w.kind === 'bar'));
    const asked = await app.evaluate(() => globalThis.asked);
    expect(asked.length).toBe(1);
    // Saved, as the person chose: every window that was open.
    const saved = await app.evaluate(() => Object.values(globalThis.desktop.store.data.layouts));
    expect(saved.length).toBe(1);
    expect(saved[0].windows.map((w) => w.path).sort()).toEqual(open.sort());
    // The sign-in window is the bar's, and no second one is raised.
    await until('the bar at sign-in', async () => (await windows(app)).find((w) => w.kind === 'bar')?.path === '/sign-in');
    await new Promise((r) => setTimeout(r, 1000));
    expect((await windows(app)).length).toBe(1);
  } finally { await done(fresh); }
});

// A session that ends: deployment `ending`, whose sessions the run ends
// as twelve hours do, beside deployment `other`, signed in throughout. Both are stand-ins, on every run.
const SAM = { name: 'sam', password: 'stand-in-only-too' };
let ending, other;
async function withEnding() {
  ending = await standIn({ name: 'ending', others: [SAM] });
  other = await standIn({ name: 'other' });
  const fresh = profile();
  app = await launch(fresh);
  const bar = await strip(app);
  for (const [s, name] of [[other, 'Other'], [ending, 'Ending']]) {
    if (s === ending) await bar.click('button[data-open=add]');
    await bar.fill('#add input[name=address]', s.address);
    await bar.fill('#add input[name=name]', name);
    await bar.click('#add button[type=submit]');
    await signInInBar(await page(app, (u) => new URL(u).origin === s.address, `the bar's view of ${name}`), s.person);
  }
  const ids = await app.evaluate(() => Object.fromEntries(globalThis.desktop.store.deployments().map((d) => [d.address, d.id])));
  return { fresh, bar, endingId: ids[ending.address], otherId: ids[other.address] };
}
async function doneEnding(fresh) { await done(fresh); for (const s of [ending, other]) await s?.close(); ending = other = null; }
// A window opened on a deployment at `path`, placed and pinned; the window once its page has shown.
async function openOn(s, path, opts = {}) {
  const id = await app.evaluate((_e, { address, path, opts }) => {
    const { store, openWindow } = globalThis.desktop;
    return openWindow(store.deployments().find((d) => d.address === address), path, opts).win.id;
  }, { address: s.address, path, opts });
  return until(`a window at ${path}`, async () => (await windows(app)).find((w) => w.id === id && w.path && w.url && !new URL(w.url).pathname.startsWith('/sign-in')));
}
// Ending's three windows: two plugins' full pages and Connected clients, each placed, one pinned.
async function threeOnEnding() {
  const wins = [];
  wins.push(await openOn(ending, `/plugins/${ending.instances[0]}/enter?level=write`, { bounds: { x: 120, y: 140, width: 640, height: 420 }, pinned: true }));
  wins.push(await openOn(ending, `/plugins/${ending.instances[1]}/enter?level=write`, { bounds: { x: 220, y: 200, width: 600, height: 400 } }));
  wins.push(await openOn(ending, '/delegations', { bounds: { x: 320, y: 260, width: 560, height: 380 } }));
  return wins.map(({ path, bounds, pinned }) => ({ path, bounds, pinned }));
}
// Every window of Ending asks something of its deployment at once, as a page's own script does.
const touchEnding = () => app.evaluate((_e, address) => Promise.all([...globalThis.desktop.desk.all]
  .filter((w) => w.kind !== 'bar' && w.deployment?.address === address && w.view?.webContents && !w.view.webContents.isDestroyed())
  .map((w) => w.view.webContents.executeJavaScript("fetch('/delegations', { cache: 'no-store' }).then(() => 0, () => 0)").catch(() => 0))), ending.address);
const ofEnding = async (endingId) => (await windows(app)).filter((w) => w.kind !== 'bar' && w.deployment === endingId);
// The sign-in window alone of Ending's windows: its page, once every other window of Ending has closed.
async function signInOnly(endingId) {
  await until('Ending\'s windows closed and one sign-in shown', async () => {
    const now = await ofEnding(endingId);
    return now.length === 1 && now[0].signIn && now[0].url && new URL(now[0].url).pathname === '/sign-in';
  }, 30_000).catch(async (late) => { throw new Error(`${late.message}: ${JSON.stringify(await ofEnding(endingId))}`); });
  return page(app, (u) => new URL(u).origin === ending.address && new URL(u).pathname === '/sign-in', 'Ending\'s sign-in');
}
const held = () => app.evaluate(() => globalThis.desktop.sessionEnd?.held.size ?? null);
// The desktop has read who is signed in on Ending from its `/session` while the session is live, and holds it.
const learned = (endingId) => until('the desktop to read and hold the marker of whoever is signed in on Ending', async () => ending.markersRead() > 0
  && app.evaluate((_e, id) => globalThis.desktop.sessionEnd.markers?.has(id) ?? false, endingId));
const settled = () => new Promise((r) => setTimeout(r, 1500));

test('a session that ends closes its deployment\'s windows and shows its sign-in once; another deployment\'s windows stay', async () => {
  const { fresh, endingId } = await withEnding();
  try {
    const kept = await openOn(other, '/delegations');
    const open = await threeOnEnding();
    ending.endSessions();
    await touchEnding();
    await signInOnly(endingId);
    await settled();
    expect((await ofEnding(endingId)).length).toBe(1);
    // The other deployment's window is the same window, where it was; the bar is there.
    const now = await windows(app);
    expect(now.find((w) => w.id === kept.id)?.path).toBe(kept.path);
    expect(now.filter((w) => w.kind === 'bar').length).toBe(1);
    // The arrangement is kept as the last desktop layout, every window at the path it showed.
    const last = await app.evaluate(() => globalThis.desktop.store.data.last);
    expect(last.windows.filter((w) => w.deployment === endingId).map((w) => w.path).sort()).toEqual(open.map((w) => w.path).sort());

    // Another window of Ending meets the ended session while sign-in is open: it closes, and no second sign-in opens.
    const late = await app.evaluate((_e, address) => {
      const { store, openWindow } = globalThis.desktop;
      return openWindow(store.deployments().find((d) => d.address === address), '/delegations').win.id;
    }, ending.address);
    await until('the late window closed', async () => !(await windows(app)).some((w) => w.id === late));
    await settled();
    const after = await ofEnding(endingId);
    expect(after.length).toBe(1);
    expect(after[0].signIn).toBe(true);
    expect((await windows(app)).find((w) => w.id === kept.id)?.path).toBe(kept.path);
  } finally { await doneEnding(fresh); }
});

test('a window meets its session\'s end however its page asks: a script sent back by the plugin\'s host, a 401, a page loaded again', async () => {
  const { fresh, endingId } = await withEnding();
  const one = async (what, ask) => {
    const win = await openOn(ending, what === 'reload' ? '/delegations' : `/plugins/${ending.instances[0]}/enter?level=write`);
    ending.endSessions();
    await app.evaluate((_e, { id, ask }) => [...globalThis.desktop.desk.all].find((w) => w.win.id === id).view.webContents.executeJavaScript(ask).catch(() => 0), { id: win.id, ask });
    await signIn(await signInOnly(endingId), ending.person);
    await until('the sign-in window closed', async () => (await ofEnding(endingId)).length === 0);
  };
  try {
    await one('script', "fetch('/data', { cache: 'no-store' }).then(() => 0, () => 0)");
    await one('401', "fetch('/data', { method: 'POST', body: 'x' }).then(() => 0, () => 0)");
    await one('reload', 'location.reload(); 0');
  } finally { await doneEnding(fresh); }
});

test('after the same person signs in again, the windows open again where they were, once; another deployment\'s stay', async () => {
  const { fresh, endingId } = await withEnding();
  try {
    const kept = await openOn(other, '/delegations');
    const open = await threeOnEnding();
    await learned(endingId);
    ending.endSessions();
    await touchEnding();
    await signIn(await signInOnly(endingId), ending.person);
    const back = await until('Ending\'s three windows back', async () => {
      const now = await ofEnding(endingId);
      return now.length === 3 && now.every((w) => w.path && !w.signIn) ? now : null;
    }, 30_000).catch(async (late) => { throw new Error(`${late.message}: ${JSON.stringify(await ofEnding(endingId))}`); });
    const byPath = (a, b) => a.path.localeCompare(b.path);
    expect(back.map(({ path, bounds, pinned }) => ({ path, bounds, pinned })).sort(byPath)).toEqual([...open].sort(byPath));
    await settled();
    expect((await ofEnding(endingId)).length).toBe(3);
    expect(await held()).toBe(0);
    expect((await windows(app)).find((w) => w.id === kept.id)?.path).toBe(kept.path);
  } finally { await doneEnding(fresh); }
});

test('a sign-in by somebody else, one cancelled, or one where the desktop cannot tell who signed in opens nothing again, and forgets the windows', async () => {
  const { fresh, endingId } = await withEnding();
  // Signed in again in the bar, as `person`: nothing of Ending opens.
  const inTheBar = async (person) => {
    await app.evaluate(() => globalThis.desktop.desk.bar().show('/bar'));
    await signInInBar(await page(app, (u) => new URL(u).origin === ending.address && ['/sign-in', '/'].includes(new URL(u).pathname), 'Ending\'s sign-in in the bar'), person);
    await settled();
    expect(await ofEnding(endingId)).toEqual([]);
  };
  try {
    // Who signed in again can't be told: the same person signs in, and nothing opens again. Once the dashboard
    // can't read its sessions' table after the sign-in, once it serves no marker at all.
    for (const how of ['unavailable', 'no marker']) {
      if (how === 'no marker') ending.facts(how);
      await threeOnEnding();
      if (how === 'unavailable') await learned(endingId);
      ending.endSessions();
      await touchEnding();
      const signInPage = await signInOnly(endingId);
      ending.facts(how);
      await signIn(signInPage, ending.person);
      await until('the sign-in window closed', async () => (await ofEnding(endingId)).length === 0);
      await settled();
      expect(await ofEnding(endingId)).toEqual([]);
      expect(await held()).toBe(0);
      ending.facts('marker');
    }

    // Somebody else signs in: nothing opens again, and the windows are forgotten, so the first person's next sign-in
    // opens nothing either.
    await threeOnEnding();
    await learned(endingId);
    ending.endSessions();
    await touchEnding();
    await signIn(await signInOnly(endingId), SAM);
    await until('the sign-in window closed', async () => (await ofEnding(endingId)).length === 0);
    await settled();
    expect(await ofEnding(endingId)).toEqual([]);
    expect(await held()).toBe(0);
    ending.endSessions();
    await inTheBar(ending.person);

    // The sign-in closed without signing in: nothing opens again, then or at the next sign-in.
    await threeOnEnding();
    ending.endSessions();
    await touchEnding();
    await signInOnly(endingId);
    await app.evaluate(() => [...globalThis.desktop.desk.all].find((w) => w.afterSignIn).win.close());
    await until('the sign-in window closed', async () => (await ofEnding(endingId)).length === 0);
    await settled();
    expect(await held()).toBe(0);
    await inTheBar(ending.person);
  } finally { await doneEnding(fresh); }
});

test('the global shortcut brings the bar forward; one the operating system refuses is reported, never fatal', async () => {
  const fresh = profile();
  app = await launch(fresh);
  try {
    const bar = await strip(app);
    const state = await app.evaluate(() => globalThis.desktop.shortcut.state);
    expect(state.accelerator).toBeTruthy();
    await app.evaluate(() => { globalThis.desktop.desk.bar().win.minimize(); globalThis.desktop.shortcut.press(); });
    await until('the bar forward', () => app.evaluate(() => {
      const b = globalThis.desktop.desk.bar();
      return !b.win.isMinimized() && b.win.isVisible();
    }));
    await bar.evaluate(() => window.desk.act('setShortcut', 'Nope+Q'));
    await bar.waitForSelector('#shortcut-refused:not([hidden])');
    expect(await bar.textContent('#shortcut-refused')).toBe('The shortcut Nope+Q could not be set: another application may hold it, or it is not a shortcut. Choose another.');
    await bar.evaluate(() => window.desk.act('setShortcut', null));
    expect(await app.evaluate(() => globalThis.desktop.shortcut.state)).toEqual({ accelerator: null, refused: null });
    expect(await app.evaluate(() => globalThis.desktop.store.data.shortcut)).toBeNull();
  } finally { await done(fresh); }
});
