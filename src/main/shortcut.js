'use strict';
// The global shortcut that brings the bar forward (spec requirement 16). The person can change it or turn it off;
// a shortcut the operating system will not grant, or one that is no shortcut at all, is reported and never fatal.
// `keys` is Electron's globalShortcut: tested with a stand-in in test/unit/shortcut.test.mjs.

// Unset means this; null means off.
const DEFAULT = 'CommandOrControl+Alt+Shift+M';

// Electron grants an accelerator it cannot read as if it were one, so the desktop reads it first: modifiers, then one
// key, and a key alone only if it is a function key (any other key alone would be taken from every application).
const MODIFIERS = new Set(['command', 'cmd', 'control', 'ctrl', 'commandorcontrol', 'cmdorctrl', 'alt', 'option', 'altgr', 'shift', 'super', 'meta']);
const NAMED = new Set(['plus', 'space', 'tab', 'backspace', 'delete', 'insert', 'return', 'enter', 'up', 'down', 'left', 'right',
  'home', 'end', 'pageup', 'pagedown', 'escape', 'esc', 'printscreen']);
function isShortcut(accelerator) {
  const parts = String(accelerator).split('+');
  const key = parts.pop().toLowerCase();
  const mods = parts.map((p) => p.toLowerCase());
  if (!mods.every((m) => MODIFIERS.has(m)) || new Set(mods).size !== mods.length) return false;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(key)) return true;
  return mods.length > 0 && (/^[a-z0-9]$/.test(key) || /^[)!@#$%^&*(:;<>=,\-_.?\/~`{}[\]|\\'"]$/.test(key) || NAMED.has(key));
}

class Shortcut {
  constructor(keys, onPress) { this.keys = keys; this.onPress = onPress; this.state = { accelerator: null, refused: null }; }

  // Sets `accelerator` (undefined for the default, null for off), giving back the one held before. Answers what is
  // set now, and why not when the operating system refused it.
  set(accelerator) {
    const wanted = accelerator === undefined ? DEFAULT : accelerator;
    if (this.held) { try { this.keys.unregister(this.held); } catch { /* already gone */ } this.held = null; }
    if (wanted === null) { this.state = { accelerator: null, refused: null }; return this.state; }
    let granted = false;
    if (isShortcut(wanted)) { try { granted = this.keys.register(wanted, () => this.onPress()); } catch { granted = false; } }
    if (granted) this.held = wanted;
    this.state = {
      accelerator: wanted,
      refused: granted ? null : `The desktop could not have ${wanted}: another application may hold it, or it is not a shortcut. Choose another.`,
    };
    return this.state;
  }

  press() { this.onPress(); }
}

module.exports = { Shortcut, DEFAULT };
