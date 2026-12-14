/**
 * Cloudflare Worker for the tactical map (free plan).
 *
 *   GET /resolve?url=<short link>  → { url } the full map link behind a maps.app.goo.gl-style short link
 *   GET /govmap/<tile path>        → a GovMap tile, fetched with the Referer the tile hosting requires
 *   GET /govmap/latest/z/x/y.jpg   → the newest sharp GovMap aerial tile (2026, else 2025)
 */
import {
  GOVMAP_REFERER,
  GOVMAP_UPSTREAM,
  MAX_HOPS,
  TILE_MAX_AGE,
  corsHeaders,
  isAllowedCaller,
  isGovmapTilePath,
  isShortHost,
  latestTilePaths,
  nextHop,
  parseShortLink,
  pickLatest,
  unwrapConsent,
} from './lib.js';

const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET' && request.method !== 'HEAD') return text('Method not allowed', 405, cors);
    if (!isAllowedCaller(origin, request.headers.get('Referer'))) return text('Forbidden', 403, cors);

    if (url.pathname === '/resolve') return resolve(url.searchParams.get('url') || '', cors);
    if (url.pathname.startsWith('/govmap/')) return govmapTile(url.pathname.slice('/govmap/'.length), cors);
    return text('Not found', 404, cors);
  },
};

function text(body, status, headers) {
  return new Response(body, { status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}

async function resolve(link, cors) {
  let current = parseShortLink(link);
  if (!current) return json({ error: 'not-a-short-link' }, 400, cors);

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const res = await fetch(current.toString(), {
      redirect: 'manual',
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'he,en;q=0.8' },
    });
    const next = res.status >= 300 && res.status < 400 ? nextHop(current, res.headers.get('Location')) : null;
    if (!next) break;
    current = unwrapConsent(next);
    // The full link is reached: fetching it would only meet Google's bot checks.
    if (!isShortHost(current)) break;
  }
  if (isShortHost(current)) return json({ error: 'unresolved' }, 502, cors);
  return json({ url: current.toString() }, 200, cors);
}

/** @returns {Promise<{ body: ArrayBuffer|null, type: string|null }>} */
async function fetchGovmap(path) {
  const upstream = await fetch(GOVMAP_UPSTREAM + path, {
    headers: { Referer: GOVMAP_REFERER, 'User-Agent': BROWSER_UA },
    cf: { cacheTtl: TILE_MAX_AGE, cacheEverything: true },
  });
  const body = upstream.ok ? await upstream.arrayBuffer() : null;
  // GovMap answers "no tile here" with 403 or an empty 200.
  return { body: body && body.byteLength ? body : null, type: upstream.headers.get('Content-Type') };
}

async function govmapTile(path, cors) {
  const latest = latestTilePaths(path);
  if (!latest && !isGovmapTilePath(path)) return text('Not found', 404, cors);
  let tile;
  if (latest) {
    const [newest, older] = await Promise.all(latest.map(fetchGovmap));
    const pick = pickLatest(newest.body?.byteLength || 0, older.body?.byteLength || 0);
    tile = pick === 0 ? newest : pick === 1 ? older : { body: null };
  } else tile = await fetchGovmap(path);
  if (!tile.body) {
    return new Response(null, { status: 404, headers: { ...cors, 'Cache-Control': 'public, max-age=86400' } });
  }
  return new Response(tile.body, {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': tile.type || (path.endsWith('.png') ? 'image/png' : 'image/jpeg'),
      'Cache-Control': `public, max-age=${TILE_MAX_AGE}`,
    },
  });
}
