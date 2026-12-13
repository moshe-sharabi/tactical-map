/**
 * Extracts coordinates from map links: Google Maps, Waze, Apple Maps, OpenStreetMap, Bing, Govmap, geo: URIs.
 */
import { decodeGeohash } from '../geo/angles.js';
import { fromItm } from '../geo/itm.js';
import { isValidLatLon } from './bounds.js';

/**
 * @typedef {object} LinkPoint
 * @property {number} lat
 * @property {number} lon
 * @property {string} [name]  place name carried by the link, if any
 *
 * @typedef {object} LinkResult
 * @property {string} provider  human-readable provider name
 * @property {LinkPoint[]} points
 * @property {boolean} [unresolved]  a short link whose target can't be read without following it
 */

/** Short-link hosts that only redirect; resolving them needs a server (CORS). */
const SHORT_LINK_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.co', 'maps.apple'];

const NUM = String.raw`-?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`(${NUM})\s*,\s*\+?(${NUM})`);

function point(lat, lon, name) {
  const p = { lat: Number(lat), lon: Number(lon) };
  if (!isValidLatLon(p)) return null;
  if (name) p.name = name;
  return p;
}

function pairFrom(value, name) {
  const m = value && value.match(new RegExp(`^\\s*${PAIR.source}`));
  return m ? point(m[1], m[2], name) : null;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
}

function google(url) {
  const decoded = safeDecode(url.href);
  const placeName = url.pathname.match(/\/maps\/place\/([^/@]+)/);
  const name = placeName ? safeDecode(placeName[1]).trim() : undefined;

  // Exact place pin: !3d<lat>!4d<lon> (more precise than the @ viewport center).
  const pin = decoded.match(new RegExp(`!3d(${NUM})!4d(${NUM})`));
  if (pin) return [point(pin[1], pin[2], name)];

  // Directions: /maps/dir/<a>/<b>/<c> may hold several coordinate stops.
  if (url.pathname.includes('/maps/dir/')) {
    const stops = safeDecode(url.pathname)
      .split('/')
      .map((segment) => pairFrom(segment))
      .filter(Boolean);
    if (stops.length) return stops;
  }

  for (const key of ['q', 'query', 'll', 'center', 'destination', 'daddr', 'saddr', 'sll', 'origin']) {
    const p = pairFrom(url.searchParams.get(key) || '', name);
    if (p) return [p];
  }

  const search = safeDecode(url.pathname).match(new RegExp(`/maps/(?:search|place)/${PAIR.source}`));
  if (search) return [point(search[1], search[2], name)];

  const at = decoded.match(new RegExp(`@(${NUM}),(${NUM})`));
  if (at) return [point(at[1], at[2], name)];
  return [];
}

function waze(url) {
  const hash = url.pathname.match(/\/ul\/h([0-9a-z]+)/i);
  if (hash) {
    const p = decodeGeohash(hash[1]);
    return p ? [p] : [];
  }
  for (const key of ['ll', 'to', 'from', 'latlng']) {
    const value = (url.searchParams.get(key) || '').replace(/^ll\./, '');
    const p = pairFrom(value);
    if (p) return [p];
  }
  const lat = url.searchParams.get('lat');
  const lon = url.searchParams.get('lon') || url.searchParams.get('lng');
  return lat && lon ? [point(lat, lon)].filter(Boolean) : [];
}

function apple(url) {
  const name = url.searchParams.get('name') || url.searchParams.get('q') || undefined;
  for (const key of ['ll', 'coordinate', 'sll', 'daddr', 'q', 'center']) {
    const p = pairFrom(url.searchParams.get(key) || '', key === 'q' ? undefined : name);
    if (p) return [p];
  }
  return [];
}

function osm(url) {
  const mlat = url.searchParams.get('mlat');
  const mlon = url.searchParams.get('mlon');
  if (mlat && mlon) return [point(mlat, mlon)].filter(Boolean);
  const m = url.hash.match(new RegExp(`map=\\d+(?:\\.\\d+)?/(${NUM})/(${NUM})`));
  return m ? [point(m[1], m[2])].filter(Boolean) : [];
}

function bing(url) {
  const cp = url.searchParams.get('cp');
  const m = cp && cp.match(new RegExp(`(${NUM})~(${NUM})`));
  return m ? [point(m[1], m[2])].filter(Boolean) : [];
}

function govmap(url) {
  const c = url.searchParams.get('c');
  const m = c && c.match(/^(\d{5,6}(?:\.\d+)?),(\d{6}(?:\.\d+)?)$/);
  return m ? [fromItm(Number(m[1]), Number(m[2]))] : [];
}

const PROVIDERS = [
  {
    name: 'Google Maps',
    test: (h, p) => /(^|\.)google\.[a-z.]+$/.test(h) && (p.startsWith('/maps') || h.startsWith('maps.')),
    parse: google,
  },
  { name: 'Waze', test: (h) => /(^|\.)waze\.com$/.test(h), parse: waze },
  { name: 'Apple Maps', test: (h) => h === 'maps.apple.com', parse: apple },
  { name: 'OpenStreetMap', test: (h) => /(^|\.)openstreetmap\.org$/.test(h), parse: osm },
  { name: 'Bing Maps', test: (h, p) => /(^|\.)bing\.com$/.test(h) && p.startsWith('/maps'), parse: bing },
  { name: 'Govmap', test: (h) => /(^|\.)govmap\.gov\.il$/.test(h), parse: govmap },
];

/**
 * @param {string} link  an http(s) URL or a geo: URI
 * @returns {LinkResult | null}  null if the link isn't a map link
 */
export function parseMapLink(link) {
  const geo = link.match(new RegExp(`^geo:(${NUM}),(${NUM})`, 'i'));
  if (geo) {
    const p = point(geo[1], geo[2]);
    return p ? { provider: 'geo', points: [p] } : null;
  }

  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();

  if (SHORT_LINK_HOSTS.some((h) => host === h || host.endsWith('.' + h)) && !/\/ul\/h/i.test(url.pathname)) {
    const isMapShortLink = !['goo.gl', 'g.co'].includes(host) || url.pathname.startsWith('/maps');
    return isMapShortLink ? { provider: host, points: [], unresolved: true } : null;
  }

  for (const provider of PROVIDERS) {
    if (provider.test(host, url.pathname)) {
      return { provider: provider.name, points: provider.parse(url).filter(Boolean) };
    }
  }
  return null;
}
