'use strict';
// Desktop layouts ("setups" before 2026-12-08): named arrangements of windows, saved from the bar's menu and opened
// again (the-workspace ruling 6; spec requirement 12). They live in the person's store on this machine, are
// exported to a file and imported, and are invisible to the deployment. One may be marked to open at launch
// (requirement 15). Saving never happens silently, except the arrangement at quitting, kept as "last".
const fs = require('node:fs');
const { screen, dialog } = require('electron');
const { groups, placeOn } = require('./snap');
const { cleanLayout, cleanName, exported, imported, fileName } = require('./layout-file');

class Layouts {
  constructor({ store, desk, openWindow, signedIn, openSignIn }) {
    Object.assign(this, { store, desk, openWindow, signedIn, openSignIn });
    this.current = null; // the desktop layout last opened or saved, which a save at sign-out keeps the windows in
  }

  names() { return Object.keys(this.store.data.layouts).sort(); }
  named(name) { return Object.hasOwn(this.store.data.layouts, name) ? this.store.data.layouts[name] : null; }

  // The windows open now, as a desktop layout: every window on a path it can be opened at again, and the bar's place.
  // A window sent to sign in is kept at the path it showed before; a sign-in window is not kept.
  capture() {
    const wins = [...this.desk.all].filter((w) => w.kind !== 'bar' && !w.win.isDestroyed() && w.keptPath());
    const bounds = wins.map((w) => w.win.getBounds());
    const snapGroup = groups(bounds);
    const bar = this.desk.bar();
    return {
      windows: wins.map((w, i) => ({
        deployment: w.deployment.id, path: w.keptPath(), bounds: bounds[i],
        display: screen.getDisplayMatching(bounds[i]).bounds, pinned: w.win.isAlwaysOnTop(), snapGroup: snapGroup[i],
      })),
      bar: bar ? { bounds: bar.bounds(), display: screen.getDisplayMatching(bar.win.getBounds()).bounds } : null,
    };
  }

  save(name) {
    const n = cleanName(name);
    this.store.data.layouts[n] = cleanLayout(this.capture(), (id) => !!this.store.deployment(id));
    this.store.save();
    this.current = n;
    return n;
  }

  // The arrangement now, kept as "last"; what was kept, or null.
  keepLast() {
    try { this.store.data.last = cleanLayout(this.capture(), (id) => !!this.store.deployment(id)); this.store.save(); return this.store.data.last; } catch { return null; /* nothing to keep */ }
  }

  rename(from, to) {
    const layout = this.named(from);
    if (!layout) throw new Error(`No desktop layout is called ${from}.`);
    const n = cleanName(to);
    if (n === from) return n;
    if (this.named(n)) throw new Error(`A desktop layout is already called ${n}.`);
    delete this.store.data.layouts[from];
    this.store.data.layouts[n] = layout;
    if (this.store.data.launchLayout === from) this.store.data.launchLayout = n;
    if (this.current === from) this.current = n;
    this.store.save();
    return n;
  }

  // Removed only once the person says so: it can't be brought back.
  async remove(name) {
    if (!this.named(name)) throw new Error(`No desktop layout is called ${name}.`);
    const { response } = await dialog.showMessageBox({
      type: 'question', buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1,
      message: `Remove the desktop layout "${name}"?`, detail: 'Its windows stay open. The layout itself can\'t be brought back, unless it was exported.',
    });
    if (response !== 0) return false;
    delete this.store.data.layouts[name];
    if (this.store.data.launchLayout === name) this.store.data.launchLayout = null;
    if (this.current === name) this.current = null;
    this.store.save();
    return true;
  }

  // The one desktop layout that opens with the bar at launch, or none.
  markForLaunch(name) {
    if (name !== null && !this.named(name)) throw new Error(`No desktop layout is called ${name}.`);
    this.store.data.launchLayout = name;
    this.store.save();
  }

  // Open: the screen comes to match the desktop layout, as switching a workspace does. A window already open on the
  // same deployment and path is kept, put back at its saved place and pin; each open window stands for one saved
  // window at most. A deployment not signed in asks for sign-in once, in one window, and then its windows open. Each
  // window re-enters at its path under the checks every opening meets, so a plugin that is gone or no longer the
  // person's shows the dashboard's refusal in place. A display that has gone is replaced by another (snap.js,
  // placeOn). Every other window open before, but the bar, closes once all the layout's windows are opening: a
  // sign-in left undone leaves them as they were. Opened again, the same layout changes nothing.
  async open(name) {
    const layout = name === 'last' ? this.store.data.last : this.named(name);
    if (!layout) throw new Error(`No desktop layout is called ${name}.`);
    await this.put(layout.windows, { closeOthers: true });
    if (layout.bar && this.desk.bar()) this.desk.bar().win.setBounds(placeOn(layout.bar, screen.getAllDisplays()));
    if (name !== 'last') this.current = name;
  }

  // The windows a session's end closed, opened again as opening a desktop layout opens them, closing no other window
  // (session-end.js).
  reopen(windows) { return this.put(windows, { closeOthers: false }); }

  async put(windows, { closeOthers }) {
    const byDeployment = new Map();
    for (const w of windows) {
      if (!this.store.deployment(w.deployment)) continue;
      if (!byDeployment.has(w.deployment)) byDeployment.set(w.deployment, []);
      byDeployment.get(w.deployment).push(w);
    }
    const ready = new Map();
    for (const [id, wins] of byDeployment) ready.set(id, await this.signedIn(this.store.deployment(id), wins[0].path));
    // From here to the end nothing waits, so an opening started meanwhile has its windows already counted here.
    const displays = screen.getAllDisplays();
    const others = new Set([...this.desk.all].filter((w) => w.kind !== 'bar' && !w.win.isDestroyed()));
    const arrange = (deployment, wins) => {
      for (const saved of wins) {
        const bounds = placeOn(saved, displays);
        const kept = [...others].find((w) => !w.win.isDestroyed() && w.deployment?.id === deployment.id && w.shownOrOpening() === saved.path);
        if (!kept) { this.openWindow(deployment, saved.path, { bounds, pinned: saved.pinned }); continue; }
        others.delete(kept);
        kept.win.setBounds(bounds);
        kept.win.setAlwaysOnTop(!!saved.pinned, 'floating');
        kept.update();
      }
    };
    const closeRest = () => { if (closeOthers) for (const w of others) if (!w.win.isDestroyed()) w.win.close(); };
    let signingIn = 0;
    for (const [id, wins] of byDeployment) {
      const deployment = this.store.deployment(id);
      if (ready.get(id)) { arrange(deployment, wins); continue; }
      signingIn += 1;
      this.openSignIn(deployment, () => { arrange(deployment, wins); if (--signingIn === 0) closeRest(); });
    }
    if (signingIn === 0) closeRest();
  }

  async exportTo(name, filePath) {
    const layout = this.named(name);
    if (!layout) throw new Error(`No desktop layout is called ${name}.`);
    let target = filePath;
    if (!target) {
      const chosen = await dialog.showSaveDialog({ title: 'Export the desktop layout', defaultPath: fileName(name), filters: [{ name: 'Desktop layout', extensions: ['json'] }] });
      if (chosen.canceled || !chosen.filePath) return null;
      target = chosen.filePath;
    }
    const file = exported(name, layout, (id) => this.store.deployment(id));
    fs.writeFileSync(target, JSON.stringify(file, null, 2), { mode: 0o600 });
    return target;
  }

  // Import: each deployment is added by its address (or matched to one already here), never with a pin, and the
  // desktop layout is kept under its name. The person signs in when it is opened. A 0.1 setup file imports too.
  async importFrom(filePath) {
    let source = filePath;
    if (!source) {
      const chosen = await dialog.showOpenDialog({ title: 'Import a desktop layout', properties: ['openFile'], filters: [{ name: 'Desktop layout', extensions: ['json'] }] });
      if (chosen.canceled || !chosen.filePaths[0]) return null;
      source = chosen.filePaths[0];
    }
    const stat = fs.statSync(source);
    if (stat.size > 1 << 20) throw new Error('That file is too large to be a desktop layout.');
    const { name, deployments, layout } = imported(fs.readFileSync(source, 'utf8'));
    const ids = new Map();
    for (const d of deployments) ids.set(d.ref, this.store.addDeployment({ address: d.address, name: d.name, colour: d.colour }).id);
    layout.windows = layout.windows.map((w) => ({ ...w, deployment: ids.get(w.deployment) }));
    this.store.data.layouts[name] = layout;
    this.store.save();
    return name;
  }
}

module.exports = { Layouts };
