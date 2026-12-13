import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildKml, buildPrescription, exportName, shortHash } from '../../js/lib/export.js';

const POINTS = [
  { name: 'עין רשאש', lat: 32.0409755, lon: 35.3724699 },
  { name: 'A & B <C>', lat: 31.9165215, lon: 35.1404938 },
];

test('shortHash is deterministic and 4 chars or less', () => {
  assert.equal(shortHash('abc'), shortHash('abc'));
  assert.notEqual(shortHash('abc'), shortHash('abd'));
  assert.ok(shortHash('anything').length <= 4);
});

test('exportName uses local date/time and a content hash', () => {
  const name = exportName(POINTS, new Date(2026, 0, 5, 9, 7));
  assert.match(name, /^Map_20260105_0907_[0-9A-Z]{1,4}$/);
  assert.equal(name, exportName(POINTS, new Date(2026, 0, 5, 9, 7)));
});

test('buildKml produces one placemark per point with lon,lat order', () => {
  const kml = buildKml(POINTS, 'Map_test');
  assert.ok(kml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.equal(kml.match(/<Placemark>/g).length, 2);
  assert.ok(kml.includes('<coordinates>35.3724699,32.0409755,0</coordinates>'));
  assert.ok(kml.includes('<name>Map_test</name>'));
});

test('buildKml escapes names (regression: "&" produced invalid XML in v1.1.2)', () => {
  const kml = buildKml(POINTS, 'Map_test');
  assert.ok(kml.includes('<name>A &amp; B &lt;C&gt;</name>'));
  assert.ok(!kml.includes('A & B'));
});

test('buildPrescription has the structure the Evo controller expects', () => {
  let seed = 0;
  const random = () => (seed = (seed + 0.1) % 1);
  const pr = buildPrescription(POINTS, 'Map_test', random);

  assert.deepEqual(Object.keys(pr), ['prescription', 'sketches']);
  assert.equal(pr.prescription.name, 'Map_test');
  assert.equal(pr.prescription.isHidden, false);
  assert.equal(pr.sketches.length, 2);

  const [first] = pr.sketches;
  assert.equal(first.prescriptionId, pr.prescription.id);
  assert.equal(first.type, 'marker');
  assert.deepEqual(first.latLngs, [{ lat: 32.0409755, lng: 35.3724699 }]);
  assert.equal(first.options.text, 'עין רשאש');
  for (const id of [pr.prescription.id, first.uid]) {
    assert.ok(Number.isInteger(id) && id >= 10000000 && id < 100000000);
  }
});
