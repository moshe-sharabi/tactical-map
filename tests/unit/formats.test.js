import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FORMATS,
  allRepresentations,
  convertMessage,
  formatUtmShort,
  getFormat,
  segmentsToText,
} from '../../js/core/formats.js';
import { parseText } from '../../js/core/parse.js';

const P = { lat: 32.0409754, lon: 35.3724705 }; // Ein Rashash, UTM 724021/3547439 (PROJ)

test('every format renders the reference point', () => {
  const out = Object.fromEntries(FORMATS.map((f) => [f.id, f.format(P)]));
  assert.deepEqual(out, {
    utm: '724021/547439',
    itm: '235327/660874', // PROJ: 235327.11, 660874.47
    wgs84: '32.040975, 35.372470',
    dms: `32°02'27.5"N 35°22'20.9"E`,
    mgrs: '36S YA 24020 47439',
    google: 'https://www.google.com/maps?q=32.040975,35.372470',
    waze: 'https://waze.com/ul?ll=32.040975,35.372470&navigate=yes',
  });
});

test('every output format parses back to the same point (round trip)', () => {
  for (const f of FORMATS) {
    const [d] = parseText(f.format(P)).detections;
    assert.ok(d, `${f.id} was not detected`);
    const back = d.interpretations[0];
    const err = Math.hypot((back.lat - P.lat) * 111000, (back.lon - P.lon) * 94000);
    assert.ok(err < 2, `${f.id} round trip error ${err.toFixed(2)} m`);
  }
});

test('UTM short form keeps leading zeros', () => {
  assert.equal(formatUtmShort({ lat: 29.55, lon: 34.95 }).split('/')[1].length, 6);
});

test('unknown format id falls back to UTM', () => {
  assert.equal(getFormat('nope').id, 'utm');
});

test('allRepresentations lists every grid', () => {
  assert.deepEqual(
    allRepresentations(P).map((r) => r.label),
    ['UTM', 'UTM 36N', 'ITM', 'WGS84', 'DMS', 'MGRS'],
  );
  assert.equal(allRepresentations(P)[1].value, '36S 724021 3547439');
});

test('convertMessage replaces coordinates and keeps the text', () => {
  const text = 'נקודה א: https://www.google.com/maps?q=32.040975,35.372470\nנקודה ב: 716912/549590';
  const points = parseText(text).detections.map((d) => ({ start: d.start, end: d.end, ...d.interpretations[0] }));
  const segments = convertMessage(text, points, 'utm');
  assert.equal(segmentsToText(segments, 'replace'), 'נקודה א: 724021/547439\nנקודה ב: 716912/549590');
  assert.equal(
    segmentsToText(segments, 'append'),
    'נקודה א: https://www.google.com/maps?q=32.040975,35.372470\n724021/547439\nנקודה ב: 716912/549590\n716912/549590',
  );
});

test('convertMessage converts all stops of a directions link together', () => {
  const text = 'https://www.google.com/maps/dir/31.7683,35.2137/32.0853,34.7818/';
  const points = parseText(text).detections.map((d) => ({ start: d.start, end: d.end, ...d.interpretations[0] }));
  const segments = convertMessage(text, points, 'wgs84');
  assert.equal(segmentsToText(segments), '31.768300, 35.213700\n32.085300, 34.781800');
});
