import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  corsHeaders,
  isAllowedCaller,
  isGovmapTilePath,
  latestTilePaths,
  pickLatest,
  nextHop,
  parseShortLink,
  unwrapConsent,
} from '../../worker/lib.js';

test('callers: the site, local development and header-less requests are allowed', () => {
  assert.equal(isAllowedCaller('https://moshe-sharabi.github.io', null), true);
  assert.equal(isAllowedCaller(null, 'https://moshe-sharabi.github.io/tactical-map/'), true);
  assert.equal(isAllowedCaller('http://localhost:4321', null), true);
  assert.equal(isAllowedCaller(null, 'http://127.0.0.1:8080/index.html'), true);
  assert.equal(isAllowedCaller(null, null), true);
});

test('callers: other sites are refused', () => {
  assert.equal(isAllowedCaller('https://evil.example', null), false);
  assert.equal(isAllowedCaller(null, 'https://moshe-sharabi.github.io.evil.example/'), false);
  assert.equal(isAllowedCaller('https://other.github.io', 'https://moshe-sharabi.github.io/'), false);
});

test('cors: echoes an allowed origin and never a foreign one', () => {
  assert.equal(corsHeaders('http://localhost:4321')['Access-Control-Allow-Origin'], 'http://localhost:4321');
  assert.equal(corsHeaders('https://evil.example')['Access-Control-Allow-Origin'], 'https://moshe-sharabi.github.io');
  assert.equal(corsHeaders(null)['Access-Control-Allow-Origin'], 'https://moshe-sharabi.github.io');
});

test('short links: map short links are accepted', () => {
  assert.equal(parseShortLink('https://maps.app.goo.gl/AbCdEf123')?.hostname, 'maps.app.goo.gl');
  assert.equal(parseShortLink('http://goo.gl/maps/xyz')?.protocol, 'https:');
  assert.ok(parseShortLink('https://g.co/maps/abc'));
});

test('short links: anything else is refused', () => {
  for (const link of [
    'https://goo.gl/abc',
    'https://example.com/maps',
    'https://maps.app.goo.gl.evil.example/x',
    'https://user:pw@maps.app.goo.gl/x',
    'https://maps.app.goo.gl:8443/x',
    'javascript:alert(1)',
    'not a url',
  ])
    assert.equal(parseShortLink(link), null, link);
});

test('redirects: follow Google hosts and relative paths only', () => {
  const from = new URL('https://maps.app.goo.gl/abc');
  assert.equal(nextHop(from, 'https://www.google.com/maps/place/x/@31.7,35.2,15z')?.hostname, 'www.google.com');
  assert.equal(nextHop(from, '/other')?.toString(), 'https://maps.app.goo.gl/other');
  assert.equal(nextHop(from, 'https://www.google.co.il/maps?q=1,2')?.hostname, 'www.google.co.il');
  assert.equal(nextHop(from, 'https://evil.example/'), null);
  assert.equal(nextHop(from, 'http://169.254.169.254/'), null);
  assert.equal(nextHop(from, null), null);
});

test('consent page: the real target comes from "continue"', () => {
  const consent = new URL(
    'https://consent.google.com/ml?continue=' +
      encodeURIComponent('https://www.google.com/maps/place/@31.77,35.23,17z') +
      '&gl=IL',
  );
  assert.equal(unwrapConsent(consent).toString(), 'https://www.google.com/maps/place/@31.77,35.23,17z');
  const sorry = new URL(
    'https://www.google.com/sorry/index?continue=' +
      encodeURIComponent('https://www.google.com/maps/place/X/@43.6,6.9,10z/data=!3d43.69!4d7.26') +
      '&q=abc',
  );
  assert.equal(unwrapConsent(sorry).pathname, '/maps/place/X/@43.6,6.9,10z/data=!3d43.69!4d7.26');
  const bad = new URL('https://consent.google.com/ml?continue=https%3A%2F%2Fevil.example%2F');
  assert.equal(unwrapConsent(bad), bad);
});

test('govmap: tile paths of the three tile trees pass', () => {
  assert.equal(isGovmapTilePath('tms/orto2025me_update/15/19590/13341.jpg'), true);
  assert.equal(isGovmapTilePath('cachetiles/Topo25k/16/39180/26683.png'), true);
  assert.equal(isGovmapTilePath('backgroundMaps/streets_and_buildings_6_2026/12/2448/1667.png'), true);
  assert.equal(isGovmapTilePath('tms/cities/2026/Haifa/17/78360/53140.jpg'), true);
});

test('govmap: anything else is refused', () => {
  for (const path of [
    '../secret/1/2/3.png',
    'tms/../../x/1/2/3.png',
    'other/layer/1/2/3.png',
    'tms/layer/1/2/3.php',
    'tms/layer/x/2/3.png',
    'tms/layer/1/2/3.png?x=1',
    'tms/a/b/c/d/e/1/2/3.png',
  ])
    assert.equal(isGovmapTilePath(path), false, path);
});

test('app: a resolved short link becomes the full link', async () => {
  const { resolveShortLink, WORKER_URL } = await import('../../js/core/worker.js');
  const full = 'https://www.google.com/maps/place/X/@31.77,35.23,17z/data=!3d31.7767!4d35.2345';
  let asked;
  const ok = async (u) => ((asked = u), { ok: true, json: async () => ({ url: full }) });
  assert.equal(await resolveShortLink('https://maps.app.goo.gl/AbC', ok), full);
  assert.equal(asked, `${WORKER_URL}/resolve?url=https%3A%2F%2Fmaps.app.goo.gl%2FAbC`);
});

test('app: a short link that fails or holds no location stays unresolved', async () => {
  const { resolveShortLink } = await import('../../js/core/worker.js');
  const reply =
    (body, ok = true) =>
    async () => ({ ok, json: async () => body });
  assert.equal(await resolveShortLink('x', reply({ error: 'unresolved' }, false)), null);
  assert.equal(await resolveShortLink('x', reply({ url: 'https://www.google.com/maps/search/cafe' })), null);
  assert.equal(await resolveShortLink('x', reply({ url: 'https://evil.example/' })), null);
  assert.equal(
    await resolveShortLink('x', async () => {
      throw new TypeError('offline');
    }),
    null,
  );
});

test('latest aerial: 2026 first, then 2025, only for a plain tile address', () => {
  assert.deepEqual(latestTilePaths('latest/16/39180/26683.jpg'), [
    'tms/orto2026me/16/39180/26683.jpg',
    'tms/orto2025me_update/16/39180/26683.jpg',
  ]);
  for (const bad of ['latest/16/39180/26683.png', 'latest/../1/2/3.jpg', 'latest/a/1/2.jpg', 'tms/latest/1/2/3.jpg'])
    assert.equal(latestTilePaths(bad), null, bad);
});

test('latest aerial: a missing or blurry 2026 tile gives way to 2025', () => {
  assert.equal(pickLatest(21353, 16544), 0); // sharp 2026
  assert.equal(pickLatest(13755, 20944), 0); // smaller but real
  assert.equal(pickLatest(3382, 20403), 1); // a blurry stand-in (measured near Kiryat Shmona)
  assert.equal(pickLatest(0, 12489), 1); // no 2026 yet (the Arava)
  assert.equal(pickLatest(5000, 0), 0);
  assert.equal(pickLatest(0, 0), -1);
});
