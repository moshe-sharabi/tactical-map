/**
 * Draws a map image: tiles of the chosen source, then Bereshit polygons, route, coordinate grid,
 * numbered points with their names and coordinates, a scale bar, a north arrow and a caption strip.
 * The colors are fixed (not the app theme): the image is a document that outlives the screen.
 */
import { retriesFor, tileUrl } from '../core/layers.js';
import { tileKey } from '../core/offline.js';
import { getTile } from './tile-store.js';
import { createJpegEncoder } from '../core/jpeg.js';
import { rotate, viewExtent } from '../core/rotation.js';
import {
  TILE_SIZE,
  gridLines,
  metersPerPixel,
  niceLength,
  planSnapshot,
  tileExtent,
  toImage,
} from '../core/snapshot.js';
import { formatDistance } from '../geo/measure.js';
import { arrowsAlong, routeColor, routeLength } from '../core/route.js';
import { getLang } from '../i18n/i18n.js';

/** Text in the image runs right-to-left in Hebrew and left-to-right in English. */
const textDir = () => (getLang() === 'he' ? 'rtl' : 'ltr');

const COLORS = {
  signal: '#e2520c',
  onSignal: '#ffffff',
  ink: '#0f1215',
  ink2: '#4a535c',
  paper: '#ffffff',
  overlay: '#0a7ea8',
  missing: '#d9dcdf',
};
const SANS = "'Plex Hebrew', system-ui, sans-serif";
const MONO = "'Plex Mono', 'Plex Hebrew', ui-monospace, monospace";
const CONCURRENCY = 6;

/** Text and marks grow with the image so a wide print stays readable. */
export function scaleFor(width) {
  // Past what a canvas holds (8,192 pixels) they keep growing, or they'd be lost in the full picture.
  return width > 8192 ? width / 2000 : Math.min(3, Math.max(1, width / 1400));
}

export function footerHeight(width) {
  return Math.round(64 * scaleFor(width));
}

async function fetchTile(url, signal) {
  const res = await fetch(url, { mode: 'cors', signal, credentials: 'omit' });
  if (!res.ok) throw new Error(String(res.status));
  const type = res.headers.get('content-type') || '';
  if (!type.startsWith('image/')) throw new Error(type);
  return createImageBitmap(await res.blob());
}

/**
 * One tile: a kept one (downloaded area or seen on the map) when there is, so the image also works
 * offline; else from the network, retried on the source's other subdomains: a single busy server
 * should not leave a hole.
 */
async function loadTile(source, t, z, signal) {
  const kept = await getTile(tileKey(source.id, z, t.x, t.y));
  if (kept) return createImageBitmap(kept);
  let lastError;
  for (let attempt = 0; attempt <= retriesFor(source); attempt++) {
    try {
      return await fetchTile(tileUrl(source, t.x, t.y, z, attempt), signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

/** Runs tasks with a concurrency limit; resolves with the count of failures. */
async function runAll(tasks, signal, onDone) {
  let next = 0;
  let failed = 0;
  async function worker() {
    while (next < tasks.length) {
      if (signal?.aborted) return;
      const task = tasks[next++];
      try {
        await task();
      } catch (err) {
        if (signal?.aborted) return;
        failed++;
        void err;
      }
      onDone();
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return failed;
}

function haloText(ctx, text, x, y, halo) {
  ctx.lineJoin = 'round';
  ctx.lineWidth = halo;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

function polyline(ctx, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
}

/** Where a sampled grid line crosses x = 0 or y = 0, if it does. */
function edgeCrossing(points, axis) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const av = axis === 'x' ? a.x : a.y;
    const bv = axis === 'x' ? b.x : b.y;
    if ((av <= 0 && bv >= 0) || (av >= 0 && bv <= 0)) {
      const t = av === bv ? 0 : -av / (bv - av);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
  }
  return null;
}

function drawGrid(ctx, plan, bounds, system, k) {
  const { lines } = gridLines(plan, bounds, system);
  ctx.save();
  for (const line of lines) {
    polyline(ctx, line.points);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 3 * k;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.2 * k;
    ctx.stroke();
  }
  ctx.font = `600 ${12 * k}px ${MONO}`;
  ctx.fillStyle = COLORS.ink;
  ctx.direction = 'ltr';
  // Eastings are labeled along the top edge, northings along the left edge; the other way round on an
  // image turned sideways.
  const sideways = Math.abs(Math.sin(((plan.turn?.bearing ?? 0) * Math.PI) / 180)) > Math.SQRT1_2;
  for (const line of lines) {
    const onTop = (line.axis === 'e') !== sideways;
    const hit = edgeCrossing(line.points, onTop ? 'y' : 'x');
    if (!hit) continue;
    if (onTop) {
      if (hit.x < 16 * k || hit.x > plan.width - 16 * k) continue;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      haloText(ctx, line.label, hit.x, 4 * k, 4 * k);
    } else {
      // Keep clear of the north arrow (top) and the scale bar (bottom left).
      if (hit.y < 24 * k || hit.y > plan.height - 48 * k) continue;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      haloText(ctx, line.label, 4 * k, hit.y, 4 * k);
    }
  }
  ctx.restore();
}

function drawPolygons(ctx, plan, polygons, k) {
  ctx.save();
  for (const poly of polygons) {
    const pts = poly.coordinates.map(([lon, lat]) => toImage(plan, lat, lon));
    polyline(ctx, pts);
    ctx.closePath();
    ctx.fillStyle = 'rgba(10,126,168,0.10)';
    ctx.fill();
    ctx.strokeStyle = COLORS.overlay;
    ctx.lineWidth = 2 * k;
    ctx.stroke();
  }
  ctx.restore();
}

function drawRoute(ctx, plan, points, k) {
  if (points.length < 2) return;
  const pts = points.map((p) => toImage(plan, p.lat, p.lon));
  ctx.save();
  ctx.setLineDash([8 * k, 6 * k]);
  polyline(ctx, pts);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 4 * k;
  ctx.stroke();
  polyline(ctx, pts);
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 2 * k;
  ctx.stroke();
  ctx.restore();
}

/** Drawn routes: a solid line on a white casing, and the name with the length at the end. */
/** A direction arrow like the map's: a notched triangle with a white edge. */
function drawArrow(ctx, a, color, k) {
  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.rotate((a.angle * Math.PI) / 180);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.moveTo(-5, -6);
  ctx.lineTo(6, 0);
  ctx.lineTo(-5, 6);
  ctx.lineTo(-2, 0);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawTracks(ctx, plan, routes, k) {
  for (const r of routes) {
    const pts = r.coords.map(([lat, lon]) => toImage(plan, lat, lon));
    ctx.save();
    polyline(ctx, pts);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 7 * k;
    ctx.stroke();
    polyline(ctx, pts);
    ctx.strokeStyle = routeColor(r);
    ctx.lineWidth = 4 * k;
    ctx.stroke();
    if (r.directed) for (const a of arrowsAlong(pts, 110 * k)) drawArrow(ctx, a, routeColor(r), 1.35 * k);
    ctx.restore();

    const end = pts.at(-1);
    if (end.x < 0 || end.y < 0 || end.x > plan.width || end.y > plan.height) continue;
    const text = `${r.name} · ${formatDistance(routeLength(r.coords))}`;
    ctx.font = `600 ${12 * k}px ${SANS}`;
    const pad = 5 * k;
    const w = ctx.measureText(text).width + pad * 2;
    const h = 22 * k;
    let x = end.x + 8 * k;
    if (x + w > plan.width - 2) x = end.x - 8 * k - w;
    const y = Math.min(Math.max(end.y - h / 2, 2), plan.height - h - 2);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    roundRect(ctx, x, y, w, h, 3 * k);
    ctx.fill();
    ctx.strokeStyle = routeColor(r);
    ctx.lineWidth = 1.5 * k;
    ctx.stroke();
    ctx.fillStyle = COLORS.ink;
    ctx.textBaseline = 'middle';
    ctx.direction = textDir();
    ctx.textAlign = 'right';
    ctx.fillText(text, x + w - pad, y + h / 2);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
}

function drawPoints(ctx, plan, points, describe, k) {
  const r = 13 * k;
  const labels = [];
  for (const p of points) {
    const at = toImage(plan, p.lat, p.lon);
    if (at.x < -r || at.y < -r || at.x > plan.width + r || at.y > plan.height + r) continue;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 3 * k;
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.signal;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    ctx.lineWidth = 2 * k;
    ctx.strokeStyle = COLORS.paper;
    ctx.stroke();
    ctx.fillStyle = COLORS.onSignal;
    ctx.font = `600 ${12 * k}px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'ltr';
    ctx.fillText(String(p.index), at.x, at.y + 0.5 * k);
    labels.push({ p, at });
  }

  // Name and coordinate in a paper box beside the pin; flipped to the other side near the edge.
  for (const { p, at } of labels) {
    const name = p.name;
    const value = describe(p);
    ctx.font = `600 ${13 * k}px ${SANS}`;
    const nameW = ctx.measureText(name).width;
    ctx.font = `500 ${12 * k}px ${MONO}`;
    const valueW = ctx.measureText(value).width;
    const pad = 6 * k;
    const w = Math.max(nameW, valueW) + pad * 2;
    const h = 38 * k;
    const gap = r + 5 * k;
    let x = at.x + gap;
    if (x + w > plan.width - 2) x = at.x - gap - w;
    const y = Math.min(Math.max(at.y - h / 2, 2), plan.height - h - 2);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    roundRect(ctx, x, y, w, h, 3 * k);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = COLORS.ink;
    ctx.textBaseline = 'top';
    ctx.font = `600 ${13 * k}px ${SANS}`;
    ctx.direction = textDir();
    ctx.textAlign = 'right';
    ctx.fillText(name, x + w - pad, y + 4 * k);
    ctx.font = `500 ${12 * k}px ${MONO}`;
    ctx.direction = 'ltr';
    ctx.textAlign = 'right';
    ctx.fillStyle = COLORS.ink2;
    ctx.fillText(value, x + w - pad, y + 21 * k);
  }
}

function drawScaleAndNorth(ctx, plan, lat, k) {
  // Scale bar, bottom left of the map area.
  const mpp = metersPerPixel(lat, plan.zoom);
  const meters = niceLength(mpp * Math.min(plan.width * 0.25, 260 * k));
  const px = meters / mpp;
  const x = 12 * k;
  const y = plan.height - 14 * k;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  roundRect(ctx, x - 6 * k, y - 24 * k, px + 12 * k, 32 * k, 3 * k);
  ctx.fill();
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(x, y - 3 * k, px / 2, 5 * k);
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 1.2 * k;
  ctx.strokeRect(x, y - 3 * k, px, 5 * k);
  ctx.font = `500 ${11 * k}px ${SANS}`;
  ctx.direction = textDir();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(formatDistance(meters), x + px / 2, y - 6 * k);

  // North arrow, top right.
  const cx = plan.width - 24 * k;
  const cy = 30 * k;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.beginPath();
  ctx.arc(cx, cy, 16 * k, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(cx, cy);
  ctx.rotate((-(plan.turn?.bearing ?? 0) * Math.PI) / 180);
  ctx.translate(-cx, -cy);
  ctx.fillStyle = COLORS.ink;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 11 * k);
  ctx.lineTo(cx + 6 * k, cy + 7 * k);
  ctx.lineTo(cx, cy + 3 * k);
  ctx.lineTo(cx - 6 * k, cy + 7 * k);
  ctx.closePath();
  ctx.fill();
  ctx.font = `600 ${9 * k}px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.direction = 'ltr';
  ctx.fillText('N', cx, cy + 8 * k);
  ctx.restore();
}

function drawFooter(ctx, plan, info, k) {
  const top = plan.height;
  const h = footerHeight(plan.width);
  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, top, plan.width, h);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(0, top, plan.width, 1);
  const pad = 12 * k;
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = COLORS.ink;
  ctx.font = `600 ${14 * k}px ${SANS}`;
  ctx.direction = textDir();
  ctx.textAlign = 'right';
  ctx.fillText(info.title, plan.width - pad, top + 24 * k);
  ctx.fillStyle = COLORS.ink2;
  ctx.font = `400 ${12 * k}px ${SANS}`;
  ctx.fillText(info.corners, plan.width - pad, top + 46 * k);

  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink2;
  ctx.font = `400 ${12 * k}px ${SANS}`;
  ctx.fillText(info.date, pad, top + 24 * k);
  ctx.fillText(info.attribution, pad, top + 46 * k);
}

/**
 * The tiles of one layer for an image: at the image's zoom, or at the nearest zoom the layer has
 * (clamped to its shallowest and deepest), with the scale to draw them at.
 */
function layerPlan(plan, area, layer) {
  const z = Math.min(layer.maxNativeZoom ?? plan.zoom, Math.max(layer.minNativeZoom ?? 0, plan.zoom));
  if (z === plan.zoom) return { ...plan, scale: 1 };
  return { ...planSnapshot(area, z), scale: 2 ** (plan.zoom - z) };
}

/** Draws a layer's tile in the north-up box of the image, moved by (-ox, -oy). */
function drawTile(ctx, plan, lp, tile, bmp, ox = 0, oy = 0) {
  if (lp.scale === 1) ctx.drawImage(bmp, tile.dx + lp.left - plan.left - ox, tile.dy + lp.top - plan.top - oy);
  else {
    const size = TILE_SIZE * lp.scale;
    ctx.drawImage(
      bmp,
      (tile.dx + lp.left) * lp.scale - plan.left - ox,
      (tile.dy + lp.top) * lp.scale - plan.top - oy,
      size,
      size,
    );
  }
}

/** Blocks a turned image is painted in. */
const BLOCK = 1024;

/**
 * Paints the tiles of a part of the image. On a turned image they are first laid north-up, edge to
 * edge, and turned as one picture: turned one by one, their edges would show as hairlines.
 * @param {CanvasRenderingContext2D} ctx  drawing in the image's coordinates
 * @param {any} plan
 * @param {Array<{ lp: any, opacity: number, tiles: Array<{ tile: any, bmp: ImageBitmap }> }>} layers
 * @param {{ x: number, y: number, w: number, h: number }} part
 */
function paintTiles(ctx, plan, layers, part) {
  const paint = (target, ox, oy) => {
    target.imageSmoothingQuality = 'high';
    for (const { lp, opacity, tiles } of layers) {
      target.globalAlpha = opacity;
      for (const { tile, bmp } of tiles) drawTile(target, plan, lp, tile, bmp, ox, oy);
    }
    target.globalAlpha = 1;
  };
  if (!plan.turn) return paint(ctx, 0, 0);

  const { bearing, x: cx, y: cy } = plan.turn;
  const middle = rotate({ x: part.x + part.w / 2 - plan.width / 2, y: part.y + part.h / 2 - plan.height / 2 }, bearing);
  const box = viewExtent({ x: part.w, y: part.h }, bearing);
  const laid = document.createElement('canvas');
  laid.width = Math.ceil(box.x) + 6;
  laid.height = Math.ceil(box.y) + 6;
  const ox = Math.floor(cx + middle.x - laid.width / 2);
  const oy = Math.floor(cy + middle.y - laid.height / 2);
  const flat = laid.getContext('2d');
  flat.fillStyle = COLORS.missing;
  flat.fillRect(0, 0, laid.width, laid.height);
  paint(flat, ox, oy);
  ctx.save();
  ctx.beginPath();
  ctx.rect(part.x, part.y, part.w, part.h);
  ctx.clip();
  ctx.translate(plan.width / 2, plan.height / 2);
  ctx.rotate((-bearing * Math.PI) / 180);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(laid, ox - cx, oy - cy);
  ctx.restore();
  laid.width = 0;
}

/** What goes over the tiles, and the caption strip. */
function drawMarks(ctx, job, k) {
  const { plan } = job;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawPolygons(ctx, plan, job.polygons || [], k);
  if (job.grid) drawGrid(ctx, plan, job.bounds, job.grid, k);
  if (job.route) drawRoute(ctx, plan, job.points, k);
  drawTracks(ctx, plan, job.routes || [], k);
  drawPoints(ctx, plan, job.points, job.describe, k);
  drawScaleAndNorth(ctx, plan, (job.bounds.north + job.bounds.south) / 2, k);
  const attribution = [...new Set([job.source, ...(job.overlays || [])].map((l) => l.attribution))].join(' · ');
  drawFooter(ctx, plan, { ...job.caption, attribution }, k);
}

async function loadFonts() {
  await Promise.all(
    ['600 13px', '500 12px', '400 12px'].map((f) => document.fonts?.load(`${f} 'Plex Hebrew'`, 'אבג abc')),
  ).catch(() => {});
  await document.fonts?.load("500 12px 'Plex Mono'", '0123').catch(() => {});
}

/**
 * Every tile of an image, by layer. Each layer is at the zoom it has tiles for: an overlay that stops
 * shallower than the image (labels at 16 under an aerial at 18) is fetched at its deepest zoom and
 * enlarged, as the map on screen does.
 */
function planTiles(job) {
  const { plan, source, overlays = [] } = job;
  const layers = [source, ...overlays].map((layer) => ({
    layer,
    lp: layerPlan(plan, job.area ?? job.bounds, layer),
    opacity: layer.opacity ?? 1,
  }));
  const all = layers.flatMap((l) => l.lp.tiles.map((tile) => ({ l, tile, bmp: null })));
  return { layers, all };
}

/** The loaded tiles of each layer, in layer order so overlays land on top. */
const loaded = (layers, list) => layers.map((l) => ({ ...l, tiles: list.filter((t) => t.l === l && t.bmp) }));

/**
 * @param {object} job
 * @param {import('../core/layers.js').MapSource} job.source
 * @param {import('../core/layers.js').MapSource[]} job.overlays
 * @param {import('../core/snapshot.js').Plan} job.plan
 * @param {import('../core/snapshot.js').Bounds} job.bounds  the north-up bounds of the image
 * @param {import('../core/snapshot.js').Bounds | import('../core/snapshot.js').Frame} [job.area]  what the
 *   plan was made of, when it isn't `bounds` (a turned image)
 * @param {Array<{index: number, name: string, lat: number, lon: number}>} job.points
 * @param {Array<{coordinates: Array<[number, number]>}>} job.polygons
 * @param {boolean} job.route  a line between the points, in order
 * @param {Array<{name: string, coords: Array<[number, number]>}>} [job.routes]  drawn routes
 * @param {'utm'|'itm'|null} job.grid
 * @param {(p: {lat: number, lon: number}) => string} job.describe  coordinate text for a point
 * @param {{ title: string, corners: string, date: string }} job.caption
 * @param {AbortSignal} [job.signal]
 * @param {(done: number, total: number) => void} [job.onProgress]
 * @returns {Promise<{ canvas: HTMLCanvasElement, failed: number, total: number }>}
 */
export async function renderSnapshot(job) {
  const { plan } = job;
  const k = scaleFor(plan.width);
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height + footerHeight(plan.width);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  await loadFonts();

  ctx.fillStyle = COLORS.missing;
  ctx.fillRect(0, 0, plan.width, plan.height);

  const { layers, all } = planTiles(job);
  let done = 0;
  const failed = await runAll(
    all.map((t) => async () => {
      t.bmp = await loadTile(t.l.layer, t.tile, t.l.lp.zoom, job.signal);
    }),
    job.signal,
    () => job.onProgress?.(++done, all.length),
  );
  const painted = loaded(layers, all);
  const step = plan.turn ? BLOCK : Infinity;
  for (let y = 0; y < plan.height; y += step)
    for (let x = 0; x < plan.width; x += step)
      paintTiles(ctx, plan, painted, {
        x,
        y,
        w: Math.min(step, plan.width - x),
        h: Math.min(step, plan.height - y),
      });
  for (const t of all) t.bmp?.close?.();

  drawMarks(ctx, job, k);
  return { canvas, failed, total: all.length };
}

/** Rows of a large image drawn at a time (a multiple of 16, for the encoder), and the width of a part. */
const STRIP = 256;
const PART = 2048;

/** Lets the page breathe. Not a timer: those slow to one a second in a background tab. */
const breathe = () =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve(undefined);
    };
    port2.postMessage(0);
  });

/**
 * A map image of any size, as a JPEG: drawn and written strip by strip, so neither the canvas limits
 * nor the memory of a phone hold it back. Tiles load as their strip comes and are let go after it.
 * @param {Parameters<typeof renderSnapshot>[0]} job
 * @returns {Promise<{ blob: Blob, failed: number, total: number }>}
 */
export async function renderLargeSnapshot(job) {
  const { plan } = job;
  const k = scaleFor(plan.width);
  const height = plan.height + footerHeight(plan.width);
  const encoder = createJpegEncoder(plan.width, height, 90);
  const canvas = document.createElement('canvas');
  canvas.width = PART;
  canvas.height = STRIP;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas');
  await loadFonts();

  const { layers, all } = planTiles(job);
  for (const t of all) {
    // The rows (and columns) of the image the tile is on, in the image's own pixels.
    const { lp } = t.l;
    const r = tileExtent(lp, t.tile);
    // An unturned layer's own plan starts at a slightly different pixel once enlarged; allow for it.
    t.rows = [r.y0 * lp.scale - lp.scale - 4, r.y1 * lp.scale + lp.scale + 4];
    t.cols = [r.x0 * lp.scale - lp.scale - 4, r.x1 * lp.scale + lp.scale + 4];
  }
  const waiting = [...all].sort((a, b) => a.rows[0] - b.rows[0]);
  let live = [];
  let done = 0;
  let failed = 0;
  /** @type {Blob[]} */
  const parts = [];
  const strip = new Uint8ClampedArray(plan.width * STRIP * 4);

  try {
    for (let y = 0; y < height; y += STRIP) {
      const rows = Math.min(STRIP, height - y);
      const next = [];
      while (waiting.length && waiting[0].rows[0] < y + rows) next.push(waiting.shift());
      live.push(...next);
      failed += await runAll(
        next.map((t) => async () => {
          t.bmp = await loadTile(t.l.layer, t.tile, t.l.lp.zoom, job.signal);
        }),
        job.signal,
        () => job.onProgress?.(++done, all.length),
      );

      for (let x = 0; x < plan.width; x += PART) {
        const w = Math.min(PART, plan.width - x);
        const mapRows = Math.min(rows, plan.height - y);
        ctx.save();
        ctx.translate(-x, -y);
        ctx.fillStyle = COLORS.missing;
        ctx.fillRect(x, y, w, rows);
        const here = live.filter((t) => t.cols[0] < x + w && t.cols[1] > x);
        if (mapRows > 0) paintTiles(ctx, plan, loaded(layers, here), { x, y, w, h: mapRows });
        drawMarks(ctx, job, k);
        ctx.restore();
        const { data } = ctx.getImageData(0, 0, w, rows);
        for (let r = 0; r < rows; r++) strip.set(data.subarray(r * w * 4, (r + 1) * w * 4), (r * plan.width + x) * 4);
      }
      live = live.filter((t) => {
        if (t.rows[1] > y + rows) return true;
        t.bmp?.close?.();
        return false;
      });
      // A few rows at a time, so that the page doesn't freeze.
      for (let r = 0; r < rows; r += 64) {
        const n = Math.min(64, rows - r);
        parts.push(new Blob([encoder.add(strip.subarray(r * plan.width * 4, (r + n) * plan.width * 4), n)]));
        await breathe();
        if (job.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      }
    }
  } finally {
    for (const t of all) t.bmp?.close?.();
    canvas.width = 0;
  }
  parts.push(new Blob([encoder.finish()]));
  return { blob: new Blob(parts, { type: 'image/jpeg' }), failed, total: all.length };
}

/** @returns {Promise<Blob>} */
export function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), type, quality),
  );
}
