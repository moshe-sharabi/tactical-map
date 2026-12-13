import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import mgrsReference from 'mgrs';
import { fromUtm, toUtm, zoneFor, bandFor } from '../../js/geo/utm.js';
import { fromItm, toItm } from '../../js/geo/itm.js';
import { fromMgrs, toMgrs } from '../../js/geo/mgrs.js';
import { inverse, toMils, formatDistance } from '../../js/geo/measure.js';
import { decodeGeohash, dmsToDecimal, toDms } from '../../js/geo/angles.js';

const REF = JSON.parse(await readFile(new URL('../fixtures/proj-reference.json', import.meta.url), 'utf8'));
const MM = 0.001;

/** Ground distance in meters between two nearby lat/lon points. */
function groundError(a, b) {
  const k = Math.PI / 180;
  return 6371000 * Math.hypot((a.lat - b.lat) * k, (a.lon - b.lon) * k * Math.cos(a.lat * k));
}

describe('UTM (vs PROJ)', () => {
  for (const p of REF.points) {
    test(`${p.name}: forward and inverse within 1 mm`, () => {
      const u = toUtm(p.lat, p.lon, 36);
      assert.ok(Math.hypot(u.easting - p.utm36[0], u.northing - p.utm36[1]) < MM);
      assert.ok(groundError(fromUtm(p.utm36[0], p.utm36[1], 36), p) < MM);
    });
  }

  test('zone and band', () => {
    assert.equal(zoneFor(35.2), 36);
    assert.equal(zoneFor(34.9), 36);
    assert.equal(bandFor(31.7), 'R');
    assert.equal(bandFor(32.5), 'S');
  });
});

describe('ITM (vs PROJ, EPSG:2039 default operation)', () => {
  for (const p of REF.points) {
    test(`${p.name}: forward and inverse within 1 mm`, () => {
      const i = toItm(p.lat, p.lon);
      assert.ok(Math.hypot(i.easting - p.itm[0], i.northing - p.itm[1]) < MM);
      assert.ok(groundError(fromItm(p.itm[0], p.itm[1]), p) < MM);
    });
  }
});

describe('MGRS (vs the mgrs package)', () => {
  const WORLD = [
    [31.7683, 35.2137],
    [29.5577, 34.9519],
    [33.2775, 35.5794],
    [40.7, -74],
    [-33.9, 151.2],
    [51.5, -0.12],
    [64.1, -21.9],
    [-54.8, -68.3],
  ];
  for (const [lat, lon] of WORLD) {
    test(`${lat}, ${lon}`, () => {
      const expected = mgrsReference.forward([lon, lat], 5);
      assert.equal(toMgrs(lat, lon).replace(/ /g, ''), expected);
      const [refLon, refLat] = mgrsReference.toPoint(expected);
      assert.ok(groundError(fromMgrs(expected), { lat: refLat, lon: refLon }) < 1.5);
    });
  }

  test('accepts spaced, glued and reduced-precision forms', () => {
    assert.ok(fromMgrs('36R YA 24021 47439'));
    assert.ok(fromMgrs('36RYA2402147439'));
    assert.equal(fromMgrs('36RYA2447').precision, 1000);
    assert.equal(fromMgrs('36R YA 240 474').precision, 100);
  });

  test('rejects malformed input', () => {
    assert.equal(fromMgrs('36R YA 2402 474'), null);
    assert.equal(fromMgrs('99R YA 24021 47439'), null);
    assert.equal(fromMgrs('36R IA 24021 47439'), null);
  });
});

describe('distance and bearing (vs PROJ Geod)', () => {
  for (const pair of REF.pairs) {
    const a = REF.points[pair.from];
    const b = REF.points[pair.to];
    test(`${a.name} -> ${b.name}`, () => {
      const r = inverse(a, b);
      assert.ok(Math.abs(r.distance - pair.distance) < MM);
      assert.ok(Math.abs(r.bearing - pair.bearing) < 1e-6);
    });
  }

  test('same point is zero', () => {
    assert.deepEqual(inverse({ lat: 32, lon: 35 }, { lat: 32, lon: 35 }), { distance: 0, bearing: 0 });
  });

  test('mils: 90° = 1600', () => {
    assert.equal(toMils(90), 1600);
    assert.equal(toMils(360), 6400);
  });

  test('formatDistance', () => {
    assert.equal(formatDistance(850.4), '850 מ׳');
    assert.equal(formatDistance(1234), '1.23 ק״מ');
    assert.equal(formatDistance(56789), '56.8 ק״מ');
  });
});

describe('DMS and geohash', () => {
  test('toDms produces the form Google Maps accepts', () => {
    assert.equal(toDms(32.0409754, 35.3724705), `32°02'27.5"N 35°22'20.9"E`);
    assert.equal(toDms(-33.9, -151.25), `33°54'00.0"S 151°15'00.0"W`);
  });

  test('toDms rounds 59.95" up into the next minute', () => {
    assert.equal(toDms(31.99999, 35), `32°00'00.0"N 35°00'00.0"E`);
  });

  test('dmsToDecimal', () => {
    assert.ok(Math.abs(dmsToDecimal(32, 2, 27.5, 'N') - 32.0409722) < 1e-6);
    assert.equal(dmsToDecimal(33, 30, 0, 'S'), -33.5);
  });

  test('decodeGeohash (reference: pygeohash)', () => {
    const p = decodeGeohash('sv9h9r1');
    assert.ok(Math.abs(p.lat - 31.767654418945312) < 1e-6 && Math.abs(p.lon - 35.21324157714844) < 1e-6);
    assert.equal(decodeGeohash('sv9a!'), null);
  });
});
