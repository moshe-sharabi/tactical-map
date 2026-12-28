import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PIXELS,
  MAX_SIDE,
  MAX_LARGE_PIXELS,
  boundsFrom,
  defaultQuality,
  frameBounds,
  fromImage,
  gridLines,
  metersPerPixel,
  niceLength,
  planSnapshot,
  project,
  qualityOptions,
  toImage,
  unproject,
} from '../../js/core/snapshot.js';
import { toItm } from '../../js/geo/itm.js';
import { toUtm } from '../../js/geo/utm.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);
const AREA = { south: 31.76, north: 31.78, west: 35.2, east: 35.23 };

test('Web Mercator projection', () => {
  const c = project(0, 0, 0);
  near(c.x, 128, 1e-9);
  near(c.y, 128, 1e-9);
  for (const [lat, lon] of [
    [31.7683, 35.2137],
    [29.5, 34.9],
    [33.3, 35.6],
  ]) {
    const p = project(lat, lon, 17);
    const back = unproject(p.x, p.y, 17);
    near(back.lat, lat, 1e-9);
    near(back.lon, lon, 1e-9);
  }
  near(metersPerPixel(0, 0), 156543.034, 0.001);
});

test('bounds from corners in any order', () => {
  assert.deepEqual(boundsFrom({ lat: 31.78, lon: 35.23 }, { lat: 31.76, lon: 35.2 }), AREA);
});

test('a plan covers the area with whole tiles', () => {
  const plan = planSnapshot(AREA, 16);
  const nw = toImage(plan, AREA.north, AREA.west);
  const se = toImage(plan, AREA.south, AREA.east);
  near(nw.x, 0, 1);
  near(nw.y, 0, 1);
  near(se.x, plan.width, 1);
  near(se.y, plan.height, 1);
  // Every pixel of the image is under some tile.
  const covered = (x, y) => plan.tiles.some((t) => x >= t.dx && x < t.dx + 256 && y >= t.dy && y < t.dy + 256);
  for (const [x, y] of [
    [0, 0],
    [plan.width - 1, 0],
    [0, plan.height - 1],
    [plan.width - 1, plan.height - 1],
  ])
    assert.ok(covered(x, y), `${x},${y}`);
  const xs = new Set(plan.tiles.map((t) => t.x));
  const ys = new Set(plan.tiles.map((t) => t.y));
  assert.equal(plan.tiles.length, xs.size * ys.size);
});

test('quality options respect canvas limits and the source depth', () => {
  const source = { maxNativeZoom: 19 };
  const options = qualityOptions(AREA, source, 15, 200);
  const usual = options.filter((o) => !o.large);
  assert.ok(usual.length >= 1 && usual.length <= 4);
  assert.equal(usual.at(-1).name, 'מקסימלית');
  for (const o of usual) {
    assert.ok(o.zoom <= 19);
    assert.ok(o.width <= MAX_SIDE && o.height + 200 <= MAX_SIDE && o.width * (o.height + 200) <= MAX_PIXELS);
  }
  for (let i = 1; i < usual.length; i++) assert.ok(usual[i].zoom === usual[i - 1].zoom + 1);
  assert.equal(defaultQuality(options, 15).zoom, 16);
});

test('a source with shallow tiles is not offered deeper zooms', () => {
  const options = qualityOptions(AREA, { maxNativeZoom: 15 }, 15);
  assert.ok(options.every((o) => o.zoom <= 15));
});

test('a very large area still gets an option, at a lower zoom', () => {
  const big = { south: 29.5, north: 33.3, west: 34.2, east: 35.9 };
  const options = qualityOptions(big, { maxNativeZoom: 19 }, 14);
  assert.ok(options.some((o) => !o.large));
  for (const o of options.filter((x) => !x.large)) assert.ok(o.width * o.height <= MAX_PIXELS);
});

test('scale bar lengths are round', () => {
  assert.equal(niceLength(180), 100);
  assert.equal(niceLength(260), 200);
  assert.equal(niceLength(730), 500);
  assert.equal(niceLength(1000), 1000);
});

for (const [system, forward] of [
  ['utm', (lat, lon) => toUtm(lat, lon, 36)],
  ['itm', (lat, lon) => toItm(lat, lon)],
]) {
  test(`${system.toUpperCase()} grid lines follow constant coordinates`, () => {
    const plan = planSnapshot(AREA, 16);
    const { step, lines } = gridLines(plan, AREA, system);
    assert.equal(step, 500);
    assert.ok(lines.some((l) => l.axis === 'e') && lines.some((l) => l.axis === 'n'));
    for (const line of lines) {
      assert.equal(line.value % step, 0);
      for (const p of line.points) {
        const ll = unproject(p.x + plan.left, p.y + plan.top, plan.zoom);
        const c = forward(ll.lat, ll.lon);
        near(line.axis === 'e' ? c.easting : c.northing, line.value, 0.5, `${system} ${line.axis}`);
      }
    }
  });
}

test('grid labels: short field form for UTM northings, km for coarse grids', () => {
  const plan = planSnapshot(AREA, 16);
  const n = gridLines(plan, AREA, 'utm').lines.find((l) => l.axis === 'n');
  assert.equal(n.label, String(n.value - 3_000_000).padStart(6, '0'));
  const wide = { south: 31.5, north: 31.9, west: 35.0, east: 35.4 };
  const coarse = gridLines(planSnapshot(wide, 12), wide, 'utm');
  assert.ok(coarse.step >= 1000);
  const e = coarse.lines.find((l) => l.axis === 'e');
  assert.equal(e.label, String(e.value / 1000));
});

test('quality options never go shallower than the tiles of the map', () => {
  const bounds = { north: 31.8, south: 31.75, west: 35.18, east: 35.24 };
  const zooms = qualityOptions(bounds, { maxNativeZoom: 18, minNativeZoom: 14 }, 11).map((o) => o.zoom);
  assert.ok(zooms.length && zooms.every((z) => z >= 14 && z <= 18), String(zooms));
});

test('full quality: the deepest zoom of the map, past the canvas limits, never the default', () => {
  const options = qualityOptions(AREA, { maxNativeZoom: 19 }, 15, 200);
  const full = options.at(-1);
  assert.equal(full.name, 'מלאה');
  assert.equal(full.zoom, 19);
  assert.ok(full.large && !full.tooBig);
  assert.ok(full.width * full.height > MAX_PIXELS);
  assert.ok(!defaultQuality(options, 20).large);
});

test('full quality that fits a canvas is an ordinary choice', () => {
  const full = qualityOptions(AREA, { maxNativeZoom: 16 }, 15, 200).at(-1);
  assert.equal(full.name, 'מלאה');
  assert.ok(!full.large);
});

test('full quality too big to write: offered as such, after the deepest that can be written', () => {
  const area = { south: 31.6, north: 31.8, west: 35.0, east: 35.25 };
  const options = qualityOptions(area, { maxNativeZoom: 20 }, 13, 200);
  const [large, full] = options.slice(-2);
  assert.ok(full.tooBig && full.zoom === 20);
  assert.ok(large.large && !large.tooBig && large.zoom < 20);
  assert.ok(large.width * large.height <= MAX_LARGE_PIXELS);
});

const FRAME = { lat: 31.77, lon: 35.21, bearing: 60, width: 0.02, height: 0.03 };

test('a turned plan: its bearing is at the top, and its size is that of the frame', () => {
  const plan = planSnapshot(FRAME, 16);
  assert.equal(plan.width, Math.round(0.02 * 65536));
  assert.equal(plan.height, Math.round(0.03 * 65536));
  const c = toImage(plan, FRAME.lat, FRAME.lon);
  near(c.x, plan.width / 2, 1e-6);
  near(c.y, plan.height / 2, 1e-6);
  // Going 60 degrees from north goes straight up the image.
  const step = 0.001;
  const up = toImage(
    plan,
    FRAME.lat + step * Math.cos(Math.PI / 3) * Math.cos((FRAME.lat * Math.PI) / 180),
    FRAME.lon + step * Math.sin(Math.PI / 3),
  );
  near(up.x, plan.width / 2, 0.1);
  assert.ok(up.y < plan.height / 2 - 40);
  const back = fromImage(plan, up.x, up.y);
  near(back.lon, FRAME.lon + step * Math.sin(Math.PI / 3), 1e-9);
});

test('a turned plan has the tiles under every part of it, and none it can do without', () => {
  const plan = planSnapshot(FRAME, 17);
  const has = new Set(plan.tiles.map((t) => `${t.x}/${t.y}`));
  const used = new Set();
  for (let i = 0; i <= 60; i++)
    for (let j = 0; j <= 60; j++) {
      const ll = fromImage(plan, (plan.width * i) / 60, (plan.height * j) / 60);
      const p = project(ll.lat, ll.lon, 17);
      const key = `${Math.floor(p.x / 256)}/${Math.floor(p.y / 256)}`;
      assert.ok(has.has(key), key);
      used.add(key);
    }
  assert.ok(plan.tiles.length <= used.size + 14, `${plan.tiles.length} for ${used.size}`);
  const b = frameBounds(FRAME);
  const corner = fromImage(plan, 0, 0);
  assert.ok(corner.lat >= b.south && corner.lat <= b.north && corner.lon >= b.west && corner.lon <= b.east);
});
