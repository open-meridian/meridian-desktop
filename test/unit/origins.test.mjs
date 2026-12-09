import test from 'node:test';
import assert from 'node:assert/strict';
import origins from '../../src/main/origins.js';

const {
  canonicalAddress, onDeployment, plainAllowed, areaInstance, isKeptPath, hostOnDeployment, mayOpenOutside, pluginInstance, openedFromBar,
  fullPagePath, signInCheckPath, enterInstance, staysInBar, openedFromBarPage, onDashboardAt,
} = origins;

test('an address is made canonical, and plain http is only for loopback names', () => {
  assert.equal(canonicalAddress('meridian.example.com'), 'https://meridian.example.com');
  assert.equal(canonicalAddress('http://meridian.localhost'), 'http://meridian.localhost');
  assert.equal(canonicalAddress('http://localhost:8080/'), 'http://localhost:8080');
  assert.throws(() => canonicalAddress('http://meridian.example.com'), /Plain http/);
  assert.throws(() => canonicalAddress('http://127.0.0.1'), /Plain http/);
  assert.throws(() => canonicalAddress('ftp://x'), /https/);
  assert.throws(() => canonicalAddress('https://a@b.example.com'), /no name/);
  assert.throws(() => canonicalAddress('https://b.example.com/path'), /no path/);
});

test('the deployment is its dashboard host and its plugin hosts, on its scheme and port', () => {
  const dep = 'https://m.example.com';
  assert.ok(onDeployment(dep, 'https://m.example.com/plugins/x'));
  assert.ok(onDeployment(dep, 'https://fx-1.plugins.m.example.com/'));
  assert.ok(!onDeployment(dep, 'http://m.example.com/'));
  assert.ok(!onDeployment(dep, 'https://m.example.com:8443/'));
  assert.ok(!onDeployment(dep, 'https://evil.example.com/'));
  assert.ok(!onDeployment(dep, 'https://m.example.com.evil.net/'));
  assert.ok(!onDeployment(dep, 'https://a.b.plugins.m.example.com/'));
  assert.ok(!onDeployment(dep, 'https://plugins.m.example.com/'));
  assert.ok(!onDeployment(dep, 'https://u:p@m.example.com/'));
  assert.ok(hostOnDeployment(dep, 'x.plugins.m.example.com'));
  assert.ok(!hostOnDeployment(dep, 'example.com'));
});

test('plain http leaves only for loopback names', () => {
  assert.ok(plainAllowed('http://meridian.localhost/x'));
  assert.ok(plainAllowed('ws://a.plugins.meridian.localhost/'));
  assert.ok(plainAllowed('https://example.org/'));
  assert.ok(!plainAllowed('http://example.org/'));
  assert.ok(!plainAllowed('ws://example.org/'));
});

test('an area page names its instance, and only the dashboard host serves one', () => {
  const dep = 'http://meridian.localhost';
  assert.equal(areaInstance(dep, 'http://meridian.localhost/plugins/reference?level=admin'), 'reference');
  assert.equal(areaInstance(dep, 'http://meridian.localhost/plugins/reference/enter'), null);
  assert.equal(areaInstance(dep, 'http://reference.plugins.meridian.localhost/plugins/x'), null);
  assert.equal(areaInstance(dep, 'https://meridian.localhost/plugins/x'), null);
});

test('a kept path is a path, and only links on the web leave for the browser', () => {
  assert.ok(isKeptPath('/plugins/x?level=open&tab=blotter'));
  for (const bad of ['//evil.example', 'https://x', 'plugins/x', '/a\\b', '/a\nb', 42]) assert.ok(!isKeptPath(bad), String(bad));
  assert.ok(mayOpenOutside('https://example.org'));
  assert.ok(!mayOpenOutside('file:///etc/passwd'));
  assert.ok(!mayOpenOutside('javascript:alert(1)'));
});

test('a plugin\'s own host names its instance; the dashboard host does not', () => {
  const dep = 'http://meridian.localhost';
  assert.equal(pluginInstance(dep, 'http://fx-1.plugins.meridian.localhost/blotter?x=1'), 'fx-1');
  assert.equal(pluginInstance(dep, 'http://meridian.localhost/plugins/fx-1'), null);
  assert.equal(pluginInstance(dep, 'http://fx-1.plugins.evil.localhost/'), null);
});

test('from the bar, a plugin opens on its full page; Manage or one of its tabs opens its area page', () => {
  const dep = 'http://meridian.localhost';
  assert.equal(openedFromBar(dep, 'http://meridian.localhost/plugins/fx?level=read'), '/plugins/fx/enter?level=read');
  assert.equal(openedFromBar(dep, 'http://meridian.localhost/plugins/fx?level=write'), '/plugins/fx/enter?level=write');
  assert.equal(openedFromBar(dep, 'http://meridian.localhost/plugins/fx'), '/plugins/fx/enter');
  assert.equal(openedFromBar(dep, 'http://meridian.localhost/plugins/fx?level=admin'), '/plugins/fx?level=admin');
  assert.equal(openedFromBar(dep, 'http://meridian.localhost/plugins/fx?level=read&tab=summary'), '/plugins/fx?level=read&tab=summary');
  assert.equal(openedFromBar(dep, 'http://meridian.localhost/plugins/fx?level=bogus'), '/plugins/fx/enter');
  assert.equal(openedFromBar(dep, 'http://meridian.localhost/admin'), null);
});

test('a full page is kept as its way in, at its path and level; a page still entering is not kept', () => {
  const dep = 'http://meridian.localhost';
  assert.equal(fullPagePath(dep, 'http://fx.plugins.meridian.localhost/blotter?a=1', 'read'), '/plugins/fx/enter?path=%2Fblotter%3Fa%3D1&level=read');
  assert.equal(fullPagePath(dep, 'http://fx.plugins.meridian.localhost/', null), '/plugins/fx/enter?path=%2F');
  assert.equal(fullPagePath(dep, 'http://fx.plugins.meridian.localhost/.meridian/enter?code=x', 'read'), null);
  assert.equal(fullPagePath(dep, 'http://meridian.localhost/plugins/fx', 'read'), null);
  assert.ok(isKeptPath(fullPagePath(dep, 'http://fx.plugins.meridian.localhost/x', 'write')));
});

test('whether a person is signed in is asked of the area page, never of a way in that redirects', () => {
  assert.equal(signInCheckPath('/plugins/fx/enter?path=%2Fx&level=read'), '/plugins/fx');
  assert.equal(signInCheckPath('/plugins/fx?level=admin'), '/plugins/fx?level=admin');
  assert.equal(signInCheckPath('not a path'), '/');
});

test('a link on the bar page opens as it is: a plugin\'s full page and area page in a plugin window, Connected clients in a dashboard window', () => {
  const dep = 'http://meridian.localhost';
  assert.deepEqual(openedFromBarPage(dep, 'http://meridian.localhost/plugins/fx/enter?level=write'), { kind: 'plugin', path: '/plugins/fx/enter?level=write' });
  assert.deepEqual(openedFromBarPage(dep, 'http://meridian.localhost/plugins/fx'), { kind: 'plugin', path: '/plugins/fx' });
  assert.deepEqual(openedFromBarPage(dep, 'http://meridian.localhost/delegations'), { kind: 'dashboard', path: '/delegations' });
  assert.deepEqual(openedFromBarPage(dep, 'http://meridian.localhost/admin#plugins'), { kind: 'dashboard', path: '/admin#plugins' });
  assert.deepEqual(openedFromBarPage(dep, 'http://meridian.localhost/'), { kind: 'dashboard', path: '/' });
  assert.equal(openedFromBarPage(dep, 'http://fx.plugins.meridian.localhost/'), null);
  assert.equal(openedFromBarPage(dep, 'https://example.org/plugins/fx'), null);
  assert.equal(enterInstance(dep, 'http://meridian.localhost/plugins/fx/enter?path=%2F'), 'fx');
  assert.equal(enterInstance(dep, 'http://meridian.localhost/plugins/fx'), null);
  assert.equal(enterInstance(dep, 'http://fx.plugins.meridian.localhost/plugins/fx/enter'), null);
});

test('the bar keeps only the bar page, its search and pages, and the sign-in and sign-out that end at it', () => {
  const dep = 'http://meridian.localhost';
  for (const kept of ['/bar', '/bar?search=fx&cursor=10', '/sign-in', '/sign-out']) assert.ok(staysInBar(dep, `${dep}${kept}`), kept);
  for (const away of ['/', '/delegations', '/plugins/fx', '/bars', '/bar/x']) assert.ok(!staysInBar(dep, `${dep}${away}`), away);
  assert.ok(!staysInBar(dep, 'http://fx.plugins.meridian.localhost/bar'));
  assert.ok(onDashboardAt(dep, 'http://meridian.localhost/?x=1', '/'));
  assert.ok(!onDashboardAt(dep, 'http://fx.plugins.meridian.localhost/', '/'));
});
