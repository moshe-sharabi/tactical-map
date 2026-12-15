import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DECLINATION,
  angleDiff,
  chainRoutes,
  arrivalRadius,
  createHeadingTracker,
  createRouteFollower,
  createTrackRecorder,
  eta,
  formatDuration,
  headingFromOrientation,
  orientRoute,
  relativeBearing,
  routeProgress,
} from '../../js/core/nav.js';

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} ${actual} vs ${expected}`);

/** A position `meters` north and east of a base point. */
const BASE = { lat: 31.5, lon: 35.0 };
const at = (north, east = 0) => ({
  lat: BASE.lat + north / 110540,
  lon: BASE.lon + east / (111320 * Math.cos((BASE.lat * Math.PI) / 180)),
});

test('angleDiff wraps around north', () => {
  assert.equal(angleDiff(10, 350), 20);
  assert.equal(angleDiff(350, 10), -20);
  assert.equal(angleDiff(180, 0), 180);
  assert.equal(relativeBearing(90, 45), 45);
  assert.equal(relativeBearing(0, 270), 90);
});

test('compass heading: phone flat uses the top of the screen, upright uses its back', () => {
  // Flat, top pointing east: alpha is counter-clockwise, so 270.
  near(headingFromOrientation({ alpha: 270, beta: 0, gamma: 0 }), 90, 0.01, 'flat');
  // Flat, landscape (screen turned 90°): the top of the screen is 90° further.
  near(headingFromOrientation({ alpha: 0, beta: 0, gamma: 0 }, 90), 90, 0.01, 'landscape');
  // Upright (beta 90), back of the phone facing north-ish: still north.
  near(headingFromOrientation({ alpha: 0, beta: 90, gamma: 0 }), 0, 0.01, 'upright');
  near(headingFromOrientation({ alpha: 90, beta: 80, gamma: 0 }), 270, 0.01, 'upright west');
  // iOS gives the heading itself.
  assert.equal(headingFromOrientation({ webkitCompassHeading: 123, alpha: 5 }), 123);
  assert.equal(headingFromOrientation({ alpha: null }), null);
});

test('heading: compass when it is there, corrected to true north', () => {
  const h = createHeadingTracker();
  h.compass(100, 0);
  const now = h.current(100);
  assert.equal(now.source, 'compass');
  assert.equal(now.compass, 'ok');
  near(now.heading, 100 + DECLINATION, 1e-9);
});

/** Walks north at 1.5 m/s, one fix a second, feeding the compass reading `compass` meanwhile. */
function walk(h, { seconds, compass, from = 0, heading = null }) {
  for (let s = from; s < from + seconds; s++) {
    if (compass != null) h.compass(compass, s * 1000);
    h.fix({ ...at(s * 1.5), accuracy: 5, speed: 1.5, heading }, s * 1000 + 1);
  }
  return h.current((from + seconds - 1) * 1000 + 2);
}

test('heading: no compass, the GPS course while moving, nothing when standing', () => {
  const h = createHeadingTracker();
  h.setCompassAccess('unsupported');
  assert.equal(h.current(0).source, 'none');
  const now = walk(h, { seconds: 10, compass: null });
  assert.equal(now.source, 'gps');
  assert.equal(now.compass, 'unsupported');
  near(now.heading, 0, 1, 'course north');
  assert.equal(now.moving, true);
});

test('heading: the device course is used when it gives one', () => {
  const h = createHeadingTracker();
  h.setCompassAccess('denied');
  const now = walk(h, { seconds: 3, compass: null, heading: 42 });
  assert.equal(now.source, 'gps');
  assert.equal(now.heading, 42);
  assert.equal(now.compass, 'denied');
});

test('heading: a compass that agrees with the walk is kept', () => {
  const h = createHeadingTracker();
  const now = walk(h, { seconds: 12, compass: 360 - DECLINATION + 5 });
  assert.equal(now.source, 'compass');
  assert.equal(now.compass, 'ok');
});

test('heading: a compass far off the walking direction is flagged and the GPS course takes over', () => {
  const h = createHeadingTracker();
  // Reads 90° (east) while the user walks north.
  const moving = walk(h, { seconds: 12, compass: 90 });
  assert.equal(moving.compass, 'suspect');
  assert.equal(moving.source, 'gps');
  near(moving.heading, 0, 1);
  // Stopped: the compass is all there is, still flagged.
  h.compass(90, 20000);
  h.fix({ ...at(18), accuracy: 5, speed: 0 }, 20001);
  const standing = h.current(20002);
  assert.equal(standing.source, 'compass');
  assert.equal(standing.compass, 'suspect');
  // The compass comes right: trusted again.
  const fixed = walk(h, { seconds: 12, compass: 360 - DECLINATION, from: 30 });
  assert.equal(fixed.compass, 'ok');
  assert.equal(fixed.source, 'compass');
});

test('heading: the last GPS course stays a while after stopping, marked old', () => {
  const h = createHeadingTracker();
  walk(h, { seconds: 10, compass: null });
  h.fix({ ...at(14), accuracy: 5, speed: 0 }, 14000);
  const now = h.current(16000);
  assert.equal(now.source, 'gps');
  assert.equal(now.stale, true);
  assert.equal(h.current(60000).source, 'none');
});

test('heading: poor iOS compass accuracy is flagged, and the GPS course used while moving', () => {
  const h = createHeadingTracker();
  for (let s = 0; s < 10; s++) {
    h.compass(360 - DECLINATION, s * 1000, 45);
    h.fix({ ...at(s * 1.5), accuracy: 5, speed: 1.5 }, s * 1000 + 1);
  }
  const now = h.current(9002);
  assert.equal(now.compass, 'inaccurate');
  assert.equal(now.source, 'gps');
});

test('eta and durations', () => {
  assert.equal(eta(1000, 0.1), null);
  assert.equal(eta(900, 1.5), 600);
  assert.equal(formatDuration(30), '30 שנ׳');
  assert.equal(formatDuration(600), '10 דק׳');
  assert.equal(formatDuration(3900), '1:05 שע׳');
  assert.equal(arrivalRadius(3), 15);
  assert.equal(arrivalRadius(200), 60);
});

// An L: 1000 m north, then 1000 m east.
const L_ROUTE = [at(0), at(1000), at(1000, 1000)].map((p) => [p.lat, p.lon]);

test('route progress: along, remaining and the side of the route', () => {
  const right = routeProgress(L_ROUTE, at(400, 30));
  assert.equal(right.segment, 0);
  near(right.crossTrack, 30, 0.5, 'right is positive');
  near(right.done, 400, 1);
  near(right.remaining, 1600, 1);
  near(right.toNext, 600, 5);

  const left = routeProgress(L_ROUTE, at(1050, 500));
  assert.equal(left.segment, 1);
  near(left.crossTrack, -50, 0.5, 'left (north of an eastward leg) is negative');
  near(left.done, 1500, 1);
});

test('route progress prefers going on over going back where the route passes close to itself', () => {
  // Out north and back south 20 m to the east.
  const loop = [at(0), at(500), at(500, 20), at(0, 20)].map((p) => [p.lat, p.lon]);
  const pos = at(250, 9);
  assert.equal(routeProgress(loop, pos, 0).segment, 0);
  assert.equal(routeProgress(loop, pos, 2).segment, 2);
});

test('route follower: next vertex, off-route alarm after a few fixes, arrival', () => {
  const f = createRouteFollower(L_ROUTE);
  let s = f.update({ ...at(100), accuracy: 5 });
  assert.equal(s.target, 1);
  assert.equal(s.offRoute, false);

  // Strays 80 m: the alarm needs three fixes in a row.
  assert.equal(f.update({ ...at(300, 80), accuracy: 5 }).offRoute, false);
  assert.equal(f.update({ ...at(310, 80), accuracy: 5 }).offRoute, false);
  s = f.update({ ...at(320, 80), accuracy: 5 });
  assert.equal(s.offRoute, true);
  assert.equal(s.leftRoute, true);
  assert.equal(f.update({ ...at(330, 80), accuracy: 5 }).leftRoute, false);
  // Back within 0.7 of the limit.
  s = f.update({ ...at(340, 10), accuracy: 5 });
  assert.equal(s.offRoute, false);
  assert.equal(s.backOnRoute, true);

  // At the corner: on to the last vertex.
  s = f.update({ ...at(995, 3), accuracy: 5 });
  assert.equal(s.target, 2);
  assert.equal(s.arrived, false);
  s = f.update({ ...at(1000, 990), accuracy: 5 });
  assert.equal(s.arrived, true);
});

test('a two-way route starts from the end nearer the user; a directed one from its start', () => {
  const route = { coords: L_ROUTE };
  assert.equal(orientRoute(route, at(1000, 900))[0], L_ROUTE[2]);
  assert.equal(orientRoute(route, at(10))[0], L_ROUTE[0]);
  assert.equal(orientRoute({ ...route, directed: true }, at(1000, 900))[0], L_ROUTE[0]);
  assert.equal(orientRoute(route, null), L_ROUTE);
});

test('track recorder keeps real movement only', () => {
  const t = createTrackRecorder();
  assert.equal(t.add({ ...at(0), accuracy: 5 }), true);
  assert.equal(t.add({ ...at(2), accuracy: 5 }), false, 'jitter');
  assert.equal(t.add({ ...at(20), accuracy: 120 }), false, 'poor fix');
  assert.equal(t.add({ ...at(20), accuracy: 5 }), true);
  assert.equal(t.coords.length, 2);
  near(t.length, 20, 0.2);
  const resumed = createTrackRecorder(t.coords);
  near(resumed.length, 20, 0.2);
});

test('heading: the user can pin the source to the compass or to the GPS', () => {
  const h = createHeadingTracker();
  h.setMode('compass');
  // A compass far off while walking: kept anyway, as asked (still flagged).
  let now = walk(h, { seconds: 12, compass: 90 });
  assert.equal(now.source, 'compass');
  assert.equal(now.compass, 'suspect');
  assert.equal(now.mode, 'compass');
  h.setMode('gps');
  now = h.current(11002);
  assert.equal(now.source, 'gps');
  near(now.heading, 0, 1);
  // GPS only, standing with a good compass: no heading rather than the compass.
  const g = createHeadingTracker();
  g.setMode('gps');
  g.compass(0, 0);
  assert.equal(g.current(10).source, 'none');
  g.setMode('nonsense');
  assert.equal(g.current(10).mode, 'auto');
});

test('routes that continue one another are chained, nearest first, each once', () => {
  const r = (id, pts, directed) => ({ id, coords: pts.map((p) => [p.lat, p.lon]), directed });
  const first = r('a', [at(0), at(500)]);
  const next = r('b', [at(520), at(900)], true); // starts 20 m on
  const back = r('c', [at(1500), at(905)]); // two-way, its end meets b's end
  const far = r('d', [at(2000), at(2500)]);
  const wrongWay = r('e', [at(3000), at(500, 10)], true); // directed, ends where a ends
  const chain = chainRoutes(first, [first, next, back, far, wrongWay], at(-5));
  assert.deepEqual(
    chain.map((c) => c.route.id),
    ['a', 'b', 'c'],
  );
  assert.equal(chain[2].coords[0][0], back.coords[1][0], 'c walked from its far end');
  // Starting from the far end of a two-way route walks it backwards.
  assert.equal(chainRoutes(first, [first], at(510))[0].coords[0], first.coords[1]);
});

test('when two routes continue one, the list order picks the next', () => {
  const r = (id, pts) => ({ id, coords: pts.map((p) => [p.lat, p.lon]), directed: true });
  const first = r('a', [at(0), at(500)]);
  const near = r('near', [at(505), at(900)]); // 5 m on
  const far = r('far', [at(540), at(500, 400)]); // 40 m on
  // Down the list, the next one wins even if it starts further away.
  assert.deepEqual(
    chainRoutes(first, [first, far, near], null).map((c) => c.route.id),
    ['a', 'far'],
  );
  assert.deepEqual(
    chainRoutes(first, [first, near, far], null).map((c) => c.route.id),
    ['a', 'near'],
  );
  // Nothing continues it further down the list: the nearest above it.
  assert.deepEqual(
    chainRoutes(first, [far, near, first], null).map((c) => c.route.id),
    ['a', 'near'],
  );
});
