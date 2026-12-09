import test from 'node:test';
import assert from 'node:assert/strict';
import snapping from '../../src/main/snap.js';

const { snap, groups, fit, placeOn, centredIn, NEAR } = snapping;
const area = { x: 0, y: 25, width: 1920, height: 1055 };

test('an edge within reach meets the edge beside it; size is kept', () => {
  const left = { x: 100, y: 100, width: 600, height: 500 };
  const moving = { x: 700 + NEAR - 2, y: 130, width: 400, height: 300 };
  assert.deepEqual(snap(moving, [left], area), { x: 700, y: 130, width: 400, height: 300 });
});

test('edges snap to the work area too, and nothing far away moves a window', () => {
  assert.deepEqual(snap({ x: 5, y: 30, width: 300, height: 200 }, [], area), { x: 0, y: 25, width: 300, height: 200 });
  const far = { x: 400, y: 400, width: 300, height: 200 };
  assert.deepEqual(snap(far, [{ x: 0, y: 0, width: 100, height: 100 }], area), far);
});

test('a window does not snap to one it does not face', () => {
  const other = { x: 100, y: 100, width: 600, height: 100 };
  const moving = { x: 705, y: 600, width: 200, height: 200 };
  assert.equal(snap(moving, [other], area).x, 705);
});

test('touching windows form a snap group; a lone window has none', () => {
  const g = groups([
    { x: 0, y: 0, width: 100, height: 100 }, { x: 100, y: 0, width: 100, height: 100 },
    { x: 500, y: 500, width: 100, height: 100 }, { x: 100, y: 100, width: 100, height: 50 },
  ]);
  assert.deepEqual(g, [1, 1, null, 1]);
});

test('bounds from a display that has gone are fitted to another, keeping proportions', () => {
  const r = fit({ x: 960, y: 0, width: 960, height: 1080 }, { x: 0, y: 0, width: 1920, height: 1080 }, { x: 0, y: 0, width: 1280, height: 720 });
  assert.deepEqual(r, { x: 640, y: 0, width: 640, height: 720 });
});

// Displays as Electron gives them: bounds, and the work area within them.
const display = (x, width = 1920, height = 1080) => ({ bounds: { x, y: 0, width, height }, workArea: { x, y: 25, width, height: height - 25 } });
const within = (r, area) => r.x >= area.x && r.y >= area.y && r.x + r.width <= area.x + area.width && r.y + r.height <= area.y + area.height;

test('a desktop layout saved on three displays opens on one with every window on screen, by its proportion', () => {
  const saved = [0, 1920, 3840].map((x) => ({ bounds: { x: x + 960, y: 540, width: 960, height: 540 }, display: display(x).bounds }));
  const now = [display(0, 1280, 720)];
  for (const s of saved) {
    const r = placeOn(s, now);
    assert.ok(within(r, now[0].workArea), `${JSON.stringify(s.bounds)} placed at ${JSON.stringify(r)}`);
  }
  // Half way across and down the display it was saved on is half way across and down the one it opens on.
  assert.deepEqual(placeOn(saved[2], now), { x: 640, y: 360, width: 640, height: 360 });
});

test('a window on a display still there stays as saved; one off every display, or larger, is brought on screen', () => {
  const now = [display(0), display(1920)];
  const kept = { bounds: { x: 2000, y: 100, width: 800, height: 600 }, display: display(1920).bounds };
  assert.deepEqual(placeOn(kept, now), kept.bounds);
  const lost = { bounds: { x: 9000, y: 4000, width: 800, height: 600 }, display: null };
  assert.ok(now.some((d) => within(placeOn(lost, now), d.workArea)));
  const huge = { bounds: { x: 3840, y: 0, width: 5000, height: 3000 }, display: { x: 3840, y: 0, width: 5120, height: 2880 } };
  assert.ok(now.some((d) => within(placeOn(huge, now), d.workArea)));
});

test('a new window opens centred on the display it is opened on, never larger than its work area', () => {
  const second = { x: 1920, y: 0, width: 2560, height: 1415 };
  assert.deepEqual(centredIn({ width: 1100, height: 760 }, second), { x: 1920 + 730, y: 328, width: 1100, height: 760 });
  assert.deepEqual(centredIn({ width: 1100, height: 760 }, { x: -1280, y: 0, width: 1280, height: 700 }), { x: -1190, y: 0, width: 1100, height: 700 });
});
