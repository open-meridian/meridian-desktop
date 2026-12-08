import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import shortcutModule from '../../src/main/shortcut.js';

const require = createRequire(import.meta.url);
const { acceleratorOf } = require('../../src/renderer/keys.js');
const { Shortcut, DEFAULT } = shortcutModule;

// Electron's globalShortcut, as the operating system answers it: `refuses` lists what it will not grant. Electron 45
// grants an accelerator it cannot read (Nope+Q) as it would a real one, so the stand-in does too.
function os(refuses = []) {
  const held = new Map();
  return {
    held,
    register(accelerator, callback) {
      if (refuses.includes(accelerator)) return false;
      held.set(accelerator, callback); return true;
    },
    unregister(accelerator) { held.delete(accelerator); },
  };
}

test('the shortcut is set, brings the bar forward when pressed, and can be changed or turned off', () => {
  let pressed = 0;
  const g = os();
  const s = new Shortcut(g, () => { pressed++; });
  assert.deepEqual(s.set(undefined), { accelerator: DEFAULT, refused: null }, 'unset means the default');
  g.held.get(DEFAULT)();
  assert.equal(pressed, 1);
  assert.deepEqual(s.set('Control+Alt+K'), { accelerator: 'Control+Alt+K', refused: null });
  assert.deepEqual([...g.held.keys()], ['Control+Alt+K'], 'the old one is given back');
  assert.deepEqual(s.set(null), { accelerator: null, refused: null });
  assert.equal(g.held.size, 0);
});

test('a shortcut the operating system refuses, or one that is no shortcut, is reported and never thrown', () => {
  const g = os(['Control+Alt+K']);
  const s = new Shortcut(g, () => {});
  const refused = s.set('Control+Alt+K');
  assert.equal(refused.accelerator, 'Control+Alt+K');
  assert.match(refused.refused, /could not have Control\+Alt\+K/);
  for (const nonsense of ['Nope+Q', 'Q', 'Control+Alt', 'Control+Alt+Nope', '']) {
    assert.match(s.set(nonsense).refused, /could not have/, `${nonsense} is no shortcut`);
  }
  assert.equal(g.held.size, 0);
});

test('a key pressed with its modifiers is written as a shortcut; a key alone, or a modifier alone, is not one', () => {
  const key = (code, mods = {}) => ({ code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(acceleratorOf(key('KeyM', { ctrlKey: true, altKey: true, shiftKey: true })), 'Control+Alt+Shift+M');
  assert.equal(acceleratorOf(key('Space', { metaKey: true, shiftKey: true }), 'darwin'), 'Command+Shift+Space');
  assert.equal(acceleratorOf(key('Digit1', { altKey: true })), 'Alt+1');
  assert.equal(acceleratorOf(key('F9')), 'F9');
  assert.equal(acceleratorOf(key('KeyM')), null);
  assert.equal(acceleratorOf(key('ShiftLeft', { shiftKey: true })), null);
});
