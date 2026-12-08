import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import storeModule from '../../src/main/store.js';

test('the store is its owner\'s alone, holds no credential, and pins replace each other', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-store-'));
  const store = new storeModule.Store(dir);
  const d = store.addDeployment({ address: 'meridian.example.com', name: 'Prod' });
  assert.equal(store.addDeployment({ address: 'https://meridian.example.com/' }).id, d.id, 'one entry per address');
  store.pin(d.id, 'AA');
  store.pin(d.id, 'BB');
  const file = path.join(dir, 'desktop.json');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const again = new storeModule.Store(dir);
  assert.deepEqual(again.deployment(d.id).pins, ['BB']);
  assert.deepEqual(Object.keys(again.deployment(d.id)).sort(), ['address', 'colour', 'id', 'name', 'notifications', 'pins']);
  fs.rmSync(dir, { recursive: true });
});

// A store 0.1 wrote: its setups, the default one, and whether it launched at start.
const v01 = (launchAtStart) => ({
  version: 1,
  deployments: [{ id: 'a1', address: 'http://meridian.localhost', name: 'Local', colour: '#2f6fde', pins: [], notifications: [] }],
  active: 'a1',
  setups: { Morning: { windows: [{ deployment: 'a1', path: '/plugins/fx?level=read', bounds: { x: 0, y: 0, width: 800, height: 600 }, display: null, pinned: false, snapGroup: null }], bar: null } },
  defaultSetup: 'Morning',
  launchDefaultAtStart: launchAtStart,
  last: null,
});

test('a saved setup from 0.1 is read as a desktop layout, and the file it came from is kept beside', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-store-'));
  const file = path.join(dir, 'desktop.json');
  fs.writeFileSync(file, JSON.stringify(v01(true)));
  const store = new storeModule.Store(dir);
  assert.equal(store.data.version, 2);
  assert.deepEqual(Object.keys(store.data.layouts), ['Morning']);
  assert.deepEqual(store.data.layouts.Morning, v01(true).setups.Morning);
  assert.equal(store.data.launchLayout, 'Morning', 'the default setup that launched at start opens at launch');
  for (const gone of ['setups', 'defaultSetup', 'launchDefaultAtStart']) assert.equal(store.data[gone], undefined, gone);
  store.save();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'desktop.v1.json'), 'utf8')), v01(true), 'the 0.1 file is kept');
  const again = new storeModule.Store(dir);
  assert.deepEqual(again.data.layouts, store.data.layouts);
  fs.rmSync(dir, { recursive: true });
});

test('a default setup that did not launch at start opens nothing at launch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-store-'));
  fs.writeFileSync(path.join(dir, 'desktop.json'), JSON.stringify(v01(false)));
  const store = new storeModule.Store(dir);
  assert.equal(store.data.launchLayout, null);
  assert.ok(store.data.layouts.Morning);
  fs.rmSync(dir, { recursive: true });
});
