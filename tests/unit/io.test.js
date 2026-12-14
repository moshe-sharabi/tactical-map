import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXPORTERS, exportName, importFile, shortHash, toKml, toPrescription } from '../../js/core/io.js';
import { decodeShareHash, encodeShareHash } from '../../js/core/share.js';

const POINTS = [
  { name: 'עין רשאש', lat: 32.0409755, lon: 35.3724699 },
  { name: 'A & B <C>, "D"', lat: 31.9165215, lon: 35.1404938 },
];

test('every exporter round-trips through importFile', () => {
  for (const [id, exporter] of Object.entries(EXPORTERS)) {
    const text = exporter.build(POINTS, 'Map_test');
    const back = importFile(`x.${exporter.extension}`, text);
    assert.deepEqual(
      back.map((p) => [p.name, p.lat.toFixed(7), p.lon.toFixed(7)]),
      POINTS.map((p) => [p.name, p.lat.toFixed(7), p.lon.toFixed(7)]),
      id,
    );
  }
});

test('KML escapes names and uses lon,lat order', () => {
  const kml = toKml(POINTS, 'Map_test');
  assert.ok(kml.includes('<name>A &amp; B &lt;C&gt;, &quot;D&quot;</name>'));
  assert.ok(kml.includes('<coordinates>35.3724699,32.0409755,0</coordinates>'));
});

test('.pr keeps the structure the Evo controller expects (unchanged since v1.1.2)', () => {
  let seed = 0;
  const pr = JSON.parse(toPrescription(POINTS, 'Map_test', () => (seed = (seed + 0.1) % 1)));
  assert.deepEqual(Object.keys(pr), ['prescription', 'sketches']);
  assert.deepEqual(Object.keys(pr.prescription), ['id', 'name', 'isHidden']);
  const [first] = pr.sketches;
  assert.deepEqual(Object.keys(first), [
    'uid',
    'prescriptionId',
    'latLngs',
    'options',
    'type',
    'classification',
    'subType',
  ]);
  assert.equal(first.prescriptionId, pr.prescription.id);
  assert.deepEqual(first.latLngs, [{ lat: 32.0409755, lng: 35.3724699 }]);
  assert.deepEqual(first.options, {
    color: '#B80000',
    fillColor: '#B80000',
    fillOpacity: 0.3,
    draggable: true,
    text: 'עין רשאש',
  });
});

test('exportName and shortHash', () => {
  assert.match(exportName(POINTS, new Date(2026, 0, 5, 9, 7)), /^Map_20260105_0907_[0-9A-Z]{1,4}$/);
  assert.equal(shortHash('abc'), shortHash('abc'));
});

test('CSV has a BOM for Excel and grid columns', () => {
  const csv = EXPORTERS.csv.build(POINTS);
  assert.ok(csv.startsWith('﻿name,lat,lon,utm36,itm\r\n'));
  assert.ok(csv.includes('724021/547439'));
});

test('importFile reads third-party KML with namespaces and CDATA', () => {
  const kml = `<kml:kml xmlns:kml="http://www.opengis.net/kml/2.2"><kml:Document>
    <kml:Placemark><kml:name><![CDATA[מצפה]]></kml:name><kml:Point><kml:coordinates> 35.2137,31.7683,0 </kml:coordinates></kml:Point></kml:Placemark>
    <kml:Placemark><kml:name>line</kml:name><kml:LineString><kml:coordinates>35,31 35.1,31.1</kml:coordinates></kml:LineString></kml:Placemark>
  </kml:Document></kml:kml>`;
  assert.deepEqual(importFile('a.kml', kml), [{ name: 'מצפה', lat: 31.7683, lon: 35.2137 }]);
});

test('importFile names unnamed points and rejects junk', () => {
  const gpx = '<gpx><wpt lat="31.7683" lon="35.2137"></wpt></gpx>';
  assert.equal(importFile('a.gpx', gpx)[0].name, 'נקודה 1');
  assert.throws(() => importFile('a.txt', 'not json'));
});

test('share hash round trip, including separators in names', () => {
  const hash = encodeShareHash([{ name: 'א~ב, ג', lat: 31.7683, lon: 35.2137 }]);
  assert.deepEqual(decodeShareHash(hash), { points: [{ name: 'א~ב, ג', lat: 31.7683, lon: 35.2137 }], routes: [] });
  assert.equal(decodeShareHash('#something-else'), null);
  assert.equal(decodeShareHash('#p=999,999,x'), null);
});

test('a shared KML or GeoJSON file brings back the routes as drawn: name, colour, direction', async () => {
  const { importRoutes, toKml, toGeoJson, importFile } = await import('../../js/core/io.js');
  const routes = [
    {
      name: 'ציר צפוני',
      color: '#16a34a',
      directed: true,
      coords: [
        [31.77, 35.22],
        [31.78, 35.23],
      ],
    },
    {
      name: 'ציר דרומי',
      color: '#2563eb',
      coords: [
        [31.7, 35.2],
        [31.71, 35.21],
      ],
    },
  ];
  const points = [{ name: 'כינוס', lat: 31.7683, lon: 35.2137 }];
  for (const [name, text] of [
    ['x.kml', toKml(points, 'מרשם', routes)],
    ['x.geojson', toGeoJson(points, routes)],
  ]) {
    const back = importRoutes(name, text);
    assert.deepEqual(
      back.map((r) => [r.name, r.color, !!r.directed, r.coords.length]),
      [
        ['ציר צפוני', '#16a34a', true, 2],
        ['ציר דרומי', '#2563eb', false, 2],
      ],
      name,
    );
    assert.equal(importFile(name, text)[0].name, 'כינוס', name);
  }
});
