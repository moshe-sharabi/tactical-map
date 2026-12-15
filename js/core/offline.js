/**
 * Offline maps, the DOM-free part: which tiles an area needs at each zoom, how big a download is,
 * and the ZIP file an area is saved to and loaded from.
 *
 * File layout (stored, not compressed: the tiles are JPEG or PNG already):
 *   metadata.json                     { format, version, name, bounds, sources, minZoom, maxZoom, tiles, bytes, created }
 *   tiles/<source id>/<z>/<x>/<y>.<ext>
 * Any ZIP tool opens it; the tiles folder is a plain XYZ tile tree per map.
 */
import { shortHash } from './io.js';
import { DEFAULT_BYTES_PER_PIXEL, sourceAtZoom } from './layers.js';
import { TILE_SIZE, metersPerPixel, project } from './snapshot.js';

/** One area holds at most this many tiles: a ZIP without extensions holds 65,535 entries. */
export const MAX_PACK_TILES = 60000;
/** Shallowest zoom saved: the whole country in a few tiles, for the first look when zoomed out. */
export const MIN_PACK_ZOOM = 6;
export const FILE_FORMAT = 'tactical-map-offline';

/** @typedef {{ south: number, west: number, north: number, east: number }} Bounds */

/** Store key of a tile: one per map and address, whatever subdomain served it. */
export const tileKey = (id, z, x, y) => `${id}/${z}/${x}/${y}`;

/** @returns {{ id: string, z: number, x: number, y: number } | null} */
export function parseTileKey(key) {
  const m = /^([\w-]+)\/(\d+)\/(\d+)\/(\d+)$/.exec(key);
  return m ? { id: m[1], z: +m[2], x: +m[3], y: +m[4] } : null;
}

/** The part of the area a source has tiles for, or null when they don't meet. */
function clip(bounds, source) {
  if (!source.bounds) return bounds;
  const [[s, w], [n, e]] = source.bounds;
  const out = {
    south: Math.max(bounds.south, s),
    west: Math.max(bounds.west, w),
    north: Math.min(bounds.north, n),
    east: Math.min(bounds.east, e),
  };
  return out.south < out.north && out.west < out.east ? out : null;
}

/** The tile rows and columns covering bounds at zoom z. */
export function tileRange(bounds, z) {
  const last = 2 ** z - 1;
  const nw = project(bounds.north, bounds.west, z);
  const se = project(bounds.south, bounds.east, z);
  const cell = (v) => Math.min(last, Math.max(0, Math.floor(v / TILE_SIZE)));
  return { z, x0: cell(nw.x), x1: cell(se.x), y0: cell(nw.y), y1: cell(se.y) };
}

const rangeCount = (r) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);

/**
 * What an area needs, map by map and zoom by zoom. The base map is saved from MIN_PACK_ZOOM down to
 * maxZoom; below a map's own tiles its stand-in map is saved instead, as the screen shows it then.
 * Overlays are saved within their own zooms.
 * @param {Bounds} bounds
 * @param {import('./layers.js').MapSource} base
 * @param {import('./layers.js').MapSource[]} overlays
 * @param {number} maxZoom  deepest zoom of the base map
 * @returns {Array<{ source: import('./layers.js').MapSource, z: number, x0: number, x1: number, y0: number, y1: number }>}
 */
export function packRanges(bounds, base, overlays, maxZoom) {
  const ranges = [];
  const add = (source, z) => {
    if (source.noBulk) return;
    const area = clip(bounds, source);
    if (area) ranges.push({ source, ...tileRange(area, z) });
  };
  for (let z = MIN_PACK_ZOOM; z <= Math.min(maxZoom, base.maxNativeZoom); z++) {
    const source = sourceAtZoom(base, z);
    // A map that only shrinks its shallowest tiles (no stand-in) has nothing of its own up here.
    if (source.minNativeZoom && z < source.minNativeZoom) continue;
    add(source, z);
  }
  for (const overlay of overlays) {
    const top = Math.min(maxZoom, overlay.maxNativeZoom);
    for (let z = Math.max(MIN_PACK_ZOOM, overlay.minZoom ?? 0); z <= top; z++) add(overlay, z);
  }
  return ranges;
}

/** Every tile of the ranges, in order: shallow zooms first, so a cut-short download still shows something. */
export function* rangeTiles(ranges) {
  const sorted = [...ranges].sort((a, b) => a.z - b.z);
  for (const r of sorted)
    for (let y = r.y0; y <= r.y1; y++)
      for (let x = r.x0; x <= r.x1; x++) yield { source: r.source, z: r.z, x, y, key: tileKey(r.source.id, r.z, x, y) };
}

export const countTiles = (ranges) => ranges.reduce((n, r) => n + rangeCount(r), 0);

/** Estimated download size range in bytes, from the sources' measured bytes per pixel. */
export function estimatePack(ranges) {
  let lo = 0;
  let hi = 0;
  for (const r of ranges) {
    const [a, b] = r.source.bytesPerPixel || DEFAULT_BYTES_PER_PIXEL[r.source.imagery ? 'imagery' : 'map'];
    const pixels = rangeCount(r) * TILE_SIZE * TILE_SIZE;
    lo += pixels * a;
    hi += pixels * b;
  }
  return [lo, hi];
}

/**
 * The detail choices for an area: the deepest zooms of the base map, deepest first, each with its
 * size. A choice over MAX_PACK_TILES is marked too big. Until a level fits, shallower ones are added,
 * so a big area still has something to download.
 * @returns {Array<{ zoom: number, tiles: number, bytes: [number, number], mpp: number, tooBig: boolean }>}
 */
export function detailOptions(bounds, base, overlays) {
  const lat = (bounds.north + bounds.south) / 2;
  const out = [];
  const shallowest = Math.max(MIN_PACK_ZOOM, base.minNativeZoom ?? 0);
  for (let z = base.maxNativeZoom; z >= shallowest; z--) {
    const ranges = packRanges(bounds, base, overlays, z);
    const tiles = countTiles(ranges);
    const tooBig = tiles > MAX_PACK_TILES;
    out.push({ zoom: z, tiles, bytes: estimatePack(ranges), mpp: metersPerPixel(lat, z), tooBig });
    if (out.filter((o) => !o.tooBig).length >= 5) break;
  }
  return out;
}

/** Deepest choice that fits and is at most `budget` bytes (upper estimate), else the deepest that fits. */
export function defaultDetail(options, budget = 300e6) {
  const fits = options.filter((o) => !o.tooBig);
  return fits.find((o) => o.bytes[1] <= budget) || fits[fits.length - 1] || null;
}

/** "120 MB", "850 KB", "1.4 GB" */
export function formatBytes(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${bytes >= 1e8 ? Math.round(bytes / 1e6) : (bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/**
 * File name for a saved area: Offline_YYYYMMDD_HASH.zip, Latin only like the other exports (some
 * browsers drop a Hebrew download name); the area's own name is inside, in metadata.json.
 */
export function offlineFileName(pack, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `Offline_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${shortHash(pack.id + pack.name)}.zip`;
}

/** Whether two areas overlap. */
export const overlaps = (a, b) => a.south < b.north && a.north > b.south && a.west < b.east && a.east > b.west;

/* ---------------------------------- ZIP ---------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** @param {Uint8Array} bytes */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** MS-DOS date and time, as ZIP keeps them. */
function dosTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

const UTF8 = 0x0800;

/**
 * Builds a ZIP of stored entries. Blob parts are referenced, not copied, so a large file costs little
 * memory. CRCs are read from each entry, one at a time.
 * @param {Array<{ name: string, data: Blob | Uint8Array }>} entries
 * @param {Date} [when]
 * @param {(done: number, total: number) => void} [onProgress]
 * @returns {Promise<Blob>}
 */
export async function buildZip(entries, when = new Date(), onProgress) {
  if (entries.length > 65535) throw new Error('too many entries');
  const enc = new TextEncoder();
  const { time, date } = dosTime(when);
  const parts = [];
  const central = [];
  let offset = 0;
  for (let i = 0; i < entries.length; i++) {
    const { name, data } = entries[i];
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
    const crc = crc32(bytes);
    const nameBytes = enc.encode(name);
    const size = bytes.length;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, UTF8, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, nameBytes, data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, UTF8, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, size, true);
    cd.setUint32(24, size, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    central.push(cd.buffer, nameBytes);
    offset += 30 + nameBytes.length + size;
    if (offset > 0xffffffff) throw new Error('file too big');
    onProgress?.(i + 1, entries.length);
  }
  const cdSize = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

/**
 * Lists a ZIP's entries from its central directory, reading only the end of the file.
 * @param {Blob} file
 * @returns {Promise<Array<{ name: string, method: number, size: number, compressedSize: number, offset: number }>>}
 */
export async function readZipEntries(file) {
  const tailSize = Math.min(file.size, 22 + 65535);
  const tail = new DataView(await file.slice(file.size - tailSize).arrayBuffer());
  let at = -1;
  for (let i = tailSize - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new Error('not a zip');
  const count = tail.getUint16(at + 10, true);
  const cdSize = tail.getUint32(at + 12, true);
  const cdOffset = tail.getUint32(at + 16, true);
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new Error('bad zip');
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    entries.push({
      method: cd.getUint16(p + 10, true),
      compressedSize: cd.getUint32(p + 20, true),
      size: cd.getUint32(p + 24, true),
      offset: cd.getUint32(p + 42, true),
      name: dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen)),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/**
 * An entry's contents. Stored entries are a slice of the file (no copy); deflated ones, from other
 * ZIP tools, are inflated.
 * @param {Blob} file
 * @param {{ method: number, compressedSize: number, offset: number }} entry
 * @param {string} [type]
 * @returns {Promise<Blob>}
 */
export async function readZipEntry(file, entry, type = '') {
  const head = new DataView(await file.slice(entry.offset, entry.offset + 30).arrayBuffer());
  if (head.getUint32(0, true) !== 0x04034b50) throw new Error('bad zip');
  const start = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const raw = file.slice(start, start + entry.compressedSize, type);
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error('unsupported compression');
  const stream = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Blob([await new Response(stream).arrayBuffer()], { type });
}

/** Image type from a tile file name. */
export const tileType = (name) =>
  /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.webp$/i.test(name) ? 'image/webp' : 'image/png';

/** File extension for a tile's type. */
export const tileExtension = (type) => (type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png');

/** Path of a tile inside the file: tiles/<source>/<z>/<x>/<y>.<ext>, or null for any other entry. */
export function tilePath(name) {
  const m = /^tiles\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)\.(png|jpe?g|webp)$/i.exec(name);
  return m ? { key: tileKey(m[1], +m[2], +m[3], +m[4]), id: m[1], type: tileType(name) } : null;
}
