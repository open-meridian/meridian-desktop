import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import build from '../../src/main/build.js';

test('a build says it is unsigned unless the release workflow marked it signed', () => {
  assert.equal(build.label({ name: 'meridian-desktop' }), 'Unsigned build');
  assert.equal(build.label({ signedBuild: 'true' }), 'Unsigned build', 'only the boolean true marks a build signed');
  assert.equal(build.label({ signedBuild: false }), 'Unsigned build');
  assert.equal(build.label(null), 'Unsigned build');
  assert.equal(build.label({ signedBuild: true }), null);
});

test('the repository\'s own package.json is not marked signed, so a local build says it is unsigned', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(build.label(pkg), 'Unsigned build');
});

test('the About panel says an unsigned build is one', () => {
  assert.equal(build.about({ version: '0.1.0' }).version, 'Unsigned build');
  assert.equal(build.about({ version: '0.1.0' }).applicationVersion, '0.1.0');
  assert.equal(build.about({ version: '0.1.0', signedBuild: true }).version, '');
});
