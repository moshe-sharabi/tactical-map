/**
 * Map sources. DOM-free so both the Leaflet map and the image export build tile URLs the same way.
 *
 * Only sources that load from a page on another origin are listed: each was checked to answer a
 * request from github.io with the tile and `Access-Control-Allow-Origin` (needed to draw it into an
 * image). Govmap's basemaps (basemaps.govmap.gov.il: aerials by year, 1:25,000 topo, historic maps)
 * answer with an empty tile unless the Referer is govmap.gov.il, which a web page cannot set, so they
 * load through the site's Worker (worker/), which adds it.
 */
import { t } from '../i18n/i18n.js';
import { WORKER_URL } from './worker.js';

const GOVMAP_ATTRIBUTION = '© המרכז למיפוי ישראל · GovMap';

/** A GovMap basemap layer, served through the Worker. Zoom ranges were measured across Israel. */
/** Around Israel, with a margin: GovMap tiles exist only here, so zoomed out the map asks for just these. */
export const ISRAEL_TILE_BOUNDS = /** @type {[[number, number], [number, number]]} */ ([
  [29.2, 33.8],
  [33.6, 36.2],
]);

function govmap(id, name, path, ext, fields) {
  return {
    id,
    name,
    provider: 'Govmap',
    scheme: 'xyz',
    url: `${WORKER_URL}/govmap/${path}/{z}/{x}/{y}.${ext}`,
    attribution: GOVMAP_ATTRIBUTION,
    imagery: ext === 'jpg',
    // GovMap has tiles only from zoom 7 or so, and only around Israel (measured per source).
    minNativeZoom: 7,
    bounds: ISRAEL_TILE_BOUNDS,
    ...fields,
  };
}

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
 * @property {number} [minNativeZoom] shallowest zoom with tiles; zoomed further out the map shrinks these
 *   tiles, or shows `fallback` when there is one
 * @property {string} [fallback]    id of the base source shown when zoomed out past minNativeZoom
 * @property {[[number, number], [number, number]]} [bounds] the only area with tiles (south-west, north-east)
 * @property {string} attribution
 * @property {boolean} [imagery]    photo tiles: exported as JPEG
 * @property {string} [note]        short hint shown in the menu
 * @property {[number, number]} [bytesPerPixel] exported file size per pixel, open country to dense city;
 *   measured on renders of each source (defaults below)
 * @property {boolean} [noBulk]     a volunteer-run server whose terms forbid downloading areas in advance:
 *   tiles seen on the map are kept, but no area is downloaded from it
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
  govmap('govmap-latest', 'תצלום אוויר עדכני', 'latest', 'jpg', {
    group: 'main',
    maxNativeZoom: 20,
  }),
  govmap('govmap', 'מפת רחובות', 'backgroundMaps/streets_and_buildings_6_2026', 'png', {
    group: 'main',
    maxNativeZoom: 19,
    bytesPerPixel: [0.15, 1.1],
    note: 'מבנים ומספרי בתים',
  }),
  govmap('govmap-topo', 'טופוגרפית 1:25,000', 'cachetiles/Topo25k', 'png', {
    group: 'main',
    maxNativeZoom: 18,
    minNativeZoom: 14,
    fallback: 'topo',
    bytesPerPixel: [0.8, 1.7],
    note: 'מפת סימון שבילים רשמית',
  }),
  {
    id: 'topo',
    name: 'טופוגרפית',
    provider: 'OpenTopoMap',
    group: 'more',
    scheme: 'xyz',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: 'abc',
    maxNativeZoom: 17,
    bytesPerPixel: [0.8, 1.7],
    noBulk: true,
    attribution: '© OpenStreetMap, SRTM · © OpenTopoMap (CC-BY-SA)',
    note: 'קווי גובה, כל העולם',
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
    noBulk: true,
    attribution: '© OpenStreetMap',
    note: 'שבילים ודרכי עפר',
  },
  govmap('govmap-2026', 'תצלום אוויר 2026', 'tms/orto2026me', 'jpg', {
    group: 'more',
    maxNativeZoom: 20,
    note: 'חלק מהארץ',
  }),
  govmap('govmap-ortho', 'תצלום אוויר 2025', 'tms/orto2025me_update', 'jpg', {
    group: 'more',
    maxNativeZoom: 20,
    minNativeZoom: 8,
    note: 'כל הארץ',
  }),
  govmap('govmap-cir', 'תצלום אינפרא-אדום 2025', 'tms/orto2025me_cir', 'jpg', {
    group: 'more',
    maxNativeZoom: 20,
    minNativeZoom: 4,
    note: 'צמחייה באדום',
  }),
  govmap('govmap-2023', 'תצלום אוויר 2023', 'tms/orto2023me', 'jpg', {
    group: 'more',
    maxNativeZoom: 20,
    minNativeZoom: 4,
  }),
  govmap('govmap-2019', 'תצלום אוויר 2019', 'tms/orto2019me', 'jpg', {
    group: 'more',
    maxNativeZoom: 19,
    minNativeZoom: 4,
  }),
  govmap('govmap-2013', 'תצלום אוויר 2013', 'tms/orto2013me', 'jpg', {
    group: 'more',
    maxNativeZoom: 19,
    minNativeZoom: 4,
  }),
  govmap('govmap-2008', 'תצלום אוויר 2008', 'tms/orto2008me', 'jpg', {
    group: 'more',
    maxNativeZoom: 18,
    minNativeZoom: 4,
  }),
  govmap('govmap-2003', 'תצלום אוויר 2003', 'tms/orto2003me', 'jpg', {
    group: 'more',
    maxNativeZoom: 17,
    minNativeZoom: 4,
  }),
  govmap('govmap-en', 'מפת רחובות באנגלית', 'backgroundMaps/streets_and_buildings_ENG_12_2025', 'png', {
    group: 'more',
    maxNativeZoom: 19,
    bytesPerPixel: [0.15, 1.1],
  }),
  govmap('govmap-1935', 'מפה היסטורית 1935', 'cachetiles/historical/Israel_1935', 'png', {
    group: 'more',
    maxNativeZoom: 15,
    minNativeZoom: 11,
    fallback: 'govmap-lite',
    bytesPerPixel: [0.8, 1.7],
    note: 'מפת המנדט, חלק מהארץ',
  }),
  {
    id: 'govmap-lite',
    name: 'מפת רחובות קלה',
    provider: 'Govmap',
    group: 'more',
    scheme: 'xyz',
    url: 'https://cdnil.govmap.gov.il/xyz/heb/{z}/{x}/{y}.png',
    maxNativeZoom: 15,
    minNativeZoom: 7,
    bounds: ISRAEL_TILE_BOUNDS,
    bytesPerPixel: [0.15, 1.1],
    attribution: GOVMAP_ATTRIBUTION,
    note: 'פחות פרטים, נטענת מהר',
  },
];

const WAYMARKED = '© waymarkedtrails.org, OpenStreetMap (CC-BY-SA)';
const ESRI_REFERENCE = 'https://server.arcgisonline.com/ArcGIS/rest/services';

/**
 * Transparent layers drawn over the base map, all listed in the layers menu. `opacity` (default 1)
 * applies on the map and in the map image.
 * @type {Array<MapSource & { opacity?: number }>}
 */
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
    noBulk: true,
    attribution: WAYMARKED,
  },
  {
    id: 'mtb',
    name: 'שבילי אופני שטח',
    provider: 'Waymarked Trails',
    group: 'main',
    scheme: 'xyz',
    url: 'https://tile.waymarkedtrails.org/mtb/{z}/{x}/{y}.png',
    maxNativeZoom: 18,
    minZoom: 5,
    noBulk: true,
    attribution: WAYMARKED,
  },
  {
    id: 'cycling',
    name: 'מסלולי אופניים',
    provider: 'Waymarked Trails',
    group: 'main',
    scheme: 'xyz',
    url: 'https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png',
    maxNativeZoom: 18,
    minZoom: 5,
    noBulk: true,
    attribution: WAYMARKED,
  },
  {
    id: 'google-labels',
    name: 'כבישים ושמות',
    provider: 'Google',
    group: 'main',
    scheme: 'xyz',
    url: 'https://mt{s}.google.com/vt/lyrs=h&x={x}&y={y}&z={z}&hl=iw',
    subdomains: '01',
    maxNativeZoom: 19,
    attribution: '© Google',
    note: 'טוב מעל תצלום אוויר',
  },
  govmap('govmap-labels', 'כבישים ושמות', 'backgroundMaps/labels_and_line_6_2026', 'png', {
    group: 'main',
    maxNativeZoom: 19,
    imagery: false,
  }),
  {
    id: 'esri-transport',
    name: 'כבישים',
    provider: 'Esri',
    group: 'main',
    scheme: 'xyz',
    url: `${ESRI_REFERENCE}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`,
    maxNativeZoom: 16,
    attribution: '© Esri',
  },
  {
    id: 'esri-places',
    name: 'גבולות ושמות מקומות',
    provider: 'Esri',
    group: 'main',
    scheme: 'xyz',
    url: `${ESRI_REFERENCE}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`,
    maxNativeZoom: 16,
    attribution: '© Esri',
  },
  {
    id: 'hillshade',
    name: 'הצללת תבליט',
    provider: 'Esri',
    group: 'main',
    scheme: 'xyz',
    url: `${ESRI_REFERENCE}/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}`,
    maxNativeZoom: 16,
    opacity: 0.35,
    attribution: '© Esri',
    note: 'מבליט הרים וערוצים',
  },
];

export const DEFAULT_BASE = 'google';

/** Levels of digital zoom (enlarged tiles) allowed past a source's deepest real tiles. */
export const DIGITAL_ZOOM = 2;
export const MAX_MAP_ZOOM = 21;

/**
 * The source that has tiles at zoom z: the source itself, or its fallback when z is shallower than
 * its tiles go (the 1:25,000 topo starts at zoom 14).
 * @param {MapSource} source
 * @param {number} z
 * @returns {MapSource}
 */
export function sourceAtZoom(source, z) {
  if (!source.minNativeZoom || z >= source.minNativeZoom || !source.fallback) return source;
  return getBase(source.fallback);
}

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
  if (mb(hi) < 0.1) return t('פחות מ-0.1 MB');
  const a = fmt(mb(lo));
  const b = fmt(mb(hi));
  // The numbers are isolated left-to-right, or RTL text would flip the range.
  return t('כ-{size}', { size: LTR(a === b ? `${a} MB` : `${a}–${b} MB`) });
}

/** How many different hosts a source can be retried on. */
export function retriesFor(source) {
  return Math.max(0, (source.subdomains || '').length - 1);
}

/** "לוויין · Google" */
export function sourceLabel(source) {
  return source.provider === source.name ? t(source.name) : `${t(source.name)} · ${source.provider}`;
}
