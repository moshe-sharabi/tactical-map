/**
 * Loading one map tile: from the tiles kept in the browser first, then from the network (kept for
 * next time when the setting is on), and without a connection from a kept tile of a shallower zoom,
 * enlarged, so a downloaded area still shows when zoomed in past its detail.
 */
import { tileKey } from '../core/offline.js';
import { retriesFor, tileUrl } from '../core/layers.js';
import { cacheEnabled, getTile, saveSeen } from './tile-store.js';

/** How many zoom levels up a missing tile is looked for, offline. */
const PARENT_LEVELS = 8;

/**
 * One tile from the network as a Blob, retried on the source's other subdomains; null on failure.
 * @param {import('../core/layers.js').MapSource} source
 * @param {AbortSignal} [signal]
 */
export async function fetchTileBlob(source, x, y, z, signal) {
  for (let attempt = 0; attempt <= retriesFor(source); attempt++) {
    try {
      const res = await fetch(tileUrl(source, x, y, z, attempt), { mode: 'cors', credentials: 'omit', signal });
      if (!res.ok) continue;
      const blob = await res.blob();
      if (!blob.type.startsWith('image/') || !blob.size) continue;
      return blob;
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }
  return null;
}

/** A kept tile of a shallower zoom, the part over this tile enlarged to a full tile. */
async function fromParent(source, x, y, z, size) {
  for (let d = 1; d <= PARENT_LEVELS && z - d >= 0; d++) {
    const blob = await getTile(tileKey(source.id, z - d, x >> d, y >> d));
    if (!blob) continue;
    const bitmap = await createImageBitmap(blob);
    const part = bitmap.width >> d;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, (x % 2 ** d) * part, (y % 2 ** d) * part, part, part, 0, 0, size, size);
    bitmap.close?.();
    return new Promise((resolve) => canvas.toBlob(resolve));
  }
  return null;
}

/**
 * Fills a Leaflet tile image. `done` is Leaflet's callback.
 * @param {HTMLImageElement} img
 * @param {import('../core/layers.js').MapSource} source
 * @param {{ x: number, y: number, z: number }} coords
 * @param {(err: any, tile: HTMLImageElement) => void} done
 */
export async function loadTile(img, source, { x, y, z }, done) {
  const key = tileKey(source.id, z, x, y);
  const show = (blob) => {
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(url);
      done(null, img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      done(err, img);
    };
    img.src = url;
  };
  const offline = async (err) => {
    const blob = await fromParent(source, x, y, z, 256).catch(() => null);
    if (blob) show(blob);
    else done(err, img);
  };

  const kept = await getTile(key);
  if (kept) return show(kept);
  if (navigator.onLine === false) return offline(new Error('offline'));

  if (cacheEnabled()) {
    const blob = await fetchTileBlob(source, x, y, z);
    if (blob) {
      saveSeen(key, blob);
      return show(blob);
    }
  }
  // A plain image as before: also for a server that answers images without CORS.
  const retries = retriesFor(source);
  let attempt = 0;
  img.onload = () => done(null, img);
  img.onerror = (err) => {
    if (attempt < retries) img.src = tileUrl(source, x, y, z, ++attempt);
    else void offline(err);
  };
  img.src = tileUrl(source, x, y, z);
}
