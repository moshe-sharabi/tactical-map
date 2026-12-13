import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseText } from '../../js/core/parse.js';

const DEMO = `1 - עין רשאש
724021/547439

2 - עין סיילון
716912/549590

3 - עין בובין
702385/3533182`;

/** Ground distance in meters between two nearby points. */
function meters(a, b) {
  const k = Math.PI / 180;
  return 6371000 * Math.hypot((a.lat - b.lat) * k, (a.lon - b.lon) * k * Math.cos(a.lat * k));
}

const best = (d) => d.interpretations[0];
const one = (text) => {
  const { detections } = parseText(text);
  assert.equal(detections.length, 1, `expected one point in: ${text}`);
  return detections[0];
};

describe('UTM grid pairs', () => {
  test('demo message: same points and names as v1.1.2 (within 20 cm)', () => {
    const v112 = [
      { name: '1 - עין רשאש', lat: 32.0409755, lon: 35.3724699 },
      { name: '2 - עין סיילון', lat: 32.0617519, lon: 35.2977204 },
      { name: '3 - עין בובין', lat: 31.9165215, lon: 35.1404938 },
    ];
    const { detections } = parseText(DEMO);
    assert.deepEqual(
      detections.map((d) => d.name),
      v112.map((p) => p.name),
    );
    detections.forEach((d, i) => {
      assert.equal(best(d).kind, 'utm');
      assert.ok(meters(best(d), v112[i]) < 0.2);
    });
  });

  test('short and full northing are the same point', () => {
    assert.deepEqual(best(one('724021/547439')), best(one('724021/3547439')));
  });

  test('accepts backslash, comma and space separators', () => {
    for (const text of ['724021\\547439', '724021, 547439', '724021 3547439']) {
      assert.equal(best(one(text)).kind, 'utm', text);
    }
  });

  test('northing-first order is detected and flagged', () => {
    const d = one('3547439/724021');
    assert.equal(best(d).kind, 'utm');
    assert.equal(best(d).swapped, true);
    assert.ok(meters(best(d), best(one('724021/3547439'))) < 0.001);
  });

  test('northing-first short field form is detected', () => {
    const d = one('547439/724021');
    assert.equal(best(d).kind, 'utm');
    assert.equal(best(d).swapped, true);
    assert.ok(meters(best(d), best(one('724021/547439'))) < 0.001);
  });

  test('does not match inside longer digit runs', () => {
    assert.equal(parseText('1234567/654321').detections.length, 0);
    assert.equal(parseText('724021/5474391').detections.length, 0);
  });
});

describe('ITM grid pairs', () => {
  test('ITM is chosen when only it falls inside Israel', () => {
    const d = one('220333/630626');
    assert.equal(best(d).kind, 'itm');
    assert.ok(Math.abs(best(d).lat - 31.7683) < 0.0001 && Math.abs(best(d).lon - 35.2137) < 0.0001);
  });

  test('alternative interpretations stay available', () => {
    const d = one('724021/547439');
    assert.deepEqual(
      d.interpretations.map((i) => i.kind),
      ['utm', 'itm', 'itm', 'utm'],
    );
  });

  test('northing-first ITM', () => {
    const d = one('630626/220333');
    assert.equal(best(d).kind, 'itm');
    assert.equal(best(d).swapped, true);
  });
});

describe('degrees', () => {
  test('decimal degrees', () => {
    const d = one('31.7683, 35.2137');
    assert.equal(best(d).kind, 'wgs84');
    assert.equal(best(d).lat, 31.7683);
  });

  test('a Hebrew prefix hyphen is not a minus sign', () => {
    const d = one('כינוס ב-31.7683, 35.2137 בשעה 10');
    assert.equal(best(d).lat, 31.7683);
    assert.equal(d.raw, '31.7683, 35.2137');
  });

  test('a real minus sign is kept', () => {
    const d = one('-33.8688, 151.2093');
    assert.equal(best(d).lat, -33.8688);
  });

  test('decimal degrees in lon,lat order are swapped', () => {
    const d = one('35.2137, 31.7683');
    assert.equal(best(d).lat, 31.7683);
    assert.equal(best(d).swapped, true);
  });

  test('DMS with seconds', () => {
    const d = one(`32°02'27.5"N 35°22'20.9"E`);
    assert.equal(best(d).kind, 'dms');
    assert.ok(meters(best(d), { lat: 32.0409722, lon: 35.3724722 }) < 0.1);
  });

  test('degrees and decimal minutes with leading hemispheres', () => {
    const d = one(`N 31° 46.098' E 35° 12.822'`);
    assert.ok(meters(best(d), { lat: 31.7683, lon: 35.2137 }) < 1);
  });

  test('hemisphere letters fix the order', () => {
    const d = one(`35°12'49"E 31°46'06"N`);
    assert.ok(Math.abs(best(d).lat - 31.768) < 0.001);
  });
});

describe('MGRS', () => {
  test('spaced and glued forms', () => {
    assert.equal(best(one('36S YA 24020 47439')).kind, 'mgrs');
    assert.ok(meters(best(one('36SYA2402047439')), { lat: 32.0409754, lon: 35.3724705 }) < 1.5);
  });
});

describe('map links', () => {
  test('Google place link uses the exact pin and the place name', () => {
    const d = one(
      'https://www.google.com/maps/place/Western+Wall/@31.7767,35.2345,17z/data=!3m1!4b1!4m6!3m5!1s0x1502!8m2!3d31.7767189!4d35.2344824!16s',
    );
    assert.equal(best(d).label, 'Google Maps');
    assert.equal(best(d).lat, 31.7767189);
    assert.equal(d.name, 'Western Wall');
  });

  test('text name wins over the link name', () => {
    assert.equal(one('הכותל: https://www.google.com/maps/place/Western+Wall/@31.7767,35.2345,17z').name, 'הכותל');
  });

  test('trailing punctuation is not part of the link', () => {
    assert.equal(
      one('(https://maps.google.com/?q=32.0853,34.7818).').raw,
      'https://maps.google.com/?q=32.0853,34.7818',
    );
  });

  test('Google directions link yields every stop', () => {
    const { detections } = parseText('מסלול https://www.google.com/maps/dir/31.7683,35.2137/32.0853,34.7818/');
    assert.equal(detections.length, 2);
    assert.deepEqual(
      detections.map((d) => d.name),
      ['מסלול 1', 'מסלול 2'],
    );
  });

  test('short links are reported as unresolved, not guessed', () => {
    const result = parseText('https://maps.app.goo.gl/abcd1234');
    assert.equal(result.detections.length, 0);
    assert.equal(result.unresolved[0].provider, 'maps.app.goo.gl');
  });
});

describe('names', () => {
  test('strips coordinate labels', () => {
    assert.equal(one('נקודת כינוס נ.צ: 724021/547439').name, 'נקודת כינוס');
    assert.equal(one('מחסום נ"צ 724021/547439').name, 'מחסום');
  });

  test('second coordinate on a line is named by the text between them', () => {
    const { detections } = parseText(`נק' א 724021/547439 נק' ב 716912/549590`);
    assert.deepEqual(
      detections.map((d) => d.name),
      ["נק' א", "נק' ב"],
    );
  });

  test('a previous line holding a coordinate is not used as a name', () => {
    const { detections } = parseText('724021/547439\n716912/549590');
    assert.deepEqual(
      detections.map((d) => d.name),
      ['נקודה 1', 'נקודה 2'],
    );
  });

  test('long names are shortened', () => {
    assert.ok(one(`${'א'.repeat(60)} 724021/547439`).name.length <= 40);
  });

  test('keys are stable and unique for repeated coordinates', () => {
    const { detections } = parseText('724021/547439\n724021/547439');
    assert.deepEqual(
      detections.map((d) => d.key),
      ['724021/547439#1', '724021/547439#2'],
    );
  });
});

describe('no false positives', () => {
  for (const text of [
    'טלפון 054-6405831',
    'מחיר 12.50 ש"ח, שעה 14:30',
    'ת.ז 123456789',
    'אסמכתא 2026/12/13',
    'גרסה 1.2.0',
    'https://www.ynet.co.il/news/article/123456',
  ]) {
    test(text, () => assert.equal(parseText(text).detections.length, 0));
  }
});

test('handles Windows line endings', () => {
  assert.deepEqual(
    parseText(DEMO.replace(/\n/g, '\r\n')).detections.map((d) => d.name),
    ['1 - עין רשאש', '2 - עין סיילון', '3 - עין בובין'],
  );
});
