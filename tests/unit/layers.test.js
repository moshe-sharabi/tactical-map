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
  assert.equal(tileUrl(getBase('govmap'), 1, 2, 3), 'https://cdnil.govmap.gov.il/xyz/heb/3/1/2.png');
});

test('retries move through every subdomain', () => {
  const google = getBase('google');
  assert.equal(retriesFor(google), 3);
  const hosts = [0, 1, 2, 3].map((a) => new URL(tileUrl(google, 10, 20, 5, a)).host);
  assert.equal(new Set(hosts).size, 4);
  assert.equal(retriesFor(getBase('govmap')), 0);
});

test('zoom stops two levels past the deepest real tiles', () => {
  assert.equal(maxZoomFor(getBase('govmap')), 17);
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
