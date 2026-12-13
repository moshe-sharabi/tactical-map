import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseCoordinates, renderAnnotatedHtml, formatDeg, googleMapsUrl } from '../../js/lib/parser.js';

const DEMO = `1 - עין רשאש
724021/547439

2 - עין סיילון
716912/549590

3 - עין בובין
702385/3533182`;

const simplify = (points) =>
  points.map((p) => ({ name: p.name, lat: formatDeg(p.lat), lon: formatDeg(p.lon), original: p.original }));

describe('parseCoordinates', () => {
  // Expected values were captured from v1.1.2 (the single-file version) to guarantee identical results.
  test('demo message: same output as v1.1.2', () => {
    assert.deepEqual(simplify(parseCoordinates(DEMO)), [
      { name: '1 - עין רשאש', lat: '32.0409755', lon: '35.3724699', original: '724021/547439' },
      { name: '2 - עין סיילון', lat: '32.0617519', lon: '35.2977204', original: '716912/549590' },
      { name: '3 - עין בובין', lat: '31.9165215', lon: '35.1404938', original: '702385/3533182' },
    ]);
  });

  test('names from same line, previous line, and numbered fallback: same output as v1.1.2', () => {
    const text = 'נקודת כינוס: 650000/3600000\nציר - 700000/600000\n-\n680000/3550000';
    assert.deepEqual(simplify(parseCoordinates(text)), [
      { name: 'נקודת כינוס', lat: '32.5272125', lon: '34.5971712', original: '650000/3600000' },
      { name: 'ציר', lat: '32.5193278', lon: '35.1292841', original: '700000/600000' },
      { name: 'נקודה 3', lat: '32.0719340', lon: '34.9069979', original: '680000/3550000' },
    ]);
  });

  test('6-digit northing is the same as the 7-digit one with a leading 3', () => {
    const [short] = parseCoordinates('724021/547439');
    const [full] = parseCoordinates('724021/3547439');
    assert.equal(short.lat, full.lat);
    assert.equal(short.lon, full.lon);
  });

  test('long names are truncated to 30 characters', () => {
    const [point] = parseCoordinates('שם ארוך מאוד מאוד מאוד מאוד מאוד מאוד מאוד מאוד 690000/3560000');
    assert.equal(point.name, 'שם ארוך מאוד מאוד מאוד מאוד מא...');
  });

  test('does not match inside longer digit runs (regression: v1.1.2 matched "234567/654321")', () => {
    assert.deepEqual(parseCoordinates('1234567/654321'), []);
    assert.deepEqual(parseCoordinates('724021/5474391'), []);
    assert.deepEqual(parseCoordinates('7240211/547439'), []);
  });

  test('returns no points for text without coordinates', () => {
    assert.deepEqual(parseCoordinates('אין כאן נ.צ. 12/34 ו-123456'), []);
  });

  test('handles Windows line endings', () => {
    const points = parseCoordinates(DEMO.replace(/\n/g, '\r\n'));
    assert.deepEqual(
      points.map((p) => p.name),
      ['1 - עין רשאש', '2 - עין סיילון', '3 - עין בובין'],
    );
  });

  test('all demo points are inside Israel', () => {
    for (const p of parseCoordinates(DEMO)) {
      assert.ok(p.lat > 29 && p.lat < 33.5 && p.lon > 34 && p.lon < 36, `${p.name} out of range`);
    }
  });
});

describe('renderAnnotatedHtml', () => {
  test('adds a Google Maps link after every coordinate', () => {
    const points = parseCoordinates(DEMO);
    const html = renderAnnotatedHtml(DEMO, points);
    assert.equal(html.match(/<a /g).length, 3);
    assert.ok(html.includes(`724021/547439 📍<br><a href="${googleMapsUrl(points[0])}"`));
    assert.ok(html.includes('https://www.google.com/maps?q=32.0409755,35.3724699'));
  });

  test('escapes user-supplied HTML (regression: XSS in v1.1.2)', () => {
    const text = '<img src=x onerror="alert(1)"> נקודה 724021/547439 <script>alert(2)</script>';
    const html = renderAnnotatedHtml(text, parseCoordinates(text));
    assert.ok(!html.includes('<img'));
    assert.ok(!html.includes('<script'));
    assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));
  });

  test('converts newlines to <br>', () => {
    assert.equal(renderAnnotatedHtml('a\nb', []), 'a<br>b');
  });
});
