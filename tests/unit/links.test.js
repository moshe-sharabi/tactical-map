import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMapLink } from '../../js/core/links.js';

const JERUSALEM = { lat: 31.7683, lon: 35.2137 };
const near = (p, q = JERUSALEM, eps = 1e-4) => Math.abs(p.lat - q.lat) < eps && Math.abs(p.lon - q.lon) < eps;

const CASES = [
  ['Google ?q=', 'https://www.google.com/maps?q=31.7683,35.2137', 'Google Maps'],
  ['Google maps. host', 'https://maps.google.com/?q=31.7683,35.2137', 'Google Maps'],
  ['Google ?ll=', 'https://maps.google.co.il/maps?ll=31.7683,35.2137&z=15', 'Google Maps'],
  ['Google @ viewport', 'https://www.google.com/maps/@31.7683,35.2137,15z', 'Google Maps'],
  ['Google search path', 'https://www.google.com/maps/search/31.7683,+35.2137', 'Google Maps'],
  ['Google api=1 query', 'https://www.google.com/maps/search/?api=1&query=31.7683%2C35.2137', 'Google Maps'],
  ['Google destination', 'https://www.google.com/maps/dir/?api=1&destination=31.7683,35.2137', 'Google Maps'],
  ['Waze ll', 'https://waze.com/ul?ll=31.7683%2C35.2137&navigate=yes', 'Waze'],
  ['Waze live-map to', 'https://www.waze.com/live-map/directions?to=ll.31.7683%2C35.2137', 'Waze'],
  ['Apple ll', 'https://maps.apple.com/?ll=31.7683,35.2137&q=Pin', 'Apple Maps'],
  ['OSM fragment', 'https://www.openstreetmap.org/#map=16/31.7683/35.2137', 'OpenStreetMap'],
  ['OSM marker', 'https://www.openstreetmap.org/?mlat=31.7683&mlon=35.2137', 'OpenStreetMap'],
  ['Bing cp', 'https://www.bing.com/maps?cp=31.7683~35.2137&lvl=15', 'Bing Maps'],
  ['Govmap (ITM)', 'https://www.govmap.gov.il/?c=220333.47,630626.13&z=8', 'Govmap'],
  ['geo: URI', 'geo:31.7683,35.2137?z=15', 'geo'],
];

for (const [label, link, provider] of CASES) {
  test(label, () => {
    const r = parseMapLink(link);
    assert.equal(r.provider, provider);
    assert.equal(r.points.length, 1);
    assert.ok(near(r.points[0], JERUSALEM, label.startsWith('Govmap') ? 1e-5 : 1e-4), JSON.stringify(r.points[0]));
  });
}

test('Waze geohash link (reference: pygeohash)', () => {
  const [p] = parseMapLink('https://waze.com/ul/hsv9h9r1').points;
  assert.ok(near(p, { lat: 31.767654418945312, lon: 35.21324157714844 }, 1e-9));
});

test('short links are unresolved', () => {
  for (const link of ['https://maps.app.goo.gl/AbC123', 'https://goo.gl/maps/AbC123', 'https://maps.apple/p/AbC123']) {
    assert.equal(parseMapLink(link).unresolved, true, link);
  }
});

test('non-map links are ignored', () => {
  assert.equal(parseMapLink('https://goo.gl/AbC123'), null);
  assert.equal(parseMapLink('https://www.ynet.co.il/news/1'), null);
  assert.equal(parseMapLink('not a url'), null);
});

test('invalid coordinates are dropped', () => {
  assert.deepEqual(parseMapLink('https://www.google.com/maps?q=131.7683,35.2137').points, []);
});
