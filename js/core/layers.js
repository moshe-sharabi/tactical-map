/**
 * Map sources. DOM-free so both the Leaflet map and the image export build tile URLs the same way.
 *
 * Only sources that load from a page on another origin are listed: each was checked to answer a
 * request from github.io with the tile and `Access-Control-Allow-Origin` (needed to draw it into an
 * image). Govmap's newer basemaps (basemaps.govmap.gov.il: recent aerials, 1:25,000 topo, historic
 * maps) answer with an empty tile unless the Referer is govmap.gov.il, which a web page cannot set.
 */

/**
 * @typedef {object} MapSource
 * @property {string} id
 * @property {string} name          Hebrew display name
 * @property {string} provider
 * @property {'main'|'more'} group  'main' is shown first; 'more' sits behind "more maps"
 * @property {'xyz'|'quadkey'} scheme
 * @property {string} url           template with {x} {y} {z} or {q}, and {s} for subdomains
 * @property {string} [subdomains]
 * @property {number} maxNativeZoom deepest zoom with real tiles across Israel (checked per source: deeper
 *   requests return a placeholder or an error); the map enlarges these tiles beyond it
 * @property {number} [minZoom]
 * @property {string} attribution
 * @property {boolean} [imagery]    photo tiles: exported as JPEG
 * @property {string} [note]        short hint shown in the menu
 * @property {[number, number]} [bytesPerPixel] exported file size per pixel, open country to dense city;
 *   measured on renders of each source (defaults below)
 */

/** Measured on exports: JPEG imagery 0.3-0.6 bytes per pixel; PNG maps vary more with detail. */
export const DEFAULT_BYTES_PER_PIXEL = { imagery: [0.3, 0.6], map: [0.12, 0.7] };

/** @type {MapSource[]} */
export const BASE_SOURCES = [
  {
    id: 'google',
    name: 'לוויין',
    provider: 'Google',
    group: 'main',
    scheme: 'xyz',
    url: 'https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    subdomains: '0123',
    maxNativeZoom: 20,
    attribution: '© Google',
    imagery: true,
  },
  {
    id: 'google-hybrid',
    name: 'לוויין עם שמות',
    provider: 'Google',
    group: 'main',
    scheme: 'xyz',
    url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=iw',
    subdomains: '0123',
    maxNativeZoom: 20,
    attribution: '© Google',
    imagery: true,
  },
  {
    id: 'bing',
    name: 'לוויין',
    provider: 'Bing',
    group: 'main',
    scheme: 'quadkey',
    url: 'https://ecn.t{s}.tiles.virtualearth.net/tiles/a{q}.jpeg?g=129',
    subdomains: '0123',
    maxNativeZoom: 19,
    attribution: '© Microsoft',
    imagery: true,
  },
  {
    id: 'esri',
    name: 'לוויין',
    provider: 'Esri',
    group: 'main',
    scheme: 'xyz',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 18,
    attribution: '© Esri, Maxar, Earthstar Geographics',
    imagery: true,
    note: 'צילום ממועד אחר, טוב להשוואה',
  },
  {
    id: 'govmap',
    name: 'מפת רחובות',
    provider: 'Govmap',
    group: 'main',
    scheme: 'xyz',
    url: 'https://cdnil.govmap.gov.il/xyz/heb/{z}/{x}/{y}.png',
    maxNativeZoom: 15,
    bytesPerPixel: [0.15, 1.1],
    attribution: '© המרכז למיפוי ישראל',
  },
  {
    id: 'topo',
    name: 'טופוגרפית',
    provider: 'OpenTopoMap',
    group: 'main',
    scheme: 'xyz',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: 'abc',
    maxNativeZoom: 17,
    bytesPerPixel: [0.8, 1.7],
    attribution: '© OpenStreetMap, SRTM · © OpenTopoMap (CC-BY-SA)',
    note: 'קווי גובה',
  },
  {
    id: 'google-map',
    name: 'מפה',
    provider: 'Google',
    group: 'more',
    scheme: 'xyz',
    url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=iw',
    subdomains: '0123',
    maxNativeZoom: 20,
    attribution: '© Google',
  },
  {
    id: 'google-terrain',
    name: 'תבליט',
    provider: 'Google',
    group: 'more',
    scheme: 'xyz',
    url: 'https://mt{s}.google.com/vt/lyrs=p&x={x}&y={y}&z={z}&hl=iw',
    subdomains: '0123',
    maxNativeZoom: 18,
    attribution: '© Google',
    note: 'הצללה וקווי גובה',
  },
  {
    id: 'bing-hybrid',
    name: 'לוויין עם שמות',
    provider: 'Bing',
    group: 'more',
    scheme: 'quadkey',
    url: 'https://ecn.t{s}.tiles.virtualearth.net/tiles/h{q}.jpeg?g=129&mkt=he-IL',
    subdomains: '0123',
    maxNativeZoom: 19,
    attribution: '© Microsoft',
    imagery: true,
  },
  {
    id: 'roads',
    name: 'כבישים',
    provider: 'Bing',
    group: 'more',
    scheme: 'quadkey',
    url: 'https://ecn.t{s}.tiles.virtualearth.net/tiles/r{q}.png?g=129&mkt=he-IL',
    subdomains: '0123',
    maxNativeZoom: 19,
    attribution: '© Microsoft',
  },
  {
    id: 'esri-topo',
    name: 'טופוגרפית',
    provider: 'Esri',
    group: 'more',
    scheme: 'xyz',
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 16,
    attribution: '© Esri',
  },
  {
    id: 'osm',
    name: 'OpenStreetMap',
    provider: 'OSM',
    group: 'more',
    scheme: 'xyz',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxNativeZoom: 19,
    bytesPerPixel: [0.3, 1.5],
    attribution: '© OpenStreetMap',
    note: 'שבילים ודרכי עפר',
  },
];

/** Transparent layers drawn over the base map. */
export const OVERLAY_SOURCES = [
  {
    id: 'hiking',
    name: 'שבילי הליכה מסומנים',
    provider: 'Waymarked Trails',
    group: 'main',
    scheme: 'xyz',
    url: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png',
    maxNativeZoom: 18,
    minZoom: 5,
    attribution: '© waymarkedtrails.org, OpenStreetMap (CC-BY-SA)',
  },
  {
    id: 'mtb',
    name: 'שבילי אופניים',
    provider: 'Waymarked Trails',
    group: 'more',
    scheme: 'xyz',
    url: 'https://tile.waymarkedtrails.org/mtb/{z}/{x}/{y}.png',
    maxNativeZoom: 18,
    minZoom: 5,
    attribution: '© waymarkedtrails.org, OpenStreetMap (CC-BY-SA)',
  },
];

export const DEFAULT_BASE = 'google';

/** Levels of digital zoom (enlarged tiles) allowed past a source's deepest real tiles. */
export const DIGITAL_ZOOM = 2;
export const MAX_MAP_ZOOM = 21;

/** Deepest zoom the map allows on a source: its real tiles plus a little digital zoom. */
export function maxZoomFor(source) {
  return Math.min(source.maxNativeZoom + DIGITAL_ZOOM, MAX_MAP_ZOOM);
}

/** @param {string} id */
export function getBase(id) {
  return BASE_SOURCES.find((s) => s.id === id) || BASE_SOURCES[0];
}

/** @param {string} id */
export function getOverlay(id) {
  return OVERLAY_SOURCES.find((s) => s.id === id) || null;
}

/** Bing tile address: one base-4 digit per zoom level. */
export function quadkey(x, y, z) {
  let key = '';
  for (let i = z; i > 0; i--) {
    const mask = 1 << (i - 1);
    key += ((x & mask) !== 0 ? 1 : 0) + ((y & mask) !== 0 ? 2 : 0);
  }
  return key;
}

/**
 * @param {MapSource} source
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} [attempt=0]  retry number: each retry moves to the next subdomain
 */
export function tileUrl(source, x, y, z, attempt = 0) {
  const subs = source.subdomains || '';
  const s = subs ? subs[(Math.abs(x + y) + attempt) % subs.length] : '';
  const vars = { x, y, z, s, q: source.scheme === 'quadkey' ? quadkey(x, y, z) : '' };
  return source.url.replace(/\{([xyzsq])\}/g, (_, k) => String(vars[k]));
}

/** Estimated export file size range in bytes for an image of width × height. */
export function estimateBytes(source, width, height) {
  const [lo, hi] = source.bytesPerPixel || DEFAULT_BYTES_PER_PIXEL[source.imagery ? 'imagery' : 'map'];
  return [width * height * lo, width * height * hi];
}

/** Wraps text in a left-to-right isolate (LRI … PDI) for use inside Hebrew text. */
export const LTR = (text) => `\u2066${text}\u2069`;

/** "כ-1.2–2.3 MB" */
export function formatSizeRange([lo, hi]) {
  const mb = (b) => b / 1e6;
  const fmt = (v) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
  if (mb(hi) < 0.1) return 'פחות מ-0.1 MB';
  const a = fmt(mb(lo));
  const b = fmt(mb(hi));
  // The numbers are isolated left-to-right, or RTL text would flip the range.
  return a === b ? `כ-${LTR(`${a} MB`)}` : `כ-${LTR(`${a}–${b} MB`)}`;
}

/** How many different hosts a source can be retried on. */
export function retriesFor(source) {
  return Math.max(0, (source.subdomains || '').length - 1);
}

/** "לוויין · Google" */
export function sourceLabel(source) {
  return source.provider === source.name ? source.name : `${source.name} · ${source.provider}`;
}
