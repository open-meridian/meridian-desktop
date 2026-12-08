import test from 'node:test';
import assert from 'node:assert/strict';
import layoutFile from '../../src/main/layout-file.js';

const { exported, imported, cleanLayout, cleanName, fileName, FORMAT } = layoutFile;
const deployments = { a1: { id: 'a1', address: 'http://meridian.localhost', name: 'Local', colour: '#2f6fde', pins: ['AA:BB'] } };
const layout = {
  windows: [{ deployment: 'a1', path: '/plugins/fx?level=open', bounds: { x: 0, y: 0, width: 800, height: 600 }, display: { x: 0, y: 0, width: 1920, height: 1080 }, pinned: true, snapGroup: 1 }],
  bar: { bounds: { x: 10, y: 10, width: 420, height: 640 }, display: null },
};

test('an exported desktop layout names deployments by address, never their pins, and imports back the same', () => {
  const file = exported('Morning', layout, (id) => deployments[id]);
  assert.equal(file.format, 'meridian-desktop-layout');
  assert.equal(FORMAT, 'meridian-desktop-layout');
  const text = JSON.stringify(file);
  assert.ok(!text.includes('AA:BB'), 'no pinned fingerprint leaves');
  assert.ok(!text.includes('a1'), 'no local id leaves');
  const back = imported(text);
  assert.equal(back.name, 'Morning');
  assert.deepEqual(back.deployments, [{ ref: 'd1', address: 'http://meridian.localhost', name: 'Local', colour: '#2f6fde' }]);
  assert.deepEqual(back.layout.windows[0], { ...layout.windows[0], deployment: 'd1' });
});

test('a version 1 setup file, as 0.1 exported it, imports as a desktop layout', () => {
  const v01 = {
    format: 'meridian-desktop-setup', version: 1, name: 'Morning',
    deployments: [{ ref: 'd1', address: 'http://meridian.localhost', name: 'Local', colour: '#2f6fde' }],
    windows: [{ ...layout.windows[0], deployment: 'd1' }],
    bar: layout.bar,
  };
  const back = imported(JSON.stringify(v01));
  assert.equal(back.name, 'Morning');
  assert.deepEqual(back.layout.windows, v01.windows);
  assert.deepEqual(back.layout.bar, layout.bar);
});

test('an import refuses what is not a desktop layout, or a window pointing anywhere but a path', () => {
  assert.throws(() => imported('nope'), /not JSON/);
  assert.throws(() => imported('{"format":"x"}'), /not a Meridian Desktop layout/);
  assert.throws(() => imported('{"format":"meridian-desktop-setup","version":2}'), /not a Meridian Desktop layout/);
  const file = exported('M', layout, (id) => deployments[id]);
  file.windows[0].path = 'https://evil.example/';
  assert.throws(() => imported(JSON.stringify(file)), /path/);
  file.windows[0].path = '/ok';
  file.deployments[0].address = 'http://evil.example';
  assert.throws(() => imported(JSON.stringify(file)), /Plain http/);
});

test('a desktop layout keeps only what it holds: extra fields are dropped', () => {
  const cleaned = cleanLayout({ windows: [{ ...layout.windows[0], cookie: 'x', html: '<p>' }], token: 'x' }, () => true);
  assert.deepEqual(Object.keys(cleaned.windows[0]).sort(), ['bounds', 'deployment', 'display', 'path', 'pinned', 'snapGroup']);
  assert.equal(cleaned.token, undefined);
  assert.throws(() => cleanName(''), /1 to 60/);
});

test('a desktop layout is exported under a file name every system can hold, whatever its name', () => {
  assert.equal(fileName('Morning'), 'Morning.meridian-desktop-layout.json');
  assert.equal(fileName('Before signing out, 2026-12-08 14:30'), 'Before signing out, 2026-12-08 14-30.meridian-desktop-layout.json');
  assert.equal(fileName('a\\b/c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j.meridian-desktop-layout.json');
});
