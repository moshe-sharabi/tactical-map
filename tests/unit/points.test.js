import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseText } from '../../js/core/parse.js';
import { buildPoints, emptyEdits, moveKey, pruneEdits } from '../../js/core/points.js';

const TEXT = 'כינוס 31.7683, 35.2137\nתצפית 31.8123, 35.2234\nמעיין 31.9345, 35.3456';
const extra = (key, name) => ({ key, name, lat: 31.5, lon: 35, origin: 'map' });

test('points come in text order, then added points', () => {
  const edits = { ...emptyEdits(), extra: [extra('map:1', 'ד')] };
  const pts = buildPoints(parseText(TEXT).detections, edits);
  assert.deepEqual(
    pts.map((p) => p.name),
    ['כינוס', 'תצפית', 'מעיין', 'ד'],
  );
  assert.deepEqual(
    pts.map((p) => p.index),
    [1, 2, 3, 4],
  );
});

test('a user order wins, numbers follow it, and new points go last', () => {
  const { detections } = parseText(TEXT);
  const keys = buildPoints(detections, emptyEdits()).map((p) => p.key);
  const edits = { ...emptyEdits(), order: moveKey(keys, 2, 0), extra: [extra('map:1', 'ד')] };
  const pts = buildPoints(detections, edits);
  assert.deepEqual(
    pts.map((p) => p.name),
    ['מעיין', 'כינוס', 'תצפית', 'ד'],
  );
  assert.equal(pts[0].index, 1);
});

test('moveKey', () => {
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveKey(['a', 'b'], 1, 9), ['a', 'b']);
  assert.deepEqual(moveKey(['a', 'b'], 5, 0), ['a', 'b']);
});

test('pruneEdits drops order entries of points that are gone', () => {
  const { detections } = parseText(TEXT);
  const edits = { ...emptyEdits(), order: ['gone', detections[1].key] };
  assert.deepEqual(pruneEdits(edits, detections).order, [detections[1].key]);
  // Sessions saved before ordering existed have no order at all.
  const old = emptyEdits();
  delete old.order;
  assert.deepEqual(pruneEdits(old, detections).order, []);
  assert.equal(buildPoints(detections, old).length, 3);
});
