import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPointInPolygon, findContainingPolygons } from '../../js/core/geometry.js';
import { parseText } from '../../js/core/parse.js';
import BERESHIT_POLYGONS from '../../data/bereshit-polygons.js';

const SQUARE = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

test('isPointInPolygon: inside / outside a square', () => {
  assert.equal(isPointInPolygon([5, 5], SQUARE), true);
  assert.equal(isPointInPolygon([15, 5], SQUARE), false);
  assert.equal(isPointInPolygon([-1, -1], SQUARE), false);
});

test('isPointInPolygon: concave polygon', () => {
  const lShape = [
    [0, 0],
    [10, 0],
    [10, 4],
    [4, 4],
    [4, 10],
    [0, 10],
  ];
  assert.equal(isPointInPolygon([2, 8], lShape), true);
  assert.equal(isPointInPolygon([8, 8], lShape), false);
});

test('Bereshit polygon data is well-formed', () => {
  assert.equal(BERESHIT_POLYGONS.length, 122);
  for (const poly of BERESHIT_POLYGONS) {
    assert.equal(typeof poly.name, 'string');
    assert.ok(poly.coordinates.length >= 3, `polygon ${poly.name} has too few vertices`);
    for (const [lon, lat] of poly.coordinates) {
      assert.ok(lon > 33 && lon < 37 && lat > 29 && lat < 34, `polygon ${poly.name} has a vertex outside Israel`);
    }
  }
});

test('findContainingPolygons: demo points -> same polygons as v1.1.2', () => {
  const points = parseText('724021/547439\n716912/549590\n702385/3533182').detections.map((d) => d.interpretations[0]);
  assert.deepEqual(findContainingPolygons(points, BERESHIT_POLYGONS), ['214', '222']);
});

test('findContainingPolygons: point outside every polygon', () => {
  const points = parseText('650000/3600000').detections.map((d) => d.interpretations[0]);
  assert.deepEqual(findContainingPolygons(points, BERESHIT_POLYGONS), []);
});
