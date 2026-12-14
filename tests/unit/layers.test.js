import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_SOURCES,
  OVERLAY_SOURCES,
  DEFAULT_BASE,
  MAX_MAP_ZOOM,
  estimateBytes,
  formatSizeRange,
  getBase,
  maxZoomFor,
  quadkey,
  retriesFor,
  sourceAtZoom,
  tileUrl,
} from '../../js/core/layers.js';

const ALL = [...BASE_SOURCES, ...OVERLAY_SOURCES];

test('quadkey matches the Bing Maps tile system example', () => {
  // https://learn.microsoft.com/bingmaps/articles/bing-maps-tile-system: tile (3, 5) at level 3 is "213".
  assert.equal(quadkey(3, 5, 3), '213');
  assert.equal(quadkey(0, 0, 1), '0');
  assert.equal(quadkey(0, 0, 0), '');
});

test('every source is complete and served over https', () => {
  const ids = new Set();
  for (const s of ALL) {
    assert.ok(!ids.has(s.id), `duplicate id ${s.id}`);
    ids.add(s.id);
    assert.ok(s.name && s.provider && s.attribution, s.id);
    assert.ok(['main', 'more'].includes(s.group), s.id);
    assert.match(tileUrl(s, 1, 2, 3), /^https:\/\/[^{}]+$/, s.id);
    assert.ok(s.maxNativeZoom >= 15 && s.maxNativeZoom <= 20, s.id);
    assert.ok(s.opacity === undefined || (s.opacity > 0 && s.opacity <= 1), s.id);
  }
  assert.equal(getBase(DEFAULT_BASE).id, DEFAULT_BASE);
  assert.equal(getBase('no-such-map').id, BASE_SOURCES[0].id);
});

test('the main menu stays short', () => {
  const main = BASE_SOURCES.filter((s) => s.group === 'main');
  assert.ok(main.length >= 4 && main.length <= 7);
  for (const provider of ['Google', 'Bing', 'Govmap'])
    assert.ok(
      main.some((s) => s.provider === provider),
      provider,
    );
});

test('xyz and quadkey templates are filled', () => {
  assert.equal(
    tileUrl(getBase('esri'), 19583, 13324, 15),
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/15/13324/19583',
  );
  assert.equal(tileUrl(getBase('bing'), 3, 5, 3), 'https://ecn.t0.tiles.virtualearth.net/tiles/a213.jpeg?g=129');
  assert.equal(
    tileUrl(getBase('govmap-latest'), 19590, 13341, 15),
    'https://tactical-map.tactical-map.workers.dev/govmap/latest/15/19590/13341.jpg',
  );
  assert.equal(
    tileUrl(getBase('govmap-ortho'), 19590, 13341, 15),
    'https://tactical-map.tactical-map.workers.dev/govmap/tms/orto2025me_update/15/19590/13341.jpg',
  );
  assert.equal(tileUrl(getBase('govmap-lite'), 1, 2, 3), 'https://cdnil.govmap.gov.il/xyz/heb/3/1/2.png');
});

test('retries move through every subdomain', () => {
  const google = getBase('google');
  assert.equal(retriesFor(google), 3);
  const hosts = [0, 1, 2, 3].map((a) => new URL(tileUrl(google, 10, 20, 5, a)).host);
  assert.equal(new Set(hosts).size, 4);
  assert.equal(retriesFor(getBase('govmap-lite')), 0);
});

test('zoom stops two levels past the deepest real tiles', () => {
  assert.equal(maxZoomFor(getBase('govmap-lite')), 17);
  assert.equal(maxZoomFor(getBase('govmap-topo')), 20);
  assert.equal(maxZoomFor(getBase('bing')), 21);
  assert.equal(maxZoomFor(getBase('google')), MAX_MAP_ZOOM);
  for (const s of BASE_SOURCES) assert.ok(maxZoomFor(s) > s.maxNativeZoom && maxZoomFor(s) <= MAX_MAP_ZOOM);
});

test('file size estimate', () => {
  const [lo, hi] = estimateBytes(getBase('google'), 2000, 1000);
  assert.ok(lo > 0 && hi > lo);
  assert.equal(formatSizeRange([1.2e6, 2.3e6]), 'כ-⁦1.2–2.3 MB⁩');
  assert.equal(formatSizeRange([12e6, 12.2e6]), 'כ-⁦12 MB⁩');
  assert.equal(formatSizeRange([1e3, 5e4]), 'פחות מ-0.1 MB');
});

test('GovMap layers load through the Worker, with real tile paths', async () => {
  const { isGovmapTilePath, latestTilePaths } = await import('../../worker/lib.js');
  for (const s of ALL.filter((s) => s.url.includes('/govmap/'))) {
    const path = tileUrl(s, 19590, 13341, 15).split('/govmap/')[1];
    assert.ok(isGovmapTilePath(path) || latestTilePaths(path), s.id);
    assert.equal(s.provider, 'Govmap', s.id);
  }
});

test('a map zoomed out past its tiles hands over to its stand-in', () => {
  const topo = getBase('govmap-topo');
  assert.equal(sourceAtZoom(topo, 14), topo);
  assert.equal(sourceAtZoom(topo, 12).id, 'topo');
  assert.equal(sourceAtZoom(getBase('google'), 3).id, 'google');
  for (const s of BASE_SOURCES.filter((s) => s.fallback)) {
    assert.ok(getBase(s.fallback).id === s.fallback, s.id);
    assert.ok(!getBase(s.fallback).fallback, `${s.id}: the stand-in shows at every zoom`);
  }
});

test('a map without a stand-in keeps its shallowest tiles zoomed out, only where it has them', () => {
  for (const s of [...BASE_SOURCES, ...OVERLAY_SOURCES].filter((s) => s.minNativeZoom && !s.fallback)) {
    // Shrinking zoom-7 tiles down to zoom 3 over a whole screen would be thousands of tiles.
    assert.ok(s.bounds, `${s.id} is limited to its area`);
  }
  assert.equal(getBase('govmap-latest').minNativeZoom, 7);
  assert.equal(getBase('govmap-ortho').minNativeZoom, 8);
});
