'use strict';
// A key pressed in the bar's shortcut field, written as the shortcut it names (Electron's accelerator), or null when
// it names none: a key needs a modifier, except a function key. Tested in test/unit/shortcut.test.mjs.
function acceleratorOf(e, platform) {
  const code = String(e.code || '');
  let key = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else if (['Space', 'Enter', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown'].includes(code)) key = code;
  else if (/^Arrow(Up|Down|Left|Right)$/.test(code)) key = code.slice(5);
  if (!key) return null;
  const mods = [];
  if (e.metaKey) mods.push(platform === 'darwin' ? 'Command' : 'Super');
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (!mods.length && !/^F\d+$/.test(key)) return null;
  return [...mods, key].join('+');
}

if (typeof module !== 'undefined') module.exports = { acceleratorOf };
