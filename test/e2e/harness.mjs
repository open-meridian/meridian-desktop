// Launching the desktop under Playwright, and finding its views. The desktop runs from source here (`electron .`):
// the packaged app has Node's inspector fused off, so nothing can drive it; ci checks the fuses on the package.
import { _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { standIn } from './stand-in.mjs';

const require = createRequire(import.meta.url);
export const REPO = path.resolve(import.meta.dirname, '..', '..');

export async function until(what, check, ms = 30_000, every = 250) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await check(); if (last) return last; } catch (failed) { last = failed; }
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error(`timed out after ${ms} ms waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
}

export function profile() { return fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-desktop-')); }

export async function launch(dir) {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: [REPO, `--user-data-dir=${dir}`, '--use-mock-keychain'],
    env: { ...process.env, MERIDIAN_DESKTOP_TEST: '1' },
    cwd: REPO,
  });
  await until('the bar', () => app.evaluate(() => !!globalThis.desktop));
  await app.evaluate(({ shell }) => { globalThis.openedOutside = []; shell.openExternal = async (url) => { globalThis.openedOutside.push(url); }; });
  return app;
}

// The desktop's windows, as the main process knows them.
export function windows(app) {
  return app.evaluate(() => [...globalThis.desktop.desk.all].map((w) => ({
    id: w.win.id, kind: w.kind, deployment: w.deployment?.id ?? null, path: w.currentPath(), bounds: w.win.getBounds(),
    pinned: w.win.isAlwaysOnTop(), url: w.view?.webContents && !w.view.webContents.isDestroyed() ? w.view.webContents.getURL() : null,
    notice: w.deployment ? globalThis.desktop.desk.notices.get(w.deployment.id) ?? null : null,
    signIn: !!w.afterSignIn,
  })));
}

export async function page(app, test, what) {
  return until(what || 'a page', () => app.context().pages().find((p) => { try { return test(p.url()); } catch { return false; } }));
}

// The plugin's page in a window on its area, framed on the plugin's own host. Under Manage the area opens on the
// dashboard's own Summary, which frames nothing: the person picks one of the plugin's pages from the area's tabs,
// and the window shows it without leaving the area.
export async function pluginPage(area, instance, address) {
  const host = `${instance}.plugins.${new URL(address).hostname}`;
  const shows = await until(`${instance}'s page, or a tab for one, in ${area.url()}`, async () => (
    await area.$('iframe[data-plugin-frame]') ? 'a page' : await area.$('nav a[data-page]') ? 'a tab' : null));
  if (shows === 'a tab') await area.click('nav a[data-page]');
  return until(`${instance}'s page on its own host`, () => area.frames().find((f) => f !== area.mainFrame() && f.url() && new URL(f.url()).hostname === host))
    .catch(async (late) => { throw new Error(`${late.message}; the window is at ${area.url()} with frames ${JSON.stringify(area.frames().map((f) => f.url()))}`); });
}

// The bar window's parts, as the main process lays them out: its content, its strip, its view (or none), and the
// height the strip asks for (its form's height).
export function barGeometry(app) {
  return app.evaluate(async () => {
    const bar = globalThis.desktop.desk.bar();
    return {
      content: bar.win.getContentBounds(), strip: bar.strip.getBounds(), view: bar.view ? bar.view.getBounds() : null,
      asked: await bar.strip.webContents.executeJavaScript('document.body.scrollHeight'),
    };
  });
}

// A picture of the bar window as the person sees it: each view drawn at its bounds over the window's background,
// so any part no view covers shows bare. Written as a PNG to `file`. The picture is evidence, not a check: a capture
// the compositor refuses (Linux under Xvfb can, just after a resize) is tried again, and if it never succeeds the
// reason is written beside the file instead.
export async function barShot(app, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const capture = async (wc, rect) => {
      for (let tries = 1; ; tries++) {
        try { return await wc.capturePage(rect); } catch (refused) { if (tries >= 10) throw refused; }
        await new Promise((r) => setTimeout(r, 300));
      }
    };
    const bar = globalThis.desktop.desk.bar();
    const { width, height } = bar.win.getContentBounds();
    const parts = [];
    for (const v of [bar.strip, bar.view].filter(Boolean)) parts.push({ b: v.getBounds(), src: (await capture(v.webContents)).toDataURL() });
    const w = new BrowserWindow({ show: false, width, height, useContentSize: true, frame: false, webPreferences: { offscreen: true } });
    await w.loadURL('about:blank');
    await w.webContents.executeJavaScript(`(async () => {
      document.body.style.cssText = 'margin:0;overflow:hidden;background:#111318';
      for (const p of ${JSON.stringify(parts)}) {
        const img = new Image(); img.src = p.src;
        img.style.cssText = 'position:absolute;left:' + p.b.x + 'px;top:' + p.b.y + 'px;width:' + p.b.width + 'px;height:' + p.b.height + 'px';
        document.body.append(img); await img.decode();
      }
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    try { return (await capture(w.webContents, { x: 0, y: 0, width, height })).toPNG().toString('base64'); } finally { w.destroy(); }
  }).catch((refused) => { fs.writeFileSync(`${file}.txt`, `no picture: ${refused.message}\n`); return null; });
  if (png) fs.writeFileSync(file, Buffer.from(png, 'base64'));
}

export const strip = (app, kind = 'bar') => page(app, (u) => u === `app://desk/${kind === 'bar' ? 'bar' : 'frame'}.html`, `the ${kind} strip`);

export async function signIn(view, person) {
  await view.waitForSelector('#name', { timeout: 30_000 });
  await view.fill('#name', person.name);
  await view.fill('#password', person.password);
  await Promise.all([view.waitForNavigation({ timeout: 30_000 }).catch(() => {}), view.click('button[type=submit]')]);
}

// The bar's view shows the bar page; a dashboard from before it (as CI's released chart is) shows the plugins home.
export const onBarPage = (view) => new URL(view.url()).pathname === '/bar';

// Signed in inside the bar: the bar page sends somebody not signed in to sign-in; a dashboard's home offers it.
export async function signInInBar(view, person) {
  await view.waitForSelector('#name, a[href="/sign-in"]', { timeout: 30_000 });
  if (await view.$('a[href="/sign-in"]')) await view.click('a[href="/sign-in"]');
  await signIn(view, person);
  await view.waitForSelector('ul.bar-entries, li[data-instance]', { timeout: 30_000 });
}

// The instances the bar lists.
export const listedIn = (view) => (onBarPage(view)
  ? view.$$eval('ul.bar-entries a.title', (as) => as.map((a) => a.getAttribute('href').split('/')[2]))
  : view.$$eval('li[data-instance]', (rows) => rows.map((r) => r.dataset.instance)));

// The bar's link to a plugin's area page (`area`: on the bar page its Dashboard link, on the home Manage) or to its
// full page (`full`: the bar page's title link, at the level it names; on the home the link at `level`, or the first
// one below admin).
export function barLink(view, instance, which, level) {
  if (onBarPage(view)) return which === 'area' ? `ul.bar-entries a[href="/plugins/${instance}"]` : `ul.bar-entries a.title[href^="/plugins/${instance}/enter"]`;
  const row = `li[data-instance="${instance}"]`;
  if (which === 'area') return `${row} a.plugin-level`;
  return level ? `${row} a.plugin-level[data-level="${level}"]` : `${row} a.plugin-level:not([data-level="admin"])`;
}

// A link in the bar followed as the person follows it; its href. Clicked from the main process: Playwright waits
// forever on a navigation the desktop cancels.
export async function follow(app, view, selector) {
  const href = await view.getAttribute(selector, 'href');
  await app.evaluate((_e, sel) => globalThis.desktop.desk.bar().view.webContents.executeJavaScript(
    `document.querySelector(${JSON.stringify(sel)}).click()`), selector);
  return href;
}

// Deployment A: CI's real deployment when it is named, otherwise a stand-in.
export async function deploymentA() {
  if (process.env.DESKTOP_DEPLOYMENT) {
    const person = JSON.parse(fs.readFileSync(process.env.DESKTOP_PERSON_FILE, 'utf8'));
    const instances = (process.env.DESKTOP_INSTANCES || '').split(',').filter(Boolean);
    return { address: process.env.DESKTOP_DEPLOYMENT, person, instances, real: true, close: async () => {} };
  }
  return standIn({ name: 'stand' });
}

// A self-signed certificate for `name` and its plugin hosts, made for this run and thrown away with it.
export function certificate(name, dir) {
  const key = path.join(dir, `${name}-${Date.now()}.key`), cert = `${key}.crt`;
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2',
    '-subj', `/CN=${name}.localhost`, '-addext', `subjectAltName=DNS:${name}.localhost,DNS:*.plugins.${name}.localhost`,
    '-keyout', key, '-out', cert], { stdio: 'ignore' });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

export { standIn };
