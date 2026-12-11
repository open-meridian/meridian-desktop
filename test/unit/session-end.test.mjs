import test from 'node:test';
import assert from 'node:assert/strict';
import sessionEnd from '../../src/main/session-end.js';

const { SessionEnd } = sessionEnd;
const MARKER = 'AbCdEfGhIjKlMnOpQrSt_-';
const OTHER = 'zYxWvUtSrQpOnMlKjIhG-_';
const DEPLOYMENT = { id: 'd1', address: 'https://m.example.com' };
const flush = () => new Promise((r) => setImmediate(r));

// A window of the deployment as the desk holds it: shown at `path`, closed by the session's end.
function windowAt(path, deployment = DEPLOYMENT) {
  return {
    kind: 'dashboard', deployment, afterSignIn: null, ended: false,
    currentPath: () => path, shownOrOpening: () => path,
    win: { closed: false, isDestroyed() { return this.closed; }, close() { this.closed = true; }, once() {} },
  };
}

// SessionEnd over a desk of `wins`, whose session's facts route answers `answers` in turn (the last one repeats).
function over(wins, answers) {
  const asked = [];
  const reopened = [];
  const signIns = [];
  const s = new SessionEnd({
    desk: { all: new Set(wins), bar: () => null },
    layouts: { keepLast: () => ({ windows: wins.map((w) => ({ deployment: w.deployment.id, path: w.currentPath() })) }), reopen: async (w) => { reopened.push(w); } },
    signedIn: async () => false,
    openSignIn: (deployment, then) => { const w = windowAt('/sign-in'); w.afterSignIn = then; signIns.push(w); return w; },
    signingOut: () => false,
    facts: async (deployment) => {
      asked.push(deployment.id);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (next instanceof Error) throw next;
      return next;
    },
  });
  return { s, asked, reopened, signIns };
}
const live = (marker) => ({ status: 200, body: { idle_ends_at_ms: 2, absolute_ends_at_ms: 3, now_ms: 1, ...(marker ? { person_marker: marker } : {}) } });
const ENDED = { status: 401, body: { error: 'not signed in' } };

test('who is signed in is the marker the session\'s own facts route answers, read through the deployment\'s own session', async () => {
  const { s, asked } = over([], [live(MARKER)]);
  assert.equal(await s.personOf(DEPLOYMENT), MARKER);
  assert.deepEqual(asked, ['d1']);
});

test('no live session, a refused or unavailable read, no marker or a malformed one, or no answer at all: nobody the desktop can tell', async () => {
  for (const answer of [ENDED, { status: 403, body: {} }, { status: 503, body: {} }, live(null), live(42), live('short'), live(`${MARKER}x`),
    live('AbCdEfGhIjKlMnOpQrS/+='), { status: 200, body: null }, new Error('unreachable')]) {
    const { s } = over([], [answer]);
    assert.equal(await s.personOf(DEPLOYMENT), null, JSON.stringify(answer?.body ?? answer?.message));
  }
});

test('a page shown with the session live learns the marker once; the sign-in page and a window waiting on sign-in learn nothing', async () => {
  const shown = windowAt('/delegations');
  const { s, asked } = over([shown], [live(MARKER)]);
  s.shown(windowAt('/sign-in'));
  s.shown({ ...windowAt('/bar'), afterSignIn: () => {} });
  await flush();
  assert.deepEqual(asked, []);
  s.shown(shown);
  s.shown(shown);
  await flush();
  s.shown(shown);
  await flush();
  assert.deepEqual(asked, ['d1']);
  assert.equal(s.markers.get('d1'), MARKER);
});

test('the same person signing in again gets the windows back, once', async () => {
  const wins = [windowAt('/delegations'), windowAt('/plugins/alpha/enter?level=write')];
  const { s, reopened, signIns } = over(wins, [live(MARKER)]);
  s.shown(wins[0]);
  await flush();
  s.end(DEPLOYMENT);
  assert.ok(wins.every((w) => w.win.closed));
  assert.equal(signIns.length, 1);
  await signIns[0].afterSignIn();
  assert.equal(reopened.length, 1);
  assert.deepEqual(reopened[0].map((w) => w.path), ['/delegations', '/plugins/alpha/enter?level=write']);
  assert.equal(s.held.size, 0);
});

test('somebody else, a read that fails after sign-in, or a marker never learned while the session was live: nothing opens again', async () => {
  for (const after of [live(OTHER), ENDED, { status: 503, body: {} }, live(null), new Error('unreachable')]) {
    const wins = [windowAt('/delegations')];
    const { s, reopened, signIns } = over(wins, [live(MARKER), after]);
    s.shown(wins[0]);
    await flush();
    s.end(DEPLOYMENT);
    await signIns[0].afterSignIn();
    assert.deepEqual(reopened, [], JSON.stringify(after?.body ?? after?.message));
    assert.equal(s.held.size, 0);
  }
  // Never learned: the session ended before any page of it was shown.
  const wins = [windowAt('/delegations')];
  const { s, reopened, signIns } = over(wins, [live(MARKER)]);
  s.end(DEPLOYMENT);
  await signIns[0].afterSignIn();
  assert.deepEqual(reopened, []);
});

test('a marker read while the session ends is not kept for the next one, and a session\'s end or a sign-out forgets it', async () => {
  let answer;
  const wins = [windowAt('/delegations')];
  const { s, signIns, reopened } = over(wins, [live(MARKER)]);
  s.facts = () => new Promise((r) => { answer = r; });
  s.shown(wins[0]);
  s.end(DEPLOYMENT); // the session ends while the read is on its way
  answer(live(MARKER));
  await flush();
  assert.equal(s.markers.has('d1'), false);
  s.facts = async () => live(MARKER);
  await signIns[0].afterSignIn();
  assert.deepEqual(reopened, []);
  // After sign-in the marker is the one read then; a sign-out forgets it.
  assert.equal(s.markers.get('d1'), MARKER);
  s.forget('d1');
  assert.equal(s.markers.has('d1'), false);
});

test('a window of the deployment at its sign-in, the bar\'s included, forgets the marker: the next session may be somebody else\'s', async () => {
  // The session ends with only the bar open, so no window meets its end; somebody else signs in in the bar, opens
  // windows, and their session ends; the first person then signs in. Nothing of the second person's opens for them.
  const bar = { ...windowAt('/bar'), kind: 'bar' };
  const { s, reopened, signIns } = over([bar], [live(MARKER)]);
  s.shown(bar);
  await flush();
  assert.equal(s.markers.get('d1'), MARKER);
  bar.currentPath = () => '/sign-in';
  s.shown(bar);
  assert.equal(s.markers.has('d1'), false);
  s.facts = async () => live(OTHER);
  bar.currentPath = () => '/bar';
  s.shown(bar);
  await flush();
  assert.equal(s.markers.get('d1'), OTHER);
  const theirs = windowAt('/delegations');
  s.desk.all.add(theirs);
  s.end(DEPLOYMENT);
  assert.equal(s.held.get('d1').person, OTHER);
  s.facts = async () => live(MARKER);
  await signIns[0].afterSignIn();
  assert.deepEqual(reopened, []);
});
