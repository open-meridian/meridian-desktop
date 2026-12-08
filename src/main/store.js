'use strict';
// The person's own records on this machine (the-workspace ruling 10): the deployments they added, with a name,
// a colour and pinned certificate fingerprints, their desktop layouts, the one that opens at launch, and the
// global shortcut. One JSON file in the application-data folder, readable by its owner alone, written whole and
// renamed into place. It holds no credential: sessions are each deployment's partition's cookies.
//
// Version 2 (2026-12-08) renames 0.1's setups to desktop layouts. A version 1 file is read and migrated, and kept
// beside as desktop.v1.json the first time the store is written.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { canonicalAddress } = require('./origins');

const COLOURS = ['#2f6fde', '#1f9d6b', '#c2410c', '#9333ea', '#be123c', '#0e7490'];

function empty() { return { version: 2, deployments: [], active: null, layouts: {}, launchLayout: null, last: null }; }

// 0.1's store: its setups are desktop layouts, and the default setup, if it launched at start, opens at launch.
function fromVersion1(read) {
  const { setups, defaultSetup, launchDefaultAtStart, version, ...rest } = read;
  const layouts = setups && typeof setups === 'object' ? setups : {};
  const launchLayout = launchDefaultAtStart === true && typeof defaultSetup === 'string' && layouts[defaultSetup] ? defaultSetup : null;
  return { ...empty(), ...rest, layouts, launchLayout };
}

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'desktop.json');
    this.data = empty();
    try {
      const text = fs.readFileSync(this.file, 'utf8');
      const read = JSON.parse(text);
      if (read && read.version === 2) this.data = { ...empty(), ...read };
      else if (read && read.version === 1) { this.data = fromVersion1(read); this.version1 = text; }
      else if (read) this.unreadable = true; // a version this build does not know: kept aside, never overwritten
    } catch (failed) {
      if (failed.code !== 'ENOENT') this.unreadable = true; // kept aside, never overwritten silently
    }
  }

  save() {
    if (this.version1 !== undefined) {
      const kept = path.join(path.dirname(this.file), 'desktop.v1.json');
      if (!fs.existsSync(kept)) fs.writeFileSync(kept, this.version1, { mode: 0o600 });
      delete this.version1;
    }
    if (this.unreadable) {
      fs.renameSync(this.file, `${this.file}.unreadable-${Date.now()}`);
      this.unreadable = false;
    }
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(temp, this.file);
    fs.chmodSync(this.file, 0o600);
  }

  deployments() { return this.data.deployments; }
  deployment(id) { return this.data.deployments.find((d) => d.id === id) || null; }
  byAddress(address) { return this.data.deployments.find((d) => d.address === address) || null; }

  addDeployment({ address, name, colour }) {
    const canonical = canonicalAddress(address);
    const found = this.byAddress(canonical);
    if (found) return found;
    const label = String(name || '').trim().slice(0, 60) || new URL(canonical).hostname;
    const chosen = /^#[0-9a-f]{6}$/i.test(colour || '') ? colour : COLOURS[this.data.deployments.length % COLOURS.length];
    const added = { id: crypto.randomBytes(8).toString('hex'), address: canonical, name: label, colour: chosen, pins: [], notifications: [] };
    this.data.deployments.push(added);
    if (!this.data.active) this.data.active = added.id;
    this.save();
    return added;
  }

  removeDeployment(id) {
    this.data.deployments = this.data.deployments.filter((d) => d.id !== id);
    if (this.data.active === id) this.data.active = this.data.deployments[0]?.id ?? null;
    this.save();
  }

  setActive(id) { if (this.deployment(id)) { this.data.active = id; this.save(); } }

  pin(id, fingerprint) {
    const d = this.deployment(id);
    if (!d) return;
    // Accepting a new certificate replaces the old: a changed one is refused until accepted knowingly.
    d.pins = [fingerprint];
    this.save();
  }

  allowNotifications(id, origin, allowed) {
    const d = this.deployment(id);
    if (!d) return;
    d.notifications = d.notifications.filter((o) => o !== origin);
    if (allowed) d.notifications.push(origin);
    this.save();
  }
}

module.exports = { Store, COLOURS };
