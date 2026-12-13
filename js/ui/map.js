/* global L -- Leaflet is loaded as a classic script from vendor/ */
/**
 * The map: base layers, numbered point markers, Bereshit polygons, route line,
 * measuring, current location, and long-press to add a point.
 */
import { formatDistance, inverse, toMils } from '../geo/measure.js';
import { h, icon } from './dom.js';

const ISRAEL_CENTER = [31.5, 34.9];

/** Bing tiles are addressed by quadkey rather than x/y/z. */
function quadkeyLayer(url, options) {
  const Layer = L.TileLayer.extend({
    getTileUrl(coords) {
      let quadkey = '';
      for (let i = coords.z; i > 0; i--) {
        const mask = 1 << (i - 1);
        quadkey += ((coords.x & mask) !== 0 ? 1 : 0) + ((coords.y & mask) !== 0 ? 2 : 0);
      }
      return L.Util.template(this._url, { q: quadkey, s: this._getSubdomain(coords) });
    },
  });
  return new Layer(url, options);
}

const BASE_LAYERS = [
  {
    id: 'google',
    name: 'לוויין · Google',
    create: () =>
      L.tileLayer('https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        subdomains: '0123',
        attribution: '© Google',
      }),
  },
  {
    id: 'google-hybrid',
    name: 'לוויין עם שמות · Google',
    create: () =>
      L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=iw', {
        maxZoom: 20,
        subdomains: '0123',
        attribution: '© Google',
      }),
  },
  {
    id: 'esri',
    name: 'לוויין · Esri',
    create: () =>
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: '© Esri',
      }),
  },
  {
    id: 'bing',
    name: 'לוויין · Microsoft',
    create: () =>
      quadkeyLayer('https://ecn.t{s}.tiles.virtualearth.net/tiles/a{q}.jpeg?g=129', {
        subdomains: '0123',
        maxZoom: 19,
        attribution: '© Microsoft',
      }),
  },
  {
    id: 'govmap',
    name: 'מפת ישראל · Govmap',
    create: () =>
      L.tileLayer('https://cdnil.govmap.gov.il/xyz/heb/{z}/{x}/{y}.png', {
        maxZoom: 20,
        attribution: '© המרכז למיפוי ישראל',
      }),
  },
  {
    id: 'topo',
    name: 'טופוגרפית · OpenTopoMap',
    create: () =>
      L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        maxZoom: 17,
        subdomains: 'abc',
        attribution: '© OpenStreetMap, SRTM · © OpenTopoMap (CC-BY-SA)',
      }),
  },
  {
    id: 'roads',
    name: 'כבישים · Microsoft',
    create: () =>
      quadkeyLayer('https://ecn.t{s}.tiles.virtualearth.net/tiles/r{q}.png?g=129&mkt=he-IL', {
        subdomains: '0123',
        maxZoom: 19,
        attribution: '© Microsoft',
      }),
  },
];

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function bearingText(deg, unit) {
  return unit === 'mils' ? `${Math.round(toMils(deg))} מיל׳` : `${Math.round(deg)}°`;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.area        container with .map, tools, readout
 * @param {object} options.settings         { base, bereshitAll, route, angle }
 * @param {(changes: object) => void} options.onSettings
 * @param {(key: string) => void} options.onSelect
 * @param {(key: string, lat: number, lon: number) => void} options.onMove
 * @param {(lat: number, lon: number) => void} options.onAdd
 * @param {(pos: {lat: number, lon: number, accuracy: number} | null) => void} options.onLocate
 * @param {(message: string) => void} options.notify
 * @param {Array<{name: string, color?: string, coordinates: Array<[number, number]>}>} options.allPolygons
 */
export function createMap(options) {
  const { area, settings } = options;
  const mapEl = area.querySelector('.map');
  const readout = area.querySelector('.map-readout');
  const layersPanel = area.querySelector('.layers-panel');

  const map = L.map(mapEl, { zoomControl: false, attributionControl: true, tap: true }).setView(ISRAEL_CENTER, 8);
  map.attributionControl.setPrefix(false);

  let baseLayer = null;
  function setBase(id) {
    const def = BASE_LAYERS.find((b) => b.id === id) || BASE_LAYERS[0];
    if (baseLayer) map.removeLayer(baseLayer);
    baseLayer = def.create().addTo(map);
    baseLayer.bringToBack();
  }
  setBase(settings.base);

  const allPolygonsLayer = L.layerGroup();
  const polygonsLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const markersLayer = L.layerGroup().addTo(map);
  const measureLayer = L.layerGroup().addTo(map);
  const meLayer = L.layerGroup().addTo(map);

  /** @type {import('../core/points.js').WorkingPoint[]} */
  let points = [];
  let selectedKey = null;
  let measuring = false;
  let measurePts = [];
  let watchId = null;
  let me = null;
  let didFit = false;
  let currentPolygons = [];

  /* ------------------------------ polygons ------------------------------ */
  function polygonStyle(strong) {
    return {
      color: cssVar('--overlay'),
      weight: strong ? 2 : 1,
      opacity: strong ? 0.9 : 0.55,
      fillOpacity: strong ? 0.08 : 0.03,
    };
  }

  function drawAllPolygons() {
    allPolygonsLayer.clearLayers();
    for (const poly of options.allPolygons) {
      L.polygon(
        poly.coordinates.map(([lon, lat]) => [lat, lon]),
        { ...polygonStyle(false), interactive: true },
      )
        .bindTooltip(`בראשית ${poly.name}`, { sticky: true, direction: 'top' })
        .addTo(allPolygonsLayer);
    }
  }

  function setAllPolygons(on) {
    if (on) {
      drawAllPolygons();
      allPolygonsLayer.addTo(map);
    } else map.removeLayer(allPolygonsLayer);
  }
  setAllPolygons(settings.bereshitAll);

  /* ------------------------------- markers ------------------------------ */
  function pinIcon(p) {
    return L.divIcon({
      className: '',
      html: `<div class="pin${p.key === selectedKey ? ' is-selected' : ''}">${p.index}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
  }

  function drawRoute() {
    routeLayer.clearLayers();
    if (!settings.route || points.length < 2) return;
    const color = cssVar('--ink');
    L.polyline(
      points.map((p) => [p.lat, p.lon]),
      { color, weight: 2, opacity: 0.85, dashArray: '6 6', interactive: false },
    ).addTo(routeLayer);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const { distance, bearing } = inverse(a, b);
      L.marker([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], {
        interactive: false,
        icon: L.divIcon({
          className: '',
          html: `<span class="measure-label">${formatDistance(distance)} · ${bearingText(bearing, settings.angle)}</span>`,
          iconSize: null,
        }),
      }).addTo(routeLayer);
    }
  }

  /**
   * @param {import('../core/points.js').WorkingPoint[]} next
   * @param {{ selectedKey?: string|null, polygons?: object[], fit?: boolean }} opts
   */
  function update(next, opts = {}) {
    points = next;
    selectedKey = opts.selectedKey ?? selectedKey;
    markersLayer.clearLayers();
    for (const p of points) {
      const marker = L.marker([p.lat, p.lon], {
        icon: pinIcon(p),
        draggable: true,
        keyboard: true,
        title: p.name,
        zIndexOffset: p.key === selectedKey ? 1000 : 0,
      });
      marker.on('click', () => options.onSelect(p.key));
      marker.on('dragend', () => {
        const { lat, lng } = marker.getLatLng();
        options.onMove(p.key, lat, lng);
      });
      marker.addTo(markersLayer);
    }

    if (opts.polygons) currentPolygons = opts.polygons;
    polygonsLayer.clearLayers();
    for (const poly of currentPolygons) {
      L.polygon(
        poly.coordinates.map(([lon, lat]) => [lat, lon]),
        polygonStyle(true),
      )
        .bindTooltip(`בראשית ${poly.name}`, { permanent: false, direction: 'top' })
        .addTo(polygonsLayer);
    }
    drawRoute();
    if (opts.fit || (!didFit && points.length)) fit();
  }

  function fit() {
    const latlngs = points.map((p) => [p.lat, p.lon]);
    if (me) latlngs.push([me.lat, me.lon]);
    if (!latlngs.length) return;
    didFit = true;
    if (latlngs.length === 1) map.setView(latlngs[0], Math.max(map.getZoom(), 15));
    else map.fitBounds(L.latLngBounds(latlngs), { padding: [48, 48], maxZoom: 16 });
  }

  function focus(key) {
    const p = points.find((x) => x.key === key);
    if (!p) return;
    update(points, { selectedKey: key });
    map.setView([p.lat, p.lon], Math.max(map.getZoom(), 14), { animate: true });
  }

  /* ------------------------------- measuring ---------------------------- */
  function renderMeasure() {
    measureLayer.clearLayers();
    if (!measurePts.length) {
      showReadout(measuring ? h('span', { text: 'הקש על המפה כדי למדוד מרחק וכיוון' }) : null);
      return;
    }
    const color = cssVar('--ink');
    L.polyline(measurePts, { color, weight: 2.5, interactive: false }).addTo(measureLayer);
    measurePts.forEach((ll) =>
      L.circleMarker(ll, {
        radius: 4,
        color,
        weight: 2,
        fillColor: cssVar('--surface'),
        fillOpacity: 1,
        interactive: false,
      }).addTo(measureLayer),
    );
    let total = 0;
    let last = null;
    for (let i = 1; i < measurePts.length; i++) {
      const a = { lat: measurePts[i - 1].lat, lon: measurePts[i - 1].lng };
      const b = { lat: measurePts[i].lat, lon: measurePts[i].lng };
      last = inverse(a, b);
      total += last.distance;
    }
    if (!last) {
      showReadout(h('span', { text: 'הקש נקודה נוספת' }));
      return;
    }
    showReadout(
      h(
        'div',
        null,
        h('strong', { text: formatDistance(total) }),
        h('div', {
          text:
            measurePts.length > 2
              ? `מקטע אחרון: ${formatDistance(last.distance)} · כיוון ${bearingText(last.bearing, settings.angle)}`
              : `כיוון ${bearingText(last.bearing, settings.angle)}`,
        }),
      ),
    );
  }

  function setMeasuring(on) {
    measuring = on;
    measurePts = [];
    area.querySelector('[data-map="measure"]').setAttribute('aria-pressed', String(on));
    mapEl.style.cursor = on ? 'crosshair' : '';
    renderMeasure();
  }

  /* ------------------------------- location ----------------------------- */
  function drawMe() {
    meLayer.clearLayers();
    if (!me) return;
    L.circle([me.lat, me.lon], {
      radius: me.accuracy,
      color: cssVar('--ink'),
      weight: 1,
      opacity: 0.4,
      fillOpacity: 0.06,
      interactive: false,
    }).addTo(meLayer);
    L.marker([me.lat, me.lon], {
      icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }),
      interactive: false,
      keyboard: false,
    }).addTo(meLayer);
  }

  function toggleLocate() {
    const btn = area.querySelector('[data-map="locate"]');
    if (watchId != null) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
      me = null;
      drawMe();
      btn.setAttribute('aria-pressed', 'false');
      options.onLocate(null);
      return;
    }
    if (!('geolocation' in navigator)) {
      options.notify('המכשיר לא תומך במיקום');
      return;
    }
    btn.setAttribute('aria-pressed', 'true');
    let first = true;
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        me = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy };
        drawMe();
        options.onLocate(me);
        if (first) {
          first = false;
          map.setView([me.lat, me.lon], Math.max(map.getZoom(), 15));
        }
      },
      () => {
        options.notify('אין גישה למיקום. אשר הרשאת מיקום לאתר.');
        btn.setAttribute('aria-pressed', 'false');
        if (watchId != null) navigator.geolocation.clearWatch(watchId);
        watchId = null;
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  }

  /* ------------------------------- readout ------------------------------ */
  function showReadout(content) {
    readout.replaceChildren();
    if (!content) {
      readout.hidden = true;
      return;
    }
    readout.append(content);
    readout.hidden = false;
  }

  /* ------------------------------- layers ------------------------------- */
  function renderLayersPanel() {
    const radio = (b) =>
      h(
        'label',
        null,
        h('input', {
          type: 'radio',
          name: 'base',
          checked: settings.base === b.id,
          onchange: () => {
            setBase(b.id);
            options.onSettings({ base: b.id });
          },
        }),
        b.name,
      );
    const check = (text, key, apply) =>
      h(
        'label',
        null,
        h('input', {
          type: 'checkbox',
          checked: !!settings[key],
          onchange: (e) => {
            options.onSettings({ [key]: e.target.checked });
            apply(e.target.checked);
          },
        }),
        text,
      );
    layersPanel.replaceChildren(
      h('div.label', { text: 'מפת בסיס' }),
      ...BASE_LAYERS.map(radio),
      h('hr'),
      h('div.label', { text: 'שכבות' }),
      check('כל פוליגוני בראשית', 'bereshitAll', setAllPolygons),
      check('קו בין הנקודות לפי הסדר', 'route', () => drawRoute()),
    );
  }

  function toggleLayers(force) {
    const open = force ?? layersPanel.hidden;
    if (open) renderLayersPanel();
    layersPanel.hidden = !open;
    area.querySelector('[data-map="layers"]').setAttribute('aria-pressed', String(open));
  }

  /* ------------------------------- fullscreen --------------------------- */
  function toggleFullscreen() {
    const on = !area.classList.contains('is-fullscreen');
    area.classList.toggle('is-fullscreen', on);
    const btn = area.querySelector('[data-map="fullscreen"]');
    btn.setAttribute('aria-pressed', String(on));
    btn.replaceChildren(icon(on ? 'minimize-2' : 'maximize-2'));
    btn.setAttribute('aria-label', on ? 'צא ממסך מלא' : 'מסך מלא');
    setTimeout(() => map.invalidateSize(), 50);
  }

  /* ------------------------------- events ------------------------------- */
  area.querySelector('.map-tools').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-map]');
    if (!btn) return;
    const action = btn.dataset.map;
    if (action === 'zoomIn') map.zoomIn();
    if (action === 'zoomOut') map.zoomOut();
    if (action === 'fit') fit();
    if (action === 'locate') toggleLocate();
    if (action === 'measure') setMeasuring(!measuring);
    if (action === 'layers') toggleLayers();
    if (action === 'fullscreen') toggleFullscreen();
  });

  map.on('click', (e) => {
    if (!layersPanel.hidden) toggleLayers(false);
    if (measuring) {
      measurePts.push(e.latlng);
      renderMeasure();
    }
  });

  // Long press on touch / right click on desktop: add a point here.
  map.on('contextmenu', (e) => {
    if (measuring) return;
    options.onAdd(e.latlng.lat, e.latlng.lng);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (area.classList.contains('is-fullscreen')) toggleFullscreen();
      if (measuring) setMeasuring(false);
      toggleLayers(false);
    }
  });

  new ResizeObserver(() => map.invalidateSize()).observe(mapEl);

  return {
    update,
    focus,
    fit,
    /** Re-applies theme-dependent colors. */
    refreshTheme() {
      setAllPolygons(settings.bereshitAll);
      drawRoute();
      drawMe();
      renderMeasure();
      update(points, {});
    },
    /** Shows a point summary over the map (mobile map tab). */
    showPoint(p, value, onDetails) {
      showReadout(
        h(
          'div',
          null,
          h('div', { text: `${p.index}. ${p.name}` }),
          h('div.coord', { dir: 'ltr', text: value }),
          h('button.btn-text', { type: 'button', text: 'פרטים', onclick: onDetails }),
        ),
      );
    },
    hideReadout() {
      if (!measuring) showReadout(null);
    },
    invalidate() {
      map.invalidateSize();
    },
  };
}
