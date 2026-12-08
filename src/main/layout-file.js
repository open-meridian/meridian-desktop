'use strict';
// What a desktop layout holds, checked; and the file one is exported to and imported from (the-workspace ruling 6;
// spec requirement 12, "setup" before 2026-12-08). A desktop layout holds, per window: the deployment, the path,
// bounds, display, pinned-on-top and snap group. It never holds a credential, a session or anything a page showed.
// Pure functions: tested in test/unit/layout-file.test.mjs.
const { isKeptPath, canonicalAddress } = require('./origins');

const FORMAT = 'meridian-desktop-layout';
// The file 0.1 exported, under the old name: the same fields, so it imports as a desktop layout.
const SETUP_FORMAT = 'meridian-desktop-setup';
const MOST_WINDOWS = 64;

function int(v, lo, hi) { return Number.isInteger(v) && v >= lo && v <= hi; }
function rect(r, minSize) {
  return r && typeof r === 'object' && int(r.x, -100000, 100000) && int(r.y, -100000, 100000)
    && int(r.width, minSize, 100000) && int(r.height, minSize, 100000);
}
function cleanRect(r) { return { x: r.x, y: r.y, width: r.width, height: r.height }; }

// One window of a desktop layout, checked and copied field by field so nothing else rides along. `known` says which
// deployment references are valid.
function cleanWindow(w, known) {
  if (!w || typeof w !== 'object') throw new Error('a window in the desktop layout is not a window');
  if (!known(w.deployment)) throw new Error('a window names a deployment the desktop layout does not hold');
  if (!isKeptPath(w.path)) throw new Error('a window\'s path is not a path on its deployment');
  if (!rect(w.bounds, 100)) throw new Error('a window\'s bounds are not a rectangle');
  if (w.display !== undefined && w.display !== null && !rect(w.display, 1)) throw new Error('a window\'s display is not a rectangle');
  if (w.snapGroup !== null && w.snapGroup !== undefined && !int(w.snapGroup, 1, MOST_WINDOWS)) throw new Error('a snap group is not a number');
  return {
    deployment: w.deployment, path: w.path, bounds: cleanRect(w.bounds), display: w.display ? cleanRect(w.display) : null,
    pinned: w.pinned === true, snapGroup: w.snapGroup ?? null,
  };
}

function cleanLayout(s, known) {
  if (!s || typeof s !== 'object' || !Array.isArray(s.windows)) throw new Error('that is not a desktop layout');
  if (s.windows.length > MOST_WINDOWS) throw new Error(`a desktop layout holds at most ${MOST_WINDOWS} windows`);
  return {
    windows: s.windows.map((w) => cleanWindow(w, known)),
    bar: s.bar && rect(s.bar.bounds, 100) ? { bounds: cleanRect(s.bar.bounds), display: s.bar.display && rect(s.bar.display, 1) ? cleanRect(s.bar.display) : null } : null,
  };
}

function cleanName(name) {
  const n = String(name ?? '').trim();
  if (!n || n.length > 60 || /[\u0000-\u001f]/.test(n)) throw new Error('A desktop layout\'s name is 1 to 60 characters.');
  if (n === '__proto__') throw new Error('A desktop layout can\'t be called that.');
  return n;
}

// The exported file: the desktop layout with each deployment named by its address, name and colour, never its pinned
// certificate (the importing machine checks the certificate itself) and never anything of a session.
function exported(name, layout, deploymentOf) {
  const refs = new Map();
  for (const w of layout.windows) {
    if (!refs.has(w.deployment)) {
      const d = deploymentOf(w.deployment);
      if (!d) continue;
      refs.set(w.deployment, { ref: `d${refs.size + 1}`, address: d.address, name: d.name, colour: d.colour });
    }
  }
  return {
    format: FORMAT, version: 1, name,
    deployments: [...refs.values()],
    windows: layout.windows.filter((w) => refs.has(w.deployment)).map((w) => ({ ...w, deployment: refs.get(w.deployment).ref })),
    bar: layout.bar,
  };
}

// An imported file, checked: its name, its deployments (each a valid address) and its desktop layout by reference.
// A version 1 setup file, as 0.1 exported it, is read the same way.
function imported(text) {
  let file;
  try { file = JSON.parse(text); } catch { throw new Error('That file is not a desktop layout: it is not JSON.'); }
  if (!file || ![FORMAT, SETUP_FORMAT].includes(file.format) || file.version !== 1) throw new Error('That file is not a Meridian Desktop layout.');
  if (!Array.isArray(file.deployments) || file.deployments.length > MOST_WINDOWS) throw new Error('The desktop layout\'s deployments are not a list.');
  const deployments = file.deployments.map((d) => ({
    ref: String(d.ref), address: canonicalAddress(d.address),
    name: String(d.name ?? '').slice(0, 60), colour: /^#[0-9a-f]{6}$/i.test(d.colour ?? '') ? d.colour : null,
  }));
  const refs = new Set(deployments.map((d) => d.ref));
  return { name: cleanName(file.name), deployments, layout: cleanLayout(file, (ref) => refs.has(ref)) };
}

// The file a desktop layout is exported to by default: a name may hold characters no Windows file name can (a time's
// colon), so each becomes a hyphen. Import reads any .json by its format, so files named otherwise still open.
function fileName(name) { return `${String(name).replace(/[\\/:*?"<>|]/g, '-')}.meridian-desktop-layout.json`; }

module.exports = { FORMAT, SETUP_FORMAT, MOST_WINDOWS, cleanLayout, cleanName, exported, imported, fileName };
