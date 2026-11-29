// The Workspace and the desk, two plugins of a real deployment (ci/workspace-desk.sh), each in a desktop window of
// its own, opened from the bar at View, with no data plugin launched. Run in order: each builds on the profile the
// one before left. Needs CI's deployment: DESKTOP_DEPLOYMENT, DESKTOP_PERSON_FILE, DESKTOP_PERSON2_FILE and
// DESKTOP_ACCOUNTS (ci/grant.mjs). Screenshots go to test-results/workspace-desk-shots.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launch, profile, windows, page, pluginPage, strip, signIn, until, REPO } from './harness.mjs';

test.describe.configure({ mode: 'serial' });

const ADDRESS = process.env.DESKTOP_DEPLOYMENT;
const NAME = 'Deployment A';
const PLUGINS = ['workspace', 'desk'];
// The widths the plugins are held to, the desktop's own minimum window (src/main/windows.js), and the height each
// is drawn at.
const WIDTHS = [375, 582, 1280];
const MINIMUM = { width: 320, height: 200 };
const HEIGHT = 800;
const STRIP = 36;
// What each plugin says with no dataset entitled to it: the words of both plugins' refusals. The run's deployment
// has no platform, so its master holds no currency: the Workspace's FX widgets, which read the euro's record first,
// say that instead, which is as much what is missing.
const MISSING = /not entitled to any dataset/;
const WORKSPACE_MISSING = /not entitled to any dataset|master holds no cash instrument for EUR/;
// The Workspace's starter dashboard, on its Apps page.
const STARTER = 'FX reference rates';
const SHOTS = path.join(REPO, 'test-results', 'workspace-desk-shots');
const PANELS = { picker: 'Instrument', watchlist: 'Watchlist', chart: 'Chart', blotter: 'Blotter', positions: 'Positions' };

test.skip(!ADDRESS, 'needs CI\'s deployment with the Workspace and the desk (ci/workspace-desk.sh)');

const person = (variable) => JSON.parse(fs.readFileSync(process.env[variable], 'utf8'));
const accounts = () => JSON.parse(fs.readFileSync(process.env.DESKTOP_ACCOUNTS, 'utf8'));
const areaOf = (i) => (u) => { const x = new URL(u); return x.origin === ADDRESS && x.pathname === `/plugins/${i}`; };

let app, dir;
const areas = {};

test.beforeAll(() => { dir = profile(); fs.mkdirSync(SHOTS, { recursive: true }); });
test.afterAll(async () => {
  if (app) await app.close().catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });
});

async function addAndSignIn(theApp, who) {
  const bar = await strip(theApp);
  await bar.fill('#add input[name=address]', ADDRESS);
  await bar.fill('#add input[name=name]', NAME);
  await bar.click('#add button[type=submit]');
  const view = await page(theApp, (u) => new URL(u).origin === ADDRESS, 'the bar\'s view of the deployment');
  await view.waitForSelector('a[href="/sign-in"]');
  await view.click('a[href="/sign-in"]');
  await signIn(view, who);
  await view.waitForSelector('li[data-instance]');
  return view;
}

// The plugin's View, opened from the bar's home page as the person opens it; its area page.
async function openAtView(theApp, home, instance) {
  const link = `li[data-instance="${instance}"] a.plugin-level[data-level="read"]`;
  const offered = await home.$$eval(`li[data-instance="${instance}"] a.plugin-level`, (as) => as.map((a) => `${a.dataset.level} ${a.getAttribute('href')}`));
  expect(offered.some((o) => o.startsWith('read ')), `the home page offers ${instance} at View: ${JSON.stringify(offered)}`).toBe(true);
  // Clicked from the main process: Playwright waits forever on a navigation the desktop cancels.
  await theApp.evaluate((_e, l) => globalThis.desktop.desk.bar().view.webContents.executeJavaScript(
    `document.querySelector('${l}').click()`), link);
  return page(theApp, areaOf(instance), `${instance}'s area page`);
}

// What a window's strip names: the deployment, and what the window shows.
const stripOf = (theApp, instance) => theApp.evaluate((_e, i) => {
  const w = [...globalThis.desktop.desk.all].find((x) => x.kind === 'plugin' && x.currentPath()?.startsWith(`/plugins/${i}`));
  return w.strip.webContents.executeJavaScript("[document.getElementById('dep').textContent, document.getElementById('what').textContent]");
}, instance);

const resize = (theApp, instance, width, height) => theApp.evaluate((_e, [i, w, h]) => {
  const d = [...globalThis.desktop.desk.all].find((x) => x.kind === 'plugin' && x.currentPath()?.startsWith(`/plugins/${i}`));
  d.win.setContentSize(w, h);
  return d.win.getContentBounds();
}, [instance, width, height]);

const sideways = (frame) => frame.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);

// Whether the area and the plugin's page fit across, as drawn now; a screenshot of each either way.
async function fits(area, instance, shot) {
  await new Promise((r) => setTimeout(r, 3000));
  const framed = await pluginPage(area, instance, ADDRESS);
  const [areaWide, areaRoom] = await sideways(area.mainFrame());
  const [pageWide, pageRoom] = await sideways(framed);
  await area.screenshot({ path: path.join(SHOTS, `${shot}.png`) });
  console.log(`${shot}: the area ${areaWide}px in ${areaRoom}px, the page ${pageWide}px in ${pageRoom}px`);
  return areaWide > areaRoom || pageWide > pageRoom ? [`${shot}: area ${areaWide}/${areaRoom}, page ${pageWide}/${pageRoom}`] : [];
}

// Every frame's words, the area's own and each nested frame's, until one says `what`.
async function said(area, what, ms = 120_000) {
  return until(`${area.url()} saying ${what}`, async () => {
    const seen = [];
    for (const frame of area.frames()) {
      const text = await frame.innerText('body', { timeout: 1000 }).catch(() => '');
      if (what.test(text)) return text.match(what)[0];
      seen.push(`${frame.url().slice(0, 80)}: ${text.split(/\s+/).join(' ').slice(0, 240)}`);
    }
    // What each frame said, for the run's log if it never says `what`.
    throw new Error(`the frames said: ${seen.join(' | ')}`);
  }, ms, 2000);
}

const show = (desk, panel) => desk.locator('.dv-tab', { hasText: PANELS[panel] }).first().click();

test('the bar opens the Workspace and the desk at View, each in its window, framed and named', async () => {
  app = await launch(dir);
  const home = await addAndSignIn(app, person('DESKTOP_PERSON_FILE'));
  for (const instance of PLUGINS) {
    const area = await openAtView(app, home, instance);
    const framed = await pluginPage(area, instance, ADDRESS);
    expect(new URL(framed.url()).hostname).toBe(`${instance}.plugins.${new URL(ADDRESS).hostname}`);
    expect(new URL(area.url()).searchParams.get('level')).toBe('read');
    areas[instance] = area;
    const [dep, what] = await until(`${instance}'s strip drawn`, async () => {
      const named = await stripOf(app, instance);
      return named[0] && named[1] ? named : null;
    });
    expect(dep).toBe(NAME);
    expect(what).toBe(`· ${instance}`);
  }
  const wins = (await windows(app)).filter((w) => w.kind === 'plugin');
  for (const instance of PLUGINS) expect(wins.filter((w) => w.path?.startsWith(`/plugins/${instance}`)).length).toBe(1);
});

test('one sign-in holds in both windows, and the desk names pat\'s account alone', async () => {
  for (const instance of PLUGINS) expect(new URL(areas[instance].url()).pathname).not.toBe('/sign-in');
  const desk = await pluginPage(areas.desk, 'desk', ADDRESS);
  await show(desk, 'blotter');
  const held = desk.locator('[data-panel=blotter] [data-accounts]');
  const shown = await until('the blotter\'s accounts', async () => (await held.getAttribute('data-accounts')) || null);
  expect(shown).toBe(accounts().pat);
});

test('with no data plugin entitled, the Workspace\'s FX widgets and the desk\'s watchlist and chart say so', async () => {
  const workspace = areas.workspace;
  // The Workspace opens on its Apps page; the person opens the starter dashboard from it.
  const apps = await pluginPage(workspace, 'workspace', ADDRESS);
  await until('the Workspace\'s Apps page', () => /\/app/.test(apps.url()) || null);
  await apps.getByText(STARTER, { exact: true }).first().click({ timeout: 60_000 });
  const workspaceSaid = await said(workspace, WORKSPACE_MISSING);
  console.log(`the Workspace's FX widgets: ${workspaceSaid}`);
  expect(workspaceSaid).toMatch(WORKSPACE_MISSING);
  await workspace.screenshot({ path: path.join(SHOTS, 'workspace-missing.png') });
  const desk = await pluginPage(areas.desk, 'desk', ADDRESS);
  await show(desk, 'picker');
  for (const panel of ['watchlist', 'chart']) {
    await show(desk, panel);
    const text = await until(`the desk's ${panel} saying what is missing`, async () => {
      const t = await desk.locator(`[data-panel=${panel}]`).innerText().catch(() => '');
      return MISSING.test(t) ? t : null;
    }, 60_000, 2000);
    expect(text).toMatch(MISSING);
  }
  await areas.desk.screenshot({ path: path.join(SHOTS, 'desk-missing.png') });
});

test('the desk\'s panels dock, tab and float', async () => {
  await resize(app, 'desk', 1280, HEIGHT + STRIP);
  await areas.desk.reload();
  const desk = await pluginPage(areas.desk, 'desk', ADDRESS);
  const tabs = await until('every panel\'s tab', async () => {
    const t = await desk.locator('.dv-tab').allInnerTexts();
    return Object.values(PANELS).every((title) => t.some((x) => x.includes(title))) ? t : null;
  });
  expect(tabs.length).toBeGreaterThanOrEqual(Object.keys(PANELS).length);
  expect(await desk.locator('.dv-groupview').count()).toBeGreaterThan(1);
  await show(desk, 'positions');
  await desk.click('[data-action=float]');
  await desk.locator('.dv-resize-container [data-panel=positions]').waitFor({ timeout: 15_000 });
  await areas.desk.screenshot({ path: path.join(SHOTS, 'desk-floated.png') });
  await desk.click('[data-action=reset]');
});

test('each window fits at 375, 582 and 1280 wide with no sideways scroll', async () => {
  const wide = [];
  for (const instance of PLUGINS) {
    for (const width of WIDTHS) {
      await resize(app, instance, width, HEIGHT + STRIP);
      wide.push(...await fits(areas[instance], instance, `${instance}-${width}`));
    }
    await resize(app, instance, 1100, 760);
  }
  expect(wide, 'windows that scroll sideways').toEqual([]);
});

test('a setup with both windows is saved, relaunched, exported and imported', async () => {
  const saved = await app.evaluate(() => [...globalThis.desktop.desk.all].filter((w) => w.kind === 'plugin')
    .map((w) => ({ path: w.currentPath(), bounds: w.win.getBounds() })));
  expect(saved.length).toBe(PLUGINS.length);
  const bar = await strip(app);
  await bar.click('button[data-open=saveas]');
  await bar.fill('#saveas input[name=name]', 'Both');
  await bar.click('#saveas button[type=submit]');
  await until('the setup saved', () => app.evaluate(() => !!globalThis.desktop.store.data.setups.Both));
  const file = path.join(dir, 'both.json');
  await app.evaluate((_e, f) => globalThis.desktop.setups.exportTo('Both', f), file);
  expect(fs.readFileSync(file, 'utf8')).not.toMatch(/meridian_session|password|pins/);
  await app.close();

  const back = async (theApp) => {
    const wins = await until('both windows back', async () => {
      const w = (await windows(theApp)).filter((x) => x.kind === 'plugin' && x.path);
      return w.length === saved.length ? w : null;
    });
    for (const s of saved) expect(wins.find((w) => w.path === s.path)?.bounds, s.path).toEqual(s.bounds);
    for (const instance of PLUGINS) await pluginPage(await page(theApp, areaOf(instance), `${instance}'s area page`), instance, ADDRESS);
  };
  app = await launch(dir);
  const relaunchBar = await strip(app);
  await relaunchBar.selectOption('#setups', 'Both');
  await relaunchBar.click('#launch');
  await back(app);
  await app.close();

  const fresh = profile();
  try {
    app = await launch(fresh);
    await app.evaluate((_e, f) => globalThis.desktop.setups.importFrom(f), file);
    await strip(app);
    await app.evaluate(() => globalThis.desktop.setups.launch('Both'));
    const signInView = await page(app, (u) => new URL(u).origin === ADDRESS && new URL(u).pathname === '/sign-in', 'one sign-in window');
    await signIn(signInView, person('DESKTOP_PERSON_FILE'));
    await back(app);
  } finally {
    await app.close();
    app = null;
    fs.rmSync(fresh, { recursive: true, force: true });
  }
});

test('sam, in a desktop of their own, sees their own account alone in the desk', async () => {
  const own = profile();
  try {
    app = await launch(own);
    const home = await addAndSignIn(app, person('DESKTOP_PERSON2_FILE'));
    const area = await openAtView(app, home, 'desk');
    const desk = await pluginPage(area, 'desk', ADDRESS);
    await show(desk, 'blotter');
    const held = desk.locator('[data-panel=blotter] [data-accounts]');
    const shown = await until('sam\'s blotter\'s accounts', async () => (await held.getAttribute('data-accounts')) || null);
    expect(shown).toBe(accounts().sam);
    expect(shown).not.toContain(accounts().pat);
  } finally {
    await app.close();
    app = null;
    fs.rmSync(own, { recursive: true, force: true });
  }
});

// Last, so that a window too narrow at the minimum says so without hiding the checks before it.
test('each window fits at the desktop\'s minimum window size with no sideways scroll', async () => {
  app = await launch(dir);
  const bar = await strip(app);
  await bar.selectOption('#setups', 'Both');
  await bar.click('#launch');
  const wide = [];
  for (const instance of PLUGINS) {
    const area = await page(app, areaOf(instance), `${instance}'s area page`);
    const bounds = await app.evaluate((_e, [i, w, h]) => {
      const d = [...globalThis.desktop.desk.all].find((x) => x.kind === 'plugin' && x.currentPath()?.startsWith(`/plugins/${i}`));
      d.win.setSize(w, h);
      return d.win.getBounds();
    }, [instance, MINIMUM.width, MINIMUM.height]);
    expect(bounds.width).toBe(MINIMUM.width);
    wide.push(...await fits(area, instance, `${instance}-minimum`));
  }
  expect(wide, 'windows that scroll sideways at the minimum').toEqual([]);
});
