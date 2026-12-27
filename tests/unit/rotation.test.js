import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TWIST_THRESHOLD,
  canvasToView,
  coverSize,
  createTwist,
  frame,
  rotate,
  viewExtent,
  viewToCanvas,
} from '../../js/core/rotation.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const view = { x: 412, y: 839 };
const canvas = coverSize(view);

test('with east at the top, what is east of the middle shows above it', () => {
  const p = canvasToView({ x: canvas.x / 2 + 100, y: canvas.y / 2 }, view, canvas, 90);
  near(p.x, view.x / 2);
  near(p.y, view.y / 2 - 100);
});

test('screen to canvas and back is the same place at any bearing', () => {
  for (const bearing of [0, 1, 45, 90, 200, 359.5]) {
    const p = canvasToView(viewToCanvas({ x: 30, y: 700 }, view, canvas, bearing), view, canvas, bearing);
    near(p.x, 30);
    near(p.y, 700);
  }
});

test('the canvas covers the screen at every bearing and shares its middle', () => {
  for (const v of [view, { x: 1280, y: 720 }, { x: 361, y: 640 }]) {
    const c = coverSize(v);
    assert.equal((c.x - v.x) % 2, 0);
    assert.equal((c.y - v.y) % 2, 0);
    for (let bearing = 0; bearing < 360; bearing += 7)
      for (const corner of [
        { x: 0, y: 0 },
        { x: v.x, y: 0 },
      ]) {
        const p = viewToCanvas(corner, v, c, bearing);
        assert.ok(p.x >= -1e-6 && p.y >= -1e-6 && p.x <= c.x + 1e-6 && p.y <= c.y + 1e-6);
      }
  }
});

test('the part that needs tiles: the screen itself north-up, its sides swapped at 90 degrees', () => {
  assert.deepEqual(viewExtent(view, 0), view);
  const side = viewExtent(view, 90);
  near(side.x, view.y);
  near(side.y, view.x);
});

test('framing puts every point in the space, at the deepest whole zoom, at any bearing', () => {
  const points = [
    { x: 100, y: 100 },
    { x: 100.4, y: 100.1 },
    { x: 100.2, y: 100.7 },
  ];
  const space = { x: 300, y: 500 };
  const spread = (zoom, bearing, center) =>
    points.map((p) => rotate({ x: (p.x - center.x) * 2 ** zoom, y: (p.y - center.y) * 2 ** zoom }, -bearing));
  const fits = (list) => list.every((p) => Math.abs(p.x) <= 150 + 1e-6 && Math.abs(p.y) <= 250 + 1e-6);
  for (const bearing of [0, 30, 90, 222]) {
    const { center, zoom } = frame(points, space, bearing);
    assert.ok(fits(spread(zoom, bearing, center)));
    assert.ok(!fits(spread(zoom + 1, bearing, center)));
  }
});

test('framing one point: its place, with no zoom limit of its own', () => {
  const { center, zoom } = frame([{ x: 5, y: 6 }], { x: 100, y: 100 }, 0);
  assert.deepEqual(center, { x: 5, y: 6 });
  assert.equal(zoom, Infinity);
});

test('a twist: nothing before the threshold, then no jump, and the ground follows the fingers', () => {
  const twist = createTwist(0, 0, TWIST_THRESHOLD);
  assert.equal(twist(6), null);
  assert.equal(twist(-6), null);
  assert.equal(twist(-10), 0);
  near(twist(-40), 30); // fingers counter-clockwise: the bearing grows
  near(twist(-100), 90);
});

test('a twist across the ±180 seam keeps going the same way', () => {
  const twist = createTwist(170, 100);
  near(twist(-170), 80);
  near(twist(-150), 60);
});

test('a twist stops at north when near it', () => {
  const twist = createTwist(0, 30);
  assert.equal(twist(27), 0);
  assert.equal(twist(33), 0);
  near(twist(20), 10);
});
