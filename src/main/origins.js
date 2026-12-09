'use strict';
// Which addresses belong to a deployment, and which a deployment may use at all. Pure functions: tested in
// test/unit/origins.test.mjs.
//
// A deployment is its dashboard's address (`https://host[:port]`) and its plugins' hosts below it,
// `{instance}.plugins.{host}` (decisions/021). Plain http only for `localhost` and `*.localhost`
// (spec/the-desktop-shows-the-same-pages, requirement 6).

function isLoopbackName(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost');
}

// A deployment's address, as the person typed it, made canonical: scheme, host and port, no path. Throws a
// sentence the person can read when it cannot be one.
function canonicalAddress(typed) {
  let url;
  try {
    url = new URL(String(typed).trim().includes('://') ? String(typed).trim() : `https://${String(typed).trim()}`);
  } catch {
    throw new Error('That is not an address. Type the deployment\'s address, such as https://meridian.example.com.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('A deployment\'s address starts with https://.');
  if (url.protocol === 'http:' && !isLoopbackName(url.hostname)) {
    throw new Error('Plain http is only for localhost and names ending in .localhost. Use https://.');
  }
  if (url.username || url.password) throw new Error('A deployment\'s address carries no name or password.');
  if (url.pathname !== '/' || url.search || url.hash) throw new Error('A deployment\'s address has no path: just its host.');
  return url.origin;
}

// Whether a URL is on the deployment: its dashboard's origin, or a plugin host under it on the same scheme and port.
function onDeployment(address, target) {
  let dep, url;
  try { dep = new URL(address); url = new URL(target); } catch { return false; }
  if (url.protocol !== dep.protocol || url.port !== dep.port) return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  const home = dep.hostname.toLowerCase();
  if (host === home) return true;
  const suffix = `.plugins.${home}`;
  if (!host.endsWith(suffix)) return false;
  const instance = host.slice(0, -suffix.length);
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(instance);
}

// Whether a host name is the deployment's (for certificates): the dashboard's, or a plugin host below it.
function hostOnDeployment(address, hostname) {
  const dep = new URL(address);
  return onDeployment(address, `${dep.protocol}//${hostname}${dep.port ? `:${dep.port}` : ''}/`);
}

// Whether any request may leave over plain http (or ws): only to loopback names.
function plainAllowed(target) {
  let url;
  try { url = new URL(target); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'ws:') return true;
  return isLoopbackName(url.hostname);
}

// The plugin instance a dashboard path opens, `/plugins/{instance}` (its area page), or null.
function areaInstance(address, target) {
  if (!onDeployment(address, target)) return null;
  const url = new URL(target);
  if (url.hostname.toLowerCase() !== new URL(address).hostname.toLowerCase()) return null;
  const m = /^\/plugins\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\/?$/.exec(url.pathname);
  return m ? m[1] : null;
}

// The plugin instance whose own host a URL is on, `{instance}.plugins.{host}` (its full page), or null.
function pluginInstance(address, target) {
  if (!onDeployment(address, target)) return null;
  const host = new URL(target).hostname.toLowerCase();
  const suffix = `.plugins.${new URL(address).hostname.toLowerCase()}`;
  return host.endsWith(suffix) ? host.slice(0, -suffix.length) : null;
}

// The plugin instance a dashboard path enters, `/plugins/{instance}/enter` (its full page's way in), or null.
function enterInstance(address, target) {
  if (!onDeployment(address, target)) return null;
  const url = new URL(target);
  if (url.hostname.toLowerCase() !== new URL(address).hostname.toLowerCase()) return null;
  const m = /^\/plugins\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\/enter\/?$/.exec(url.pathname);
  return m ? m[1] : null;
}

// The bar page, `/bar` (meridian-design spec/a-plugin-declares-widgets-and-windows-link, section 6.5).
const BAR_PAGE = '/bar';

// Whether a URL is a page of the dashboard's own host at `path`, whatever it asks.
function onDashboardAt(address, target, path) {
  if (!onDeployment(address, target)) return false;
  const url = new URL(target);
  return url.hostname.toLowerCase() === new URL(address).hostname.toLowerCase() && url.pathname === path;
}

// What the bar shows of a dashboard: the bar page itself, and the sign-in and sign-out that end at it. Anything else
// followed from the bar page opens in a window of its own.
function staysInBar(address, target) {
  return [BAR_PAGE, '/sign-in', '/sign-out'].some((path) => onDashboardAt(address, target, path));
}

// Where a link followed on the bar page opens (requirements 19 and 24 of the same spec): as it is, in a window of its
// own. A plugin's full page (`/plugins/{instance}/enter?level=`) and its area page (`/plugins/{instance}`) open in a
// plugin window, and any other dashboard page, Connected clients among them, in a dashboard window. Null for a link
// off the dashboard's own host.
function openedFromBarPage(address, target) {
  if (!onDeployment(address, target)) return null;
  const url = new URL(target);
  if (url.hostname.toLowerCase() !== new URL(address).hostname.toLowerCase()) return null;
  const plugin = areaInstance(address, target) || enterInstance(address, target);
  return { kind: plugin ? 'plugin' : 'dashboard', path: `${url.pathname}${url.search}${url.hash}` };
}

const LEVELS = ['admin', 'write', 'read'];

// Where a plugin link followed in the plugins home opens its window, in the bar of a dashboard that has no bar page
// (spec requirement 2, amended 2026-12-08, question 16c): the plugin's full page, through `/plugins/{instance}/enter` at the level the link named; or its area page for
// Manage and for one of the area's tabs, which are the area's (its Summary and Settings). Null for any other path.
function openedFromBar(address, target) {
  const instance = areaInstance(address, target);
  if (!instance) return null;
  const asked = new URL(target).searchParams;
  const level = LEVELS.includes(asked.get('level')) ? asked.get('level') : null;
  if (level === 'admin' || asked.has('tab')) return `/plugins/${instance}?${asked}`;
  return `/plugins/${instance}/enter${level ? `?level=${level}` : ''}`;
}

// A full page as a desktop layout keeps it: its way in, `/plugins/{instance}/enter?path=&level=`, which reopens it at
// its path (requirement 8). Null for a page that is not a plugin's own host, or one still being entered.
function fullPagePath(address, target, level) {
  const instance = pluginInstance(address, target);
  if (!instance) return null;
  const url = new URL(target);
  if (url.pathname.startsWith('/.meridian/')) return null;
  const asked = new URLSearchParams({ path: `${url.pathname}${url.search}` });
  if (LEVELS.includes(level)) asked.set('level', level);
  const kept = `/plugins/${instance}/enter?${asked}`;
  return isKeptPath(kept) ? kept : null;
}

// The dashboard path that says whether the person is signed in before a kept window reopens: its area page for a way
// in (`/enter` redirects either way), else the window's own path.
function signInCheckPath(kept) {
  if (!isKeptPath(kept)) return '/';
  const enter = /^\/plugins\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\/enter(?:\?|$)/.exec(kept);
  return enter ? `/plugins/${enter[1]}` : kept;
}

// A path kept in a desktop layout: on the dashboard's own host, starting with one `/`, no scheme or authority.
function isKeptPath(path) {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')
    && !/[\u0000-\u001f]/.test(path) && path.length <= 2048;
}

// Only these leave for the person's browser; anything else is dropped.
function mayOpenOutside(target) {
  try { return ['https:', 'http:', 'mailto:'].includes(new URL(target).protocol); } catch { return false; }
}

module.exports = {
  isLoopbackName, canonicalAddress, onDeployment, hostOnDeployment, plainAllowed, areaInstance, pluginInstance, openedFromBar,
  enterInstance, BAR_PAGE, onDashboardAt, staysInBar, openedFromBarPage, fullPagePath, signInCheckPath, isKeptPath,
  mayOpenOutside,
};
