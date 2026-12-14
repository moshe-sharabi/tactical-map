/**
 * Pure helpers of the Cloudflare Worker, kept apart from the request handler so Node can test them.
 */

/** Pages allowed to call the Worker from a browser. */
export const ALLOWED_ORIGINS = ['https://moshe-sharabi.github.io'];

/** Short-link hosts the resolver accepts as a starting point. */
const SHORT_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.co', 'maps.apple'];

/** Hosts a redirect chain may pass through. Anything else ends the chain. */
const FOLLOW_HOSTS = /(^|\.)(google\.[a-z.]+|goo\.gl|g\.co|maps\.apple|apple\.com)$/;

export const MAX_HOPS = 8;

/** GovMap tile hosting; it serves tiles only when the Referer is the GovMap site. */
export const GOVMAP_UPSTREAM = 'https://basemaps.govmap.gov.il/';
export const GOVMAP_REFERER = 'https://www.govmap.gov.il/';

/** One week: GovMap layers change a few times a year. */
export const TILE_MAX_AGE = 604800;

/**
 * @param {string|null} origin   the Origin header
 * @param {string|null} referer  the Referer header (an <img> tile sends only this)
 * @returns {boolean} false only when the caller names a page that isn't allowed
 */
export function isAllowedCaller(origin, referer) {
  const from = origin && origin !== 'null' ? origin : refererOrigin(referer);
  if (!from) return true;
  return ALLOWED_ORIGINS.includes(from) || isLocal(from);
}

function refererOrigin(referer) {
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

function isLocal(origin) {
  try {
    const { protocol, hostname } = new URL(origin);
    return (protocol === 'http:' || protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  } catch {
    return false;
  }
}

/**
 * @param {string|null} origin
 * @returns {Record<string,string>} the CORS headers for an allowed caller
 */
export function corsHeaders(origin) {
  const allow = origin && isAllowedCaller(origin, null) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/**
 * @param {string} link
 * @returns {URL|null} the link as a URL when it is a short map link the resolver may follow
 */
export function parseShortLink(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!SHORT_HOSTS.includes(host)) return null;
  // goo.gl and g.co shorten everything; only their /maps links are map links.
  if ((host === 'goo.gl' || host === 'g.co') && !url.pathname.startsWith('/maps')) return null;
  url.protocol = 'https:';
  return url;
}

/**
 * The next URL of a redirect chain, or null when the chain should stop.
 * @param {URL} current
 * @param {string|null} location  the Location header of a redirect response
 */
export function nextHop(current, location) {
  if (!location) return null;
  let next;
  try {
    next = new URL(location, current);
  } catch {
    return null;
  }
  if (next.protocol !== 'https:' && next.protocol !== 'http:') return null;
  if (!FOLLOW_HOSTS.test(next.hostname.toLowerCase())) return null;
  next.protocol = 'https:';
  return next;
}

/**
 * Google sends some visitors to a consent page (EU) or a "sorry" page (data-center addresses, such as
 * the Worker's) that carries the real target in `continue`.
 * @param {URL} url
 * @returns {URL} the target behind a consent page, or the URL itself
 */
export function unwrapConsent(url) {
  const wrapper =
    /^consent\.google\./.test(url.hostname) ||
    (/(^|\.)google\./.test(url.hostname) && url.pathname.startsWith('/sorry'));
  if (!wrapper) return url;
  const target = url.searchParams.get('continue');
  if (!target) return url;
  try {
    const next = new URL(target);
    return FOLLOW_HOSTS.test(next.hostname) ? next : url;
  } catch {
    return url;
  }
}

/**
 * @param {URL} url
 * @returns {boolean} true while the URL is still a short link that needs another hop
 */
export function isShortHost(url) {
  return SHORT_HOSTS.includes(url.hostname.toLowerCase());
}

/** A tile path such as `tms/orto2025me_update/15/19590/13341.jpg`. */
const GOVMAP_PATH = /^(tms|cachetiles|backgroundMaps)(\/[A-Za-z0-9_-]+){1,4}\/\d{1,2}\/\d{1,7}\/\d{1,7}\.(png|jpe?g)$/;

/**
 * @param {string} path  the part of the Worker path after `/govmap/`
 * @returns {boolean} true for a tile path of the GovMap tile hosting
 */
export function isGovmapTilePath(path) {
  return GOVMAP_PATH.test(path);
}

/**
 * The "latest aerial" layer: GovMap's newest photo (2026) where it is sharp, the previous one (2025)
 * where 2026 has no tile yet (the far south) or only a blurry stand-in (parts of the north and the
 * western Negev, where the 2026 tile is a fraction of the 2025 tile's size).
 */
export const LATEST_AERIAL_LAYERS = ['tms/orto2026me', 'tms/orto2025me_update'];
const LATEST_PATH = /^latest\/(\d{1,2}\/\d{1,7}\/\d{1,7})\.jpg$/;

/** A 2026 tile smaller than this share of the 2025 tile is a stand-in, not a real photo. */
export const BLURRY_RATIO = 0.4;

/**
 * @param {string} path  the part of the Worker path after `/govmap/`
 * @returns {string[]|null} the tile paths to try, newest first, for a `latest/z/x/y.jpg` path
 */
export function latestTilePaths(path) {
  const m = LATEST_PATH.exec(path);
  return m ? LATEST_AERIAL_LAYERS.map((layer) => `${layer}/${m[1]}.jpg`) : null;
}

/**
 * @param {number} newest  byte size of the newest tile (0 when missing)
 * @param {number} older   byte size of the older tile (0 when missing)
 * @returns {0|1|-1} which tile to serve, or -1 for none
 */
export function pickLatest(newest, older) {
  if (!newest) return older ? 1 : -1;
  return older && newest < older * BLURRY_RATIO ? 1 : 0;
}
