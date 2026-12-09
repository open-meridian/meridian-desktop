'use strict';
// A deployment's session ending, twelve hours after sign-in, after its idle time, or ended by an administrator: the
// desktop closes that deployment's windows and shows its sign-in, once, instead of leaving pages on charts that have
// stopped (the product owner, 2026-12-09, Q41). After sign-in, the same person gets those windows back where they were
// (Q45, "assuming the same login"). The bar stays, and so does every other deployment's window. Signing out is
// requirement 19's (main.js, onSignedOut), and a sign-out on the way is never taken for a session's end.
//
// How a window meets the end of its session:
// - its page goes to the dashboard's sign-in, or a request of its page is sent there: the session has ended;
// - a request to a plugin's host is sent back through the dashboard, to the plugin's way in or its area, as the
//   host answers once its session has ended; or a request is answered 401. The host gives either answer for other
//   reasons too (a session on the host replaced by entering the plugin again, a plugin's own 401), so the desktop
//   asks the dashboard whether the person is still signed in before it acts. The plugin host's 401 for a script's
//   request after its session ends, carrying a fixed marker, is core's to ship (batch k1 item 1): once it does, a 401
//   carrying that marker is an end by itself, with no need to ask.
// Many windows meeting it at once close once and show one sign-in.
const { onDashboardAt, pluginInstance, enterInstance, areaInstance, BAR_PAGE } = require('./origins');

class SessionEnd {
  // signedIn(deployment, path) -> whether the person is signed in; openSignIn(deployment, then) -> the sign-in window;
  // signingOut(id) -> whether a sign-out of the deployment is on its way.
  constructor({ desk, layouts, signedIn, openSignIn, signingOut }) {
    Object.assign(this, { desk, layouts, signedIn, openSignIn, signingOut });
    this.asking = new Set(); // deployment ids whose dashboard is being asked whether the person is signed in
    this.held = new Map(); // deployment id -> { windows, person }: the windows its session's end closed, until sign-in
  }

  // Who is signed in on the deployment, as core marks the person for the desktop, learned while the session was live:
  // equal for the same login, and never a name. Null while the desktop can't tell, which is always for now: core marks no subject yet, and the
  // dashboard's display name is not a login. Known gap: nothing reopens after a session's end until core marks one.
  personOf() { return null; }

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
      this.held.set(id, { windows: (last?.windows || []).filter((w) => w.deployment === id), person: this.personOf(deployment) });
    }
    for (const w of theirs) { w.ended = true; w.win.close(); }
    if (asked) return;
    const signIn = this.openSignIn(deployment, () => this.signedInAgain(deployment));
    // Closed with no sign-in done: nothing opens again, then or later.
    signIn.win.once('closed', () => { if (signIn.afterSignIn) this.held.delete(id); });
  }

  // Signed in again: the windows open again, once, as opening a desktop layout opens them, if the person is the one
  // whose session ended. Anyone else, or a person the desktop can't tell, gets none, and the windows are forgotten.
  signedInAgain(deployment) {
    const held = this.held.get(deployment.id);
    this.held.delete(deployment.id);
    if (!held) return;
    const now = this.personOf(deployment);
    if (held.person == null || now == null || now !== held.person) return;
    this.layouts.reopen(held.windows).catch(() => {});
  }
}

module.exports = { SessionEnd };
