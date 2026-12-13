/* global L -- Leaflet is loaded as a classic script from vendor/ */
import { escapeHtml } from './lib/escape.js';

const ISRAEL_CENTER = [31.5, 34.8];

/** Bing tiles are addressed by quadkey rather than x/y/z. */
const QuadkeyTileLayer = L.TileLayer.extend({
  getTileUrl(coords) {
    let quadkey = '';
    for (let i = coords.z; i > 0; i--) {
      const mask = 1 << (i - 1);
      let digit = 0;
      if ((coords.x & mask) !== 0) digit += 1;
      if ((coords.y & mask) !== 0) digit += 2;
      quadkey += digit;
    }
    return L.Util.template(this._url, { q: quadkey, s: this._getSubdomain(coords) });
  },
});

function createBaseLayers() {
  const bingOptions = { subdomains: ['0', '1', '2', '3'], maxZoom: 19, attribution: '© Microsoft (Bing)' };
  return {
    'לוויין (Google)': L.tileLayer('https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['0', '1', '2', '3'],
      attribution: '© Google',
    }),
    'לוויין (Esri/ArcGIS)': L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: '© Esri / ArcGIS' },
    ),
    'לוויין (Microsoft)': new QuadkeyTileLayer(
      'https://ecn.t{s}.tiles.virtualearth.net/tiles/a{q}.jpeg?g=129',
      bingOptions,
    ),
    'מפת כבישים (Microsoft)': new QuadkeyTileLayer(
      'https://ecn.t{s}.tiles.virtualearth.net/tiles/r{q}.png?g=129',
      bingOptions,
    ),
    'מפת ישראל (Govmap)': L.tileLayer('https://cdnil.govmap.gov.il/xyz/heb/{z}/{x}/{y}.png', {
      maxZoom: 20,
      attribution: '© המרכז למיפוי ישראל (Govmap)',
    }),
  };
}

/** Thin wrapper around the Leaflet map; created lazily on first use. */
export class TacticalMap {
  constructor(elementId) {
    this.elementId = elementId;
    this.map = null;
  }

  ensureCreated() {
    if (this.map) return;
    L.Icon.Default.imagePath = 'vendor/leaflet-1.9.4/images/';
    this.map = L.map(this.elementId).setView(ISRAEL_CENTER, 8);
    const baseLayers = createBaseLayers();
    baseLayers['לוויין (Google)'].addTo(this.map);
    L.control.layers(baseLayers).addTo(this.map);
    this.polygonsLayer = L.featureGroup().addTo(this.map);
    this.markersLayer = L.featureGroup().addTo(this.map);
  }

  /**
   * @param {Array<{name: string, lat: number, lon: number, original: string}>} points
   * @param {Array<{name: string, color?: string, coordinates: Array<[number, number]>}>} polygons
   */
  render(points, polygons) {
    this.ensureCreated();
    this.map.invalidateSize();
    this.markersLayer.clearLayers();
    this.polygonsLayer.clearLayers();

    for (const poly of polygons) {
      const latlngs = poly.coordinates.map(([lon, lat]) => [lat, lon]);
      L.polygon(latlngs, { color: poly.color || '#00ff00', weight: 2, fillOpacity: 0.1 })
        .bindPopup(`<b>פוליגון ${escapeHtml(poly.name)}</b>`)
        .addTo(this.polygonsLayer);
    }

    for (const pt of points) {
      L.marker([pt.lat, pt.lon])
        .bindPopup(`<b>${escapeHtml(pt.name)}</b><br>${escapeHtml(pt.original)}`)
        .addTo(this.markersLayer);
    }

    const bounds = L.latLngBounds([]);
    if (this.markersLayer.getLayers().length) bounds.extend(this.markersLayer.getBounds());
    if (this.polygonsLayer.getLayers().length) bounds.extend(this.polygonsLayer.getBounds());
    if (bounds.isValid()) this.map.fitBounds(bounds, { padding: [30, 30] });
  }

  invalidateSize() {
    if (this.map) this.map.invalidateSize();
  }
}
