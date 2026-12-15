/**
 * Draws a map image: tiles of the chosen source, then Bereshit polygons, route, coordinate grid,
 * numbered points with their names and coordinates, a scale bar, a north arrow and a caption strip.
 * The colors are fixed (not the app theme): the image is a document that outlives the screen.
 */
import { retriesFor, tileUrl } from '../core/layers.js';
import { tileKey } from '../core/offline.js';
import { getTile } from './tile-store.js';
import { TILE_SIZE, gridLines, metersPerPixel, niceLength, planSnapshot, toImage } from '../core/snapshot.js';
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
  return Math.min(3, Math.max(1, width / 1400));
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
  for (const line of lines) {
    // Eastings are labeled along the top edge, northings along the left edge.
    const hit = edgeCrossing(line.points, line.axis === 'e' ? 'y' : 'x');
    if (!hit) continue;
    if (line.axis === 'e') {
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
function layerPlan(plan, bounds, layer) {
  const z = Math.min(layer.maxNativeZoom ?? plan.zoom, Math.max(layer.minNativeZoom ?? 0, plan.zoom));
  if (z === plan.zoom) return { ...plan, scale: 1 };
  return { ...planSnapshot(bounds, z), scale: 2 ** (plan.zoom - z) };
}

/**
 * @param {object} job
 * @param {import('../core/layers.js').MapSource} job.source
 * @param {import('../core/layers.js').MapSource[]} job.overlays
 * @param {import('../core/snapshot.js').Plan} job.plan
 * @param {import('../core/snapshot.js').Bounds} job.bounds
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
  const { plan, source, overlays = [] } = job;
  const k = scaleFor(plan.width);
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height + footerHeight(plan.width);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  await Promise.all(
    ['600 13px', '500 12px', '400 12px'].map((f) => document.fonts?.load(`${f} 'Plex Hebrew'`, 'אבג abc')),
  ).catch(() => {});
  await document.fonts?.load("500 12px 'Plex Mono'", '0123').catch(() => {});

  ctx.fillStyle = COLORS.missing;
  ctx.fillRect(0, 0, plan.width, plan.height);

  const layers = [source, ...overlays];
  // Each layer at the zoom it has tiles for: an overlay that stops shallower than the image (labels at
  // 16 under an aerial at 18) is fetched at its deepest zoom and enlarged, as the map on screen does.
  const plans = layers.map((layer) => layerPlan(plan, job.bounds, layer));
  const total = plans.reduce((sum, lp) => sum + lp.tiles.length, 0);
  let done = 0;
  // Fetch everything first, then draw in layer order so overlays always land on top.
  const bitmaps = plans.map((lp) => new Array(lp.tiles.length));
  const tasks = [];
  layers.forEach((layer, li) =>
    plans[li].tiles.forEach((t, ti) =>
      tasks.push(async () => {
        bitmaps[li][ti] = await loadTile(layer, t, plans[li].zoom, job.signal);
      }),
    ),
  );
  const failed = await runAll(tasks, job.signal, () => job.onProgress?.(++done, total));
  ctx.imageSmoothingQuality = 'high';
  layers.forEach((_, li) => {
    const lp = plans[li];
    plans[li].tiles.forEach((t, ti) => {
      const bmp = bitmaps[li][ti];
      if (bmp) {
        ctx.globalAlpha = layers[li].opacity ?? 1;
        if (lp.scale === 1) ctx.drawImage(bmp, t.dx, t.dy);
        else {
          const size = TILE_SIZE * lp.scale;
          ctx.drawImage(
            bmp,
            (t.dx + lp.left) * lp.scale - plan.left,
            (t.dy + lp.top) * lp.scale - plan.top,
            size,
            size,
          );
        }
        ctx.globalAlpha = 1;
        bmp.close?.();
      }
    });
  });

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawPolygons(ctx, plan, job.polygons || [], k);
  if (job.grid) drawGrid(ctx, plan, job.bounds, job.grid, k);
  if (job.route) drawRoute(ctx, plan, job.points, k);
  drawTracks(ctx, plan, job.routes || [], k);
  drawPoints(ctx, plan, job.points, job.describe, k);
  drawScaleAndNorth(ctx, plan, (job.bounds.north + job.bounds.south) / 2, k);
  const attribution = [...new Set(layers.map((l) => l.attribution))].join(' · ');
  drawFooter(ctx, plan, { ...job.caption, attribution }, k);
  return { canvas, failed, total };
}

/** @returns {Promise<Blob>} */
export function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), type, quality),
  );
}
