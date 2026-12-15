// Offline maps: which tiles an area needs, size choices, and the ZIP file round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { getBase, getOverlay } from '../../js/core/layers.js';
import {
  MAX_PACK_TILES,
  MIN_PACK_ZOOM,
  buildZip,
  countTiles,
  crc32,
  defaultDetail,
  detailOptions,
  formatBytes,
  packRanges,
  parseTileKey,
  rangeTiles,
  readZipEntries,
  readZipEntry,
  tileKey,
  tilePath,
  tileRange,
} from '../../js/core/offline.js';

// About 2 × 2 km around Jerusalem.
const AREA = { south: 31.76, west: 35.2, north: 31.78, east: 35.22 };

test('tile keys round-trip', () => {
  assert.equal(tileKey('google', 15, 19588, 13283), 'google/15/19588/13283');
  assert.deepEqual(parseTileKey('govmap-topo/16/1/2'), { id: 'govmap-topo', z: 16, x: 1, y: 2 });
  assert.equal(parseTileKey('../etc/passwd'), null);
});

test('tile range covers the area, rows north to south', () => {
  const r = tileRange(AREA, 15);
  assert.ok(r.x1 >= r.x0 && r.y1 >= r.y0);
  // ~2 km at zoom 15 (~1.2 km per tile at this latitude): 2 to 3 tiles each way.
  assert.ok(r.x1 - r.x0 + 1 >= 2 && r.x1 - r.x0 + 1 <= 3);
  const z0 = tileRange(AREA, 0);
  assert.deepEqual([z0.x0, z0.x1, z0.y0, z0.y1], [0, 0, 0, 0]);
});

test('a pack starts at MIN_PACK_ZOOM and grows about 4× a zoom level', () => {
  const ranges = packRanges(AREA, getBase('google'), [], 17);
  assert.equal(Math.min(...ranges.map((r) => r.z)), MIN_PACK_ZOOM);
  assert.equal(Math.max(...ranges.map((r) => r.z)), 17);
  const deeper = countTiles(packRanges(AREA, getBase('google'), [], 18));
  const at17 = countTiles(ranges);
  assert.ok(deeper > at17 * 2.5, `${deeper} vs ${at17}`);
  // Shallow zooms first, so a cut-short download still shows the area from afar.
  const zs = [...rangeTiles(ranges)].map((t) => t.z);
  assert.deepEqual(
    zs,
    [...zs].sort((a, b) => a - b),
  );
});

test('a map with a stand-in saves the stand-in for shallow zooms', () => {
  const ranges = packRanges(AREA, getBase('govmap-topo'), [], 16);
  const ids = (z) => ranges.filter((r) => r.z === z).map((r) => r.source.id);
  // The 1:25,000 topo starts at 14; below, its stand-in (OpenTopoMap) is a volunteer server: not downloaded.
  assert.deepEqual(ids(13), []);
  assert.deepEqual(ids(14), ['govmap-topo']);
  assert.deepEqual(ids(16), ['govmap-topo']);
});

test('overlays are saved within their own zooms; volunteer servers are left out', () => {
  const ranges = packRanges(AREA, getBase('google'), [getOverlay('esri-places'), getOverlay('hiking')], 18);
  const places = ranges.filter((r) => r.source.id === 'esri-places').map((r) => r.z);
  assert.equal(Math.max(...places), 16);
  assert.equal(
    ranges.some((r) => r.source.id === 'hiking'),
    false,
  );
  assert.equal(packRanges(AREA, getBase('osm'), [], 17).length, 0);
});

test('a map limited to Israel has nothing for an area outside it', () => {
  const athens = { south: 37.97, west: 23.72, north: 37.98, east: 23.73 };
  assert.equal(packRanges(athens, getBase('govmap-latest'), [], 17).length, 0);
});

test('detail choices: deepest first, sized, too-big ones marked', () => {
  const options = detailOptions(AREA, getBase('google'), []);
  assert.equal(options[0].zoom, 20);
  assert.ok(options.every((o, i) => i === 0 || o.zoom === options[i - 1].zoom - 1));
  assert.ok(options.every((o) => o.bytes[0] > 0 && o.bytes[1] >= o.bytes[0]));
  const pick = defaultDetail(options);
  assert.ok(pick && !pick.tooBig && pick.bytes[1] <= 300e6);

  const country = { south: 29.5, west: 34.2, north: 33.3, east: 35.9 };
  const big = detailOptions(country, getBase('google'), []);
  assert.ok(big[0].tooBig);
  assert.ok(
    big.some((o) => !o.tooBig),
    'a shallower level fits',
  );
  assert.ok(big.filter((o) => !o.tooBig).every((o) => o.tiles <= MAX_PACK_TILES));
});

test('formatBytes', () => {
  assert.equal(formatBytes(850e3), '850 KB');
  assert.equal(formatBytes(12.34e6), '12.3 MB');
  assert.equal(formatBytes(250e6), '250 MB');
  assert.equal(formatBytes(1.5e9), '1.5 GB');
});

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('ZIP: written entries read back byte for byte', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
  const zip = await buildZip(
    [
      { name: 'metadata.json', data: new TextEncoder().encode('{"name":"עין גדי"}') },
      { name: 'tiles/google/15/1/2.png', data: new Blob([png], { type: 'image/png' }) },
    ],
    new Date(2026, 11, 15, 10, 30),
  );
  const entries = await readZipEntries(zip);
  assert.deepEqual(
    entries.map((e) => e.name),
    ['metadata.json', 'tiles/google/15/1/2.png'],
  );
  const meta = await (await readZipEntry(zip, entries[0])).text();
  assert.equal(JSON.parse(meta).name, 'עין גדי');
  const tile = await readZipEntry(zip, entries[1], 'image/png');
  assert.deepEqual(new Uint8Array(await tile.arrayBuffer()), png);
  assert.equal(tile.type, 'image/png');
});

test('ZIP: deflated entries from other tools are inflated', async () => {
  // A one-entry ZIP with a deflated file, built by hand.
  const data = new TextEncoder().encode('hello hello hello hello');
  const packed = deflateRawSync(data);
  const name = new TextEncoder().encode('a.txt');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc32(data), 16);
  cd.writeUInt32LE(packed.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(30 + name.length + packed.length, 16);
  const zip = new Blob([local, name, packed, cd, name, end]);
  const [entry] = await readZipEntries(zip);
  assert.equal(entry.method, 8);
  assert.equal(await (await readZipEntry(zip, entry)).text(), 'hello hello hello hello');
});

test('ZIP: not a ZIP is refused', async () => {
  await assert.rejects(readZipEntries(new Blob(['just text'])), /not a zip/);
});

test('tile paths inside the file', () => {
  assert.deepEqual(tilePath('tiles/google/15/1/2.jpg'), { key: 'google/15/1/2', id: 'google', type: 'image/jpeg' });
  assert.equal(tilePath('tiles/../x/1/2/3.png'), null);
  assert.equal(tilePath('metadata.json'), null);
});
