'use strict';
// A deployment's session ending, twelve hours after sign-in, after its idle time, or ended by an administrator: the
// desktop closes that deployment's windows and shows its sign-in, once, instead of leaving pages on charts that have
// stopped. The windows are reopened after the next sign-in only when it is the same person: the marker the
// session's own facts route gave while the session was live is the one it gives after the sign-in. Somebody else, or
// a read that fails, reopens none. The bar stays, and so does every other deployment's window. Signing out is
// requirement 19's (main.js, onSignedOut), and a sign-out on the way is never taken for a session's end.
//
// How a window meets the end of its session:
// - its page goes to the dashboard's sign-in, or a request of its page is sent there: the session has ended;
// - a request to a plugin's host is sent back through the dashboard, to the plugin's way in or its area, as the
//   host answers once its session has ended; or a request is answered 401. The host gives either answer for other
//   reasons too (a session on the host replaced by entering the plugin again, a plugin's own 401), so the desktop
//   asks the dashboard whether the person is still signed in before it acts, whatever the 401 carries.
// Many windows meeting it at once close once and show one sign-in.
const { onDashboardAt, pluginInstance, enterInstance, areaInstance, BAR_PAGE } = require('./origins');

// Where the dashboard answers a live session's own facts: the person's marker, the session's two ends and its clock
// (meridian-core, session.rs SESSION_PATH). A read that is not the person's use: it touches nothing.
const SESSION_FACTS = '/session';
// A session's own marker as the dashboard gives it: 22 base64url characters (meridian-core, session.rs MARKER_CHARS).
const MARKER = /^[A-Za-z0-9_-]{22}$/;

class SessionEnd {
  // signedIn(deployment, path) -> whether the person is signed in; openSignIn(deployment, then) -> the sign-in window;
  // signingOut(id) -> whether a sign-out of the deployment is on its way; facts(deployment) -> the dashboard's answer
  // to its session's own facts route, read through the deployment's own session, as { status, body }.
  constructor({ desk, layouts, signedIn, openSignIn, signingOut, facts }) {
    Object.assign(this, { desk, layouts, signedIn, openSignIn, signingOut, facts });
    this.asking = new Set(); // deployment ids whose dashboard is being asked whether the person is signed in
    this.held = new Map(); // deployment id -> { windows, person }: the windows its session's end closed, until sign-in
    this.markers = new Map(); // deployment id -> the marker of whoever is signed in, read while the session was live
    this.reading = new Map(); // deployment id -> the session whose marker is being read
    this.sessions = new Map(); // deployment id -> a count of its sessions' ends and sign-outs, so a late read is dropped
  }

  // Who is signed in on the deployment now: the session's own marker, from the dashboard's session facts route. Equal
  // for the same login, different for anyone else, and never a name. Null when the route gives none: no live session,
  // a refused or unavailable read, a dashboard that serves no marker, or no answer at all.
  async personOf(deployment) {
    try {
      const { status, body } = await this.facts(deployment);
      const marker = status === 200 ? body?.person_marker : null;
      return typeof marker === 'string' && MARKER.test(marker) ? marker : null;
    } catch {
      return null;
    }
  }

  // A window of the deployment showed a page. Its sign-in, in any window, the bar's included: the session there is
  // not the one whose marker is held, so it is forgotten. Any other page: the session is live, and its marker is read
  // once.
  shown(win) {
    const deployment = win?.deployment;
    if (!deployment || win.ended) return;
    const path = win.currentPath();
    if (!path) return;
    const id = deployment.id;
    if (/^\/sign-in(\?|$)/.test(path)) { this.forget(id); return; }
    if (win.afterSignIn) return;
    if (this.markers.has(id) || this.reading.has(id)) return;
    const session = this.sessions.get(id) || 0;
    this.reading.set(id, session);
    this.personOf(deployment).then((marker) => {
      if (this.reading.get(id) === session) this.reading.delete(id);
      if (marker && (this.sessions.get(id) || 0) === session) this.markers.set(id, marker);
    });
  }

  // The deployment's session ended or was signed out of: its marker is the past person's, and a read on its way is dropped.
  forget(id) {
    this.markers.delete(id);
    this.reading.delete(id);
    this.sessions.set(id, (this.sessions.get(id) || 0) + 1);
  }

  // A window of the deployment met the end of its session: `sure`, or to be asked of the dashboard first.
  met(win, sure) {
    if (!win || win.kind === 'bar' || win.afterSignIn || win.ended || !win.deployment) return;
    const deployment = win.deployment;
    if (this.signingOut(deployment.id)) return;
    if (sure) { this.end(deployment); return; }
    if (this.asking.has(deployment.id)) return;
    this.asking.add(deployment.id);
    this.signedIn(deployment, win.shownOrOpening() || BAR_PAGE)
      .then((yes) => { this.asking.delete(deployment.id); if (!yes) this.end(deployment); });
  }

  // A request of a page in the deployment's partition, redirected or answered: whether it says the session ended.
  answered(deployment, { webContentsId, url, redirectURL, statusCode }) {
    const win = [...this.desk.all].find((w) => w.view?.webContents && !w.view.webContents.isDestroyed() && w.view.webContents.id === webContentsId);
    if (!win || win.deployment?.id !== deployment.id) return;
    const address = deployment.address;
    if (redirectURL) {
      if (onDashboardAt(address, redirectURL, '/sign-in')) this.met(win, true);
      else if (pluginInstance(address, url) && (enterInstance(address, redirectURL) || areaInstance(address, redirectURL))) this.met(win, false);
    } else if (statusCode === 401) {
      this.met(win, false);
    }
  }

  // Sign-in already asked of the deployment: a sign-in window, or the bar at its sign-in.
  signInShown(id) {
    const bar = this.desk.bar();
    return [...this.desk.all].some((w) => w.deployment?.id === id && w.afterSignIn && !w.win.isDestroyed())
      || (bar?.deployment?.id === id && /^\/sign-in(\?|$)/.test(bar.currentPath() || ''));
  }

  end(deployment) {
    const id = deployment.id;
    if (this.signingOut(id)) return;
    const theirs = [...this.desk.all].filter((w) => w.kind !== 'bar' && w.deployment?.id === id && !w.afterSignIn && !w.ended && !w.win.isDestroyed());
    if (theirs.length === 0) return;
    const asked = this.signInShown(id);
    // The arrangement is kept before its windows close: as the last desktop layout, and the deployment's own windows
    // to open again after sign-in. A later window meeting the same end while sign-in is shown changes neither.
    if (!asked) {
      const last = this.layouts.keepLast();
      this.held.set(id, { windows: (last?.windows || []).filter((w) => w.deployment === id), person: this.markers.get(id) ?? null });
    }
    this.forget(id);
    for (const w of theirs) { w.ended = true; w.win.close(); }
    if (asked) return;
    const signIn = this.openSignIn(deployment, () => this.signedInAgain(deployment));
    // Closed with no sign-in done: nothing opens again, then or later.
    signIn.win.once('closed', () => { if (signIn.afterSignIn) this.held.delete(id); });
  }

  // Signed in again: the windows open again, once, as opening a desktop layout opens them, if the marker read now is
  // the one read before the session ended. Anyone else, or a read that fails, gets none, and the windows are forgotten.
  async signedInAgain(deployment) {
    const id = deployment.id;
    const held = this.held.get(id);
    this.held.delete(id);
    if (!held) return;
    const session = this.sessions.get(id) || 0;
    const now = await this.personOf(deployment);
    if (now && (this.sessions.get(id) || 0) === session) this.markers.set(id, now);
    if (held.person == null || now == null || now !== held.person) return;
    await this.layouts.reopen(held.windows).catch(() => {});
  }
}

module.exports = { SessionEnd, SESSION_FACTS };
