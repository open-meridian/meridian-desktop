'use strict';
// The bar's own part (spec requirement 7): the person's deployments, their desktop layouts (save, open, rename,
// remove, export, import, and the one that opens at launch), the global shortcut, and Quit. Below it, the deployment
// view shows the deployment's plugins home; its plugin links open plugin windows.
const $ = (id) => document.getElementById(id);
let state = null;
let platform = '';

function option(value, text, selected) { const o = document.createElement('option'); o.value = value; o.textContent = text; o.selected = selected; return o; }

async function act(action, arg) {
  const said = await window.desk.act(action, arg);
  $('refused').hidden = !said.refused;
  $('refused').textContent = said.refused || '';
  if (said.done && said.done.deployments) state = said.done;
  return said;
}

function fit() { window.desk.act('height', document.body.scrollHeight); }

// The shortcut as the person reads it on this machine.
function shown(accelerator) {
  if (!accelerator) return 'Off';
  return accelerator.replace('CommandOrControl', platform === 'darwin' ? 'Command' : 'Control');
}

async function draw() {
  const info = await window.desk.info();
  if (!info) return;
  state = info.bar;
  platform = info.platform || platform;
  // Unless the release workflow marked this build signed, the bar says it is not.
  $('build').hidden = !info.build;
  $('build').textContent = info.build || '';
  $('quit').textContent = state.quit;
  $('quit').title = state.quit;
  const deps = $('deployments');
  deps.replaceChildren(...(state.deployments.length ? state.deployments.map((d) => option(d.id, d.name, d.id === state.active)) : [option('', 'No deployment yet', true)]));
  const active = state.deployments.find((d) => d.id === state.active);
  document.documentElement.style.setProperty('--dep', active ? active.colour : 'transparent');
  $('remove').disabled = !active;
  const layouts = $('layouts');
  const chosen = layouts.value;
  layouts.replaceChildren(...(state.layouts.length
    ? state.layouts.map((n) => option(n, n === state.launchLayout ? `${n} (at launch)` : n, n === chosen))
    : [option('', 'No layout saved', true)]));
  for (const id of ['open', 'save', 'rename-open', 'remove-layout', 'atlaunch', 'export']) $(id).disabled = !state.layouts.length;
  $('atlaunch').setAttribute('aria-pressed', String(!!state.launchLayout && layouts.value === state.launchLayout));
  $('shortcut-now').textContent = `Now: ${shown(state.shortcut.accelerator)}`;
  $('shortcut-refused').hidden = !state.shortcut.refused;
  $('shortcut-refused').textContent = state.shortcut.refused || '';
  if (!state.deployments.length) $('add').hidden = false;
  renderNotice($('notice'), info.notice);
  fit();
}

function toggle(id, open) {
  $(id).hidden = !open;
  if (open && id === 'rename') $('rename').elements.name.value = $('layouts').value;
  if (open) $(id).querySelector('input').focus();
  fit();
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.open) return toggle(b.dataset.open, $(b.dataset.open).hidden);
  if (b.hasAttribute('data-close')) return toggle(b.closest('form').id, false);
  if (b.dataset.act) { await act(b.dataset.act); return draw(); }
  const layout = $('layouts').value;
  if (b.id === 'remove') await act('removeDeployment', $('deployments').value);
  if (b.id === 'open') await act('openLayout', layout);
  if (b.id === 'save') await act('saveLayout', layout);
  if (b.id === 'remove-layout') await act('removeLayout', layout);
  if (b.id === 'atlaunch') await act('markForLaunch', state.launchLayout === layout ? null : layout);
  if (b.id === 'export') await act('exportLayout', layout);
  if (b.id === 'import') await act('importLayout');
  if (b.id === 'shortcut-off') { await act('setShortcut', null); toggle('shortcut', false); }
  draw();
});
$('deployments').addEventListener('change', async (e) => { await act('selectDeployment', e.target.value); draw(); });
$('layouts').addEventListener('change', draw);
$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const said = await act('addDeployment', { address: f.get('address'), name: f.get('name'), colour: f.get('colour') });
  if (!said.refused) { e.target.reset(); toggle('add', false); }
  draw();
});
$('saveas').addEventListener('submit', async (e) => {
  e.preventDefault();
  const said = await act('saveLayout', new FormData(e.target).get('name'));
  if (!said.refused) { e.target.reset(); toggle('saveas', false); }
  draw();
});
$('rename').addEventListener('submit', async (e) => {
  e.preventDefault();
  const said = await act('renameLayout', { from: $('layouts').value, to: new FormData(e.target).get('name') });
  if (!said.refused) { e.target.reset(); toggle('rename', false); }
  draw();
});
// The shortcut field takes the keys pressed in it, written as the shortcut they name.
$('keys').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return;
  e.preventDefault();
  const accelerator = acceleratorOf(e, platform);
  if (accelerator) $('keys').value = accelerator;
});
$('shortcut').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!$('keys').value) return;
  const said = await act('setShortcut', $('keys').value);
  if (!said.refused) { e.target.reset(); toggle('shortcut', false); }
  draw();
});
window.desk.onUpdate(draw);
// Asked again whenever the bar's own height changes: a narrower window wraps it, and a panel opens or closes.
new ResizeObserver(fit).observe(document.body);
draw();
