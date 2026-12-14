import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  capVertices,
  decodeCoords,
  encodeCoords,
  newRouteId,
  nextRouteName,
  routeLegs,
  routeLength,
  sanitizeRoutes,
  simplify,
} from '../../js/core/route.js';
import { decodeShareHash, encodeShareHash } from '../../js/core/share.js';
import { EXPORTERS, importFile, importRoutes } from '../../js/core/io.js';

const L_SHAPE = [
  [31.7, 35.2],
  [31.71, 35.2],
  [31.71, 35.21],
];

test('legs and length', () => {
  const legs = routeLegs(L_SHAPE);
  assert.equal(legs.length, 2);
  // 0.01° of latitude ≈ 1109 m due north; 0.01° of longitude at 31.7° ≈ 947 m due east.
  assert.ok(Math.abs(legs[0].distance - 1109) < 3, String(legs[0].distance));
  assert.ok(legs[0].bearing < 0.5 || legs[0].bearing > 359.5);
  assert.ok(Math.abs(legs[1].distance - 947) < 3, String(legs[1].distance));
  assert.ok(Math.abs(legs[1].bearing - 90) < 0.5);
  assert.ok(Math.abs(routeLength(L_SHAPE) - legs[0].distance - legs[1].distance) < 1e-9);
  assert.equal(routeLength([[31, 35]]), 0);
});

test('simplify keeps corners and drops samples along straight stretches', () => {
  const stroke = [];
  for (let i = 0; i <= 100; i++) stroke.push([31.7 + i * 0.0001, 35.2 + (i % 2) * 0.000001]); // north, 1 m jitter
  for (let i = 1; i <= 100; i++) stroke.push([31.71, 35.2 + i * 0.0001]); // then east
  const out = simplify(stroke, 5);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], stroke[0]);
  assert.deepEqual(out[1], stroke[100]);
  assert.deepEqual(out.at(-1), stroke.at(-1));
  assert.deepEqual(simplify(L_SHAPE.slice(0, 2), 5), L_SHAPE.slice(0, 2));
});

test('capVertices bounds a long route', () => {
  const wiggle = Array.from({ length: 2000 }, (_, i) => [31.7 + i * 0.00005, 35.2 + Math.sin(i / 3) * 0.0003]);
  const out = capVertices(wiggle, 300);
  assert.ok(out.length <= 300 && out.length > 10, String(out.length));
  assert.equal(capVertices(L_SHAPE, 300), L_SHAPE);
});

test('polyline encoding matches Google’s reference and round-trips', () => {
  // https://developers.google.com/maps/documentation/utilities/polylinealgorithm
  const ref = [
    [38.5, -120.2],
    [40.7, -120.95],
    [43.252, -126.453],
  ];
  assert.equal(encodeCoords(ref), '_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.deepEqual(decodeCoords('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), ref);
  assert.deepEqual(decodeCoords(encodeCoords(L_SHAPE)), L_SHAPE);
  assert.equal(decodeCoords('_p~iF'), null);
  assert.equal(decodeCoords('ab cd'), null);
});

test('names and ids', () => {
  assert.equal(nextRouteName([]), 'ציר 1');
  assert.equal(nextRouteName([{ name: 'ציר 2' }]), 'ציר 3');
  let n = 0;
  const seq = [0.1, 0.1, 0.2];
  const id = newRouteId([{ id: newRouteId([], () => 0.1) }], () => seq[n++]);
  assert.notEqual(
    id,
    newRouteId([], () => 0.1),
  );
});

test('sanitizeRoutes drops broken routes and fills missing names', () => {
  const out = sanitizeRoutes([
    { id: 'a', name: ' דרך ', coords: L_SHAPE },
    { name: '', coords: [[31, 35], 'x', [91, 35], [31.1, 35.1]] },
    { coords: [[31, 35]] },
    null,
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].name, 'דרך');
  assert.equal(out[1].name, 'ציר 2');
  assert.equal(out[1].coords.length, 2);
  assert.deepEqual(sanitizeRoutes('nope'), []);
});

test('share links carry routes, and old point links still open', () => {
  const routes = [{ id: 'x', name: 'ציר~צפון & דרום', coords: L_SHAPE }];
  const points = [{ name: 'נקודה', lat: 31.7683, lon: 35.2137 }];
  const hash = encodeShareHash(points, routes);
  assert.match(hash, /^#p=.+&r=/);
  const back = decodeShareHash(hash);
  assert.deepEqual(back.points, points);
  assert.equal(back.routes[0].name, 'ציר~צפון & דרום');
  assert.deepEqual(back.routes[0].coords, L_SHAPE);

  const onlyRoute = decodeShareHash(encodeShareHash([], routes));
  assert.deepEqual(onlyRoute.points, []);
  assert.equal(onlyRoute.routes.length, 1);
  assert.equal(encodeShareHash([], []), '');
  assert.equal(decodeShareHash('#r=x~%%%'), null);
  assert.deepEqual(decodeShareHash('#p=31.5,35,a').points, [{ name: 'a', lat: 31.5, lon: 35 }]);
});

test('KML, GPX and GeoJSON carry routes both ways; points stay points', () => {
  const routes = [{ id: 'x', name: 'ציר <א>', coords: L_SHAPE }];
  const points = [{ name: 'נ', lat: 31.5, lon: 35 }];
  for (const id of ['kml', 'gpx', 'geojson']) {
    const e = EXPORTERS[id];
    assert.ok(e.routes, id);
    const text = e.build(points, 'Map', routes);
    const file = `a.${e.extension}`;
    const back = importRoutes(file, text);
    assert.equal(back.length, 1, id);
    assert.equal(back[0].name, 'ציר <א>', id);
    assert.deepEqual(
      back[0].coords.map((c) => c.map((v) => +v.toFixed(6))),
      L_SHAPE,
      id,
    );
    assert.deepEqual(importFile(file, text), points, id);
  }
  assert.deepEqual(importRoutes('a.csv', 'name,lat,lon\nx,31,35'), []);
});

test('GPX routes (rte) are read as routes', () => {
  const gpx = `<gpx><rte><name>R</name><rtept lat="31.1" lon="35.1"><name>a</name></rtept><rtept lat="31.2" lon="35.2"></rtept></rte></gpx>`;
  const [r] = importRoutes('x.gpx', gpx);
  assert.equal(r.name, 'R');
  assert.deepEqual(r.coords, [
    [31.1, 35.1],
    [31.2, 35.2],
  ]);
});
