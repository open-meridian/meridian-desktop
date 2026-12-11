// A stand-in deployment for the desktop's run: the dashboard's paths and behaviour the desktop meets, on one
// port, by Host header: `{name}.localhost` is the dashboard and `{instance}.plugins.{name}.localhost` a plugin's
// host. It is used where CI's real deployment cannot be: a second deployment, a certificate that changes, and an
// OIDC deployment. Its markup copies the dashboard's classes the run reads (meridian-core crates/dashboard, and the
// bar page's crates/dashboard-pages/src/web/bar.rs). With `bar: false` it is a dashboard from before the bar page.
// `others` are more people who may sign in; `endSessions()` ends every session, as twelve hours do, and the plugins'
// hosts then answer as the plugin host does once its session has ended (meridian-core dashboard-admin plugins.rs,
// `again`). `/session` answers a live session's own facts as the dashboard does (meridian-core dashboard-pages web.rs,
// `session_facts`): the person's marker, the two ends and the clock. `facts(how)` makes it answer as a dashboard
// that serves no marker ('no marker') or cannot read its sessions' table ('unavailable'), or as it does ('marker').
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';

export function standIn({ name, instances = ['alpha', 'beta'], person = { name: 'pat', password: 'stand-in-only' }, others = [], oidc = false, tls = null, bar = true }) {
  const sessions = new Map(); // session key -> the name of the person signed in
  let ended = false; // the plugins' hosts' sessions ended with the dashboard's, until somebody signs in again
  let factsAs = 'marker';
  let markersRead = 0; // answers to `/session` that carried a marker
  const cookieName = tls ? '__Host-meridian_session' : 'meridian_session';
  const page = (title, body, extra = {}) => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...extra }, body: `<!doctype html><title>${title}</title>${body}` });
  const go = (to, extra = {}) => ({ status: 303, headers: { location: to, ...extra }, body: '' });
  const sessionOf = (req) => (req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k, v]) => k === cookieName && sessions.has(v));

  function dashboard(req, url, body) {
    const signed = !!sessionOf(req);
    if (url.pathname === '/' && !signed) return page('Sign in', '<h1>Open Meridian</h1><p><a href="/sign-in">Sign in</a> to this deployment.</p>');
    if (url.pathname === '/') {
      const rows = instances.map((i) => `<li class="list-row" data-instance="${i}"><div class="plugin-card"><span class="plugin-name">${i}</span>`
        + `<a class="plugin-level" data-level="admin" href="/plugins/${i}?level=admin">Manage</a>`
        + `<a class="plugin-level" data-level="write" href="/plugins/${i}?level=write">Open</a></div></li>`).join('');
      // Sign out, as the dashboard's header posts it.
      const out = '<form method="post" action="/sign-out"><input type="hidden" name="form_token" value="stand-in"><button type="submit" id="sign-out">Sign out</button></form>';
      return page('Home', `<h1>Your plugins</h1>${out}<ul class="plugins list">${rows}</ul><p id="cookies">${(req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')[0]).join(' ')}</p>`);
    }
    // The bar page: each plugin's row opens its full page at write, and its area page, each in a new window; then
    // Connect an agent, Connected clients and Sign out. Search is a GET of the page.
    if (url.pathname === '/bar' && bar) {
      if (!signed) return go('/sign-in');
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const rows = instances.filter((i) => !search || i.includes(search)).map((i) => '<li class="list-row one-line"><span class="grow">'
        + `<a class="title" href="/plugins/${i}/enter?level=write" target="_blank" title="${i}">${i}</a><span class="meta">${i}</span></span>`
        + `<a class="button small" href="/plugins/${i}" target="_blank" title="Open ${i} in the dashboard">Dashboard</a></li>`).join('');
      return page('Widget catalogue', '<header class="bar"><a class="brand" href="/">Open Meridian</a></header><main class="page"><div class="bar-page">'
        + `<form class="om-search" method="get" action="/bar" role="search"><input type="search" name="search" value="${search}"><button type="submit">Find</button></form>`
        + `<ul class="bar-entries panel" aria-label="Widget catalogue">${rows}</ul>`
        + `<label class="field connect-agent"><span class="label-text">Connect an agent</span><input type="text" readonly value="${tls ? 'https' : 'http'}://${req.headers.host}/mcp"></label>`
        + '<div class="bar-foot"><a href="/delegations" target="_blank">Connected clients</a>'
        + '<form method="post" action="/sign-out"><input type="hidden" name="form_token" value="stand-in"><button type="submit">Sign out</button></form></div></div></main>'
        + `<p id="cookies">${(req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')[0]).join(' ')}</p>`);
    }
    if (url.pathname === '/delegations') {
      if (!signed) return go('/sign-in');
      return page('Connected clients', '<h1>Connected clients</h1><p id="no-clients">No client acts for you.</p>');
    }
    if (url.pathname === '/session' && req.method === 'GET') {
      const fetchSite = req.headers['sec-fetch-site'];
      if (req.headers['sec-fetch-mode'] === 'navigate' || (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
        return { status: 403, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: '{"error":"read from this dashboard\'s own pages only"}' };
      }
      const held = sessionOf(req);
      if (!held) return { status: 401, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'meridian-session-ended': 'true' }, body: '{"error":"not signed in"}' };
      if (factsAs === 'unavailable') return { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '5' }, body: '{"error":"temporarily_unavailable"}' };
      const now = Date.now();
      const facts = { idle_ends_at_ms: now + 1_800_000, absolute_ends_at_ms: now + 43_200_000, now_ms: now };
      // As core's marker: SHA-256 over the deployment's ID, the issuer and the subject, 22 base64url characters.
      if (factsAs === 'marker') {
        facts.person_marker = crypto.createHash('sha256').update(`${name}\u001f\u001f${sessions.get(held[1])}`).digest('base64url').slice(0, 22);
        markersRead += 1;
      }
      return { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(facts) };
    }
    if (url.pathname === '/sign-in' && req.method === 'GET') {
      if (oidc) return go('https://identity.example.invalid/authorize?client_id=stand-in');
      return page('Sign in', '<form method="post" action="/sign-in"><input id="name" name="name"><input id="password" name="password" type="password"><button type="submit">Sign in</button></form>');
    }
    if (url.pathname === '/sign-in' && req.method === 'POST') {
      const form = new URLSearchParams(body);
      if (![person, ...others].some((p) => form.get('name') === p.name && form.get('password') === p.password)) return page('Sign in', '<p class="refused">That name and password do not match.</p>');
      ended = false;
      const key = crypto.randomBytes(16).toString('hex');
      sessions.set(key, form.get('name'));
      return go('/', { 'set-cookie': `${cookieName}=${key}; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax${tls ? '; Secure' : ''}` });
    }
    if (url.pathname === '/sign-out' && req.method === 'POST') {
      const held = sessionOf(req);
      if (held) sessions.delete(held[1]);
      return go('/', { 'set-cookie': `${cookieName}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${tls ? '; Secure' : ''}` });
    }
    // A framed page's way in (the dashboard's `/plugins/{instance}/enter`): on to the plugin's own host.
    const enter = /^\/plugins\/([a-z0-9-]+)\/enter$/.exec(url.pathname);
    if (enter) {
      if (!signed) return go('/sign-in');
      const to = url.searchParams.get('path') || '/';
      if (!instances.includes(enter[1]) || !to.startsWith('/') || to.startsWith('//')) return { status: 404, headers: {}, body: 'not found' };
      return go(`${tls ? 'https' : 'http'}://${enter[1]}.plugins.${req.headers.host}${to}`);
    }
    // The area, as the dashboard draws it under Manage (meridian-core crates/dashboard, area.rs): its own Summary
    // first, drawn and framing nothing; the plugin's pages are the tabs after it, each framed on the plugin's host.
    const area = /^\/plugins\/([a-z0-9-]+)$/.exec(url.pathname);
    if (area) {
      if (!signed) return go('/sign-in');
      const i = area[1];
      if (!instances.includes(i)) return { ...page('No such plugin', `<h1>No such plugin</h1><p>No plugin ${i} runs in this deployment.</p>`), status: 404 };
      const framed = url.searchParams.get('tab') === 'setup';
      const here = ' class="here" aria-current="page"';
      const nav = '<nav class="tabs view-tabs" aria-label="The plugin\'s pages">'
        + `<a href="/plugins/${i}?level=admin&amp;tab=summary" data-tab="summary" data-drawn${framed ? '' : here}>Summary</a>`
        + `<a href="/plugins/${i}?level=admin&amp;tab=setup" data-tab="setup" data-page="/setup"${framed ? here : ''}>Setup</a></nav>`;
      const body = framed
        ? `<iframe class="plugin-frame" id="plugin-page" data-page="/setup" data-plugin-frame src="/plugins/${i}/enter?path=%2Fsetup&amp;level=admin" style="width:100%;height:80vh;border:0"></iframe>`
        : '<div class="area-drawn" id="plugin-page"><p>Summary</p></div>';
      return page(i, `<div class="plugin-area" data-level="admin"><h1>${i}</h1>${nav}<div class="tab-body">${body}</div></div>`,
        { 'content-security-policy': "frame-ancestors 'self'" });
    }
    return { status: 404, headers: {}, body: 'not found' };
  }

  function plugin(req, instance) {
    if (ended) {
      // A page goes back through the dashboard: in a window of its own to the area, anything else to the way in.
      if (req.method !== 'GET' && req.method !== 'HEAD') return { status: 401, headers: { 'content-type': 'text/plain' }, body: 'Signed out' };
      const dashboard = `${tls ? 'https' : 'http'}://${req.headers.host.replace(/^[^.]+\.plugins\./, '')}`;
      const path = new URL(req.url, 'http://x').pathname;
      const asked = path === '/' ? '' : `?path=${encodeURIComponent(path)}`;
      return go(`${dashboard}/plugins/${instance}${req.headers['sec-fetch-dest'] === 'document' ? '' : '/enter'}${asked}`);
    }
    return page(instance, `<h1>The ${instance} plugin's page</h1><p id="at">${new URL(req.url, 'http://x').pathname}</p><a id="out" href="https://example.org/">example.org</a>`,
      { 'content-security-policy': `frame-ancestors ${tls ? 'https' : 'http'}://${req.headers.host.replace(/^[^.]+\.plugins\./, '')}` });
  }

  const handler = (req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      const host = (req.headers.host || '').split(':')[0];
      const url = new URL(req.url, 'http://x');
      const pluginHost = new RegExp(`^([a-z0-9-]+)\\.plugins\\.${name}\\.localhost$`).exec(host);
      const answer = pluginHost ? plugin(req, pluginHost[1]) : host === `${name}.localhost` ? dashboard(req, url, body) : { status: 421, headers: {}, body: 'wrong host' };
      res.writeHead(answer.status, answer.headers);
      res.end(answer.body);
    });
  };
  const server = tls ? https.createServer({ key: tls.key, cert: tls.cert }, handler) : http.createServer(handler);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    resolve({
      server, port, address: `${tls ? 'https' : 'http'}://${name}.localhost:${port}`, person, others, instances,
      endSessions: () => { sessions.clear(); ended = true; },
      facts: (how) => { factsAs = how; },
      markersRead: () => markersRead,
      close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
    });
  }));
}
