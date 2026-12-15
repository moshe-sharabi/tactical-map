/**
 * Map tiles kept in the browser (IndexedDB), for the map without a connection.
 *
 * Two kinds share one store, one record per tile:
 *  - tiles of a downloaded area ("pack"): kept until the area is deleted; `packs` lists the areas
 *    a tile belongs to (areas can overlap);
 *  - tiles seen on the map, when the setting is on: `packs` is empty, and the oldest go first once
 *    they pass the size limit.
 * Every failure is swallowed: without storage the map simply loads from the network as before.
 */
import { parseTileKey } from '../core/offline.js';

const DB_NAME = 'tm-tiles';
const DAY = 86400000;

/**
 * @typedef {{ blob: Blob, size: number, t: number, packs: string[] }} TileRecord
 * @typedef {{ id: string, name: string, bounds: import('../core/offline.js').Bounds,
 *   base: string, sources: string[], minZoom: number, maxZoom: number, tiles: number, bytes: number,
 *   expected: number, failed: number, created: number, updated: number,
 *   state: 'downloading'|'done'|'partial' }} Pack
 */

let dbPromise = null;
const config = { enabled: true, limit: 1e9 };
/** Bytes of seen-on-map tiles, measured once and then kept up to date; null until measured. */
let autoBytes = null;

/** @returns {Promise<IDBDatabase>} */
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no IndexedDB'));
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      const d = open.result;
      const tiles = d.createObjectStore('tiles');
      tiles.createIndex('t', 't');
      tiles.createIndex('packs', 'packs', { multiEntry: true });
      d.createObjectStore('packs', { keyPath: 'id' });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

const req = (r) =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });

/** Walks a cursor; `step` returns false to stop. */
function walk(request, step) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || step(cursor) === false) resolve();
      else cursor.continue();
    };
    request.onerror = () => reject(request.error);
  });
}

/** @param {{ enabled?: boolean, limitMB?: number }} next */
export function configure(next) {
  if (next.enabled != null) config.enabled = next.enabled;
  if (next.limitMB != null) config.limit = next.limitMB * 1e6;
  if (config.enabled) void trim();
}

export const cacheEnabled = () => config.enabled;

/* --------------------------------- reading -------------------------------- */

/** @returns {Promise<Blob|null>} */
export async function getTile(key) {
  try {
    const d = await db();
    /** @type {TileRecord|undefined} */
    const rec = await req(d.transaction('tiles').objectStore('tiles').get(key));
    if (!rec) return null;
    // Seen-on-map tiles that are still used move to the back of the line, at most once a day.
    if (!rec.packs.length && Date.now() - rec.t > DAY) queue(key, null);
    return rec.blob;
  } catch {
    return null;
  }
}

/* ------------------------- seen-on-map tiles (auto) ------------------------ */

/** Writes wait a moment and go together, so a screenful of tiles is one transaction. */
const pending = new Map();
let flushTimer = 0;

function queue(key, blob) {
  pending.set(key, blob ?? pending.get(key) ?? null);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 400);
}

/** Keeps a tile seen on the map (when the setting is on). */
export function saveSeen(key, blob) {
  if (config.enabled) queue(key, blob);
}

async function flush() {
  const batch = [...pending];
  pending.clear();
  if (!batch.length) return;
  try {
    const d = await db();
    const tx = d.transaction('tiles', 'readwrite');
    const store = tx.objectStore('tiles');
    const now = Date.now();
    let added = 0;
    for (const [key, blob] of batch) {
      store.get(key).onsuccess = (e) => {
        /** @type {TileRecord|undefined} */
        const cur = /** @type {IDBRequest} */ (e.target).result;
        if (cur) {
          if (!cur.packs.length) store.put({ ...cur, t: now }, key);
        } else if (blob) {
          store.put({ blob, size: blob.size, t: now, packs: [] }, key);
          added += blob.size;
        }
      };
    }
    await finished(tx);
    if (autoBytes != null) autoBytes += added;
    await trim();
  } catch {
    // Full or unavailable: the map still works from the network.
  }
}

/** Measures the seen-on-map tiles. */
export async function seenUsage() {
  const d = await db();
  let bytes = 0;
  let count = 0;
  await walk(d.transaction('tiles').objectStore('tiles').openCursor(), (c) => {
    if (!c.value.packs.length) {
      bytes += c.value.size;
      count++;
    }
  });
  autoBytes = bytes;
  return { bytes, count };
}

let trimming = null;
/** Drops the oldest seen-on-map tiles past the limit, down to 90% of it. */
function trim() {
  trimming ??= (async () => {
    try {
      if (autoBytes == null) await seenUsage();
      if (autoBytes <= config.limit) return;
      const d = await db();
      const tx = d.transaction('tiles', 'readwrite');
      await walk(tx.objectStore('tiles').index('t').openCursor(), (c) => {
        if (autoBytes <= config.limit * 0.9) return false;
        if (!c.value.packs.length) {
          autoBytes -= c.value.size;
          c.delete();
        }
      });
      await finished(tx);
    } catch {
      // Nothing to trim, or no storage.
    } finally {
      trimming = null;
    }
  })();
  return trimming;
}

/** Deletes every seen-on-map tile; downloaded areas stay. */
export async function clearSeen() {
  const d = await db();
  const tx = d.transaction('tiles', 'readwrite');
  await walk(tx.objectStore('tiles').openCursor(), (c) => {
    if (!c.value.packs.length) c.delete();
  });
  await finished(tx);
  autoBytes = 0;
}

/* ------------------------------ downloaded areas --------------------------- */

/** @returns {Promise<Pack[]>} newest first */
export async function listPacks() {
  try {
    const d = await db();
    const packs = await req(d.transaction('packs').objectStore('packs').getAll());
    return packs.sort((a, b) => b.created - a.created);
  } catch {
    return [];
  }
}

/** @param {Pack} pack */
export async function savePack(pack) {
  const d = await db();
  const tx = d.transaction('packs', 'readwrite');
  tx.objectStore('packs').put(pack);
  await finished(tx);
}

/**
 * Marks the tiles already kept as part of the area, so they are not downloaded again.
 * @returns {Promise<Map<string, number>>} the keys found, with their sizes
 */
export async function claimTiles(packId, keys) {
  const d = await db();
  const tx = d.transaction('tiles', 'readwrite');
  const store = tx.objectStore('tiles');
  const found = new Map();
  for (const key of keys) {
    store.get(key).onsuccess = (e) => {
      /** @type {TileRecord|undefined} */
      const cur = /** @type {IDBRequest} */ (e.target).result;
      if (!cur) return;
      found.set(key, cur.size);
      if (cur.packs.includes(packId)) return;
      if (!cur.packs.length && autoBytes != null) autoBytes -= cur.size;
      store.put({ ...cur, packs: [...cur.packs, packId] }, key);
    };
  }
  await finished(tx);
  return found;
}

/**
 * Saves downloaded tiles as part of an area (replacing older copies).
 * @param {string} packId
 * @param {Array<[string, Blob]>} items
 */
export async function putPackTiles(packId, items) {
  const d = await db();
  const tx = d.transaction('tiles', 'readwrite');
  const store = tx.objectStore('tiles');
  const now = Date.now();
  for (const [key, blob] of items) {
    store.get(key).onsuccess = (e) => {
      /** @type {TileRecord|undefined} */
      const cur = /** @type {IDBRequest} */ (e.target).result;
      if (cur && !cur.packs.length && autoBytes != null) autoBytes -= cur.size;
      const packs = cur ? [...new Set([...cur.packs, packId])] : [packId];
      store.put({ blob, size: blob.size, t: now, packs }, key);
    };
  }
  await finished(tx);
}

/** The area's tiles, for saving to a file. @returns {Promise<Array<[string, Blob]>>} */
export async function packTiles(packId) {
  const d = await db();
  const out = [];
  await walk(d.transaction('tiles').objectStore('tiles').index('packs').openCursor(IDBKeyRange.only(packId)), (c) => {
    out.push([c.primaryKey, c.value.blob]);
  });
  return out;
}

/** Deletes an area and the tiles no other area uses. */
export async function deletePack(packId) {
  const d = await db();
  const tx = d.transaction(['tiles', 'packs'], 'readwrite');
  await walk(tx.objectStore('tiles').index('packs').openCursor(IDBKeyRange.only(packId)), (c) => {
    const packs = c.value.packs.filter((p) => p !== packId);
    if (packs.length) c.update({ ...c.value, packs });
    else c.delete();
  });
  tx.objectStore('packs').delete(packId);
  await finished(tx);
}

/** Map ids that have a downloaded area. */
export async function packedSources() {
  const ids = new Set();
  for (const p of await listPacks()) for (const id of p.sources) ids.add(id);
  return ids;
}

/** Whether a tile key belongs to a known map. */
export const validKey = (key) => !!parseTileKey(key);

/** Asks the browser not to clear the stored maps under storage pressure; answers whether it agreed. */
export async function persist() {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** @returns {Promise<{ usage: number, quota: number, persisted: boolean } | null>} */
export async function storageEstimate() {
  try {
    const { usage = 0, quota = 0 } = (await navigator.storage?.estimate?.()) ?? {};
    const persisted = (await navigator.storage?.persisted?.()) ?? false;
    return { usage, quota, persisted };
  } catch {
    return null;
  }
}
