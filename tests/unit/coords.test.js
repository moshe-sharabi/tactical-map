import { test } from 'node:test';
import assert from 'node:assert/strict';
import { utmToLatLon } from '../../js/lib/coords.js';

// Reference values computed with PROJ (pyproj, EPSG:32636 -> EPSG:4326).
const REFERENCE = [
  { label: 'Ein Rashash', easting: 724021, northing: 3547439, lat: 32.0409754, lon: 35.37247054 },
  { label: 'Ein Siylon', easting: 716912, northing: 3549590, lat: 32.06175172, lon: 35.29772086 },
  { label: 'Ein Bubin', easting: 702385, northing: 3533182, lat: 31.91652142, lon: 35.14049416 },
  { label: 'North (Galilee)', easting: 684000, northing: 3740000, lat: 33.78416605, lon: 34.98730115 },
  { label: 'South (Eilat)', easting: 690000, northing: 3270000, lat: 29.54524321, lon: 34.96090222 },
  { label: 'West (coast)', easting: 620000, northing: 3630000, lat: 32.80142127, lon: 34.2816708 },
];

/** Approximate ground distance in meters between two nearby points. */
function metersBetween(a, b) {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad * Math.cos(a.lat * toRad);
  return R * Math.hypot(dLat, dLon);
}

for (const ref of REFERENCE) {
  test(`utmToLatLon matches PROJ within 20 cm: ${ref.label}`, () => {
    const result = utmToLatLon(ref.easting, ref.northing, 36);
    const error = metersBetween(result, ref);
    assert.ok(error < 0.2, `error ${error.toFixed(3)} m`);
  });
}

test('utmToLatLon defaults to zone 36', () => {
  assert.deepEqual(utmToLatLon(700000, 3550000), utmToLatLon(700000, 3550000, 36));
});
