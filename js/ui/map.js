/* global L -- Leaflet is loaded as a classic script from vendor/ */
/**
 * The map: base layers, numbered point markers, Bereshit polygons, route line,
 * measuring, current location, and long-press to add a point.
 */
import { formatDistance, inverse, toMils } from '../geo/measure.js';
import {
  BASE_SOURCES,
  OVERLAY_SOURCES,
  DEFAULT_BASE,
  getBase,
  getOverlay,
  MAX_MAP_ZOOM,
  maxZoomFor,
  sourceLabel,
  tileUrl,
} from '../core/layers.js';

/** Zoom levels a source with a stand-in map is still shown below its shallowest tiles (shrunk). */
const SHRINK_ZOOM = 1;
import { frame, rotate } from '../core/rotation.js';
import { gridGeo } from '../core/snapshot.js';
import { plural, t, tr } from '../i18n/i18n.js';
import { h, icon } from './dom.js';
import { createRotation } from './rotation.js';
import { createRouteTool } from './route-draw.js';
import { loadTile } from './tiles.js';

const ISRAEL_CENTER = [31.5, 34.9];

/**
 * A Leaflet tile layer for a catalog source; URLs come from the same code as the image export.
 * Past the source's deepest real tiles Leaflet enlarges the last ones (digital zoom). Tiles come from
 * the ones kept for offline use first (see tiles.js), and a tile that fails is retried once per other
 * subdomain before it is given up.
 */
function sourceLayer(source, extra = {}) {
  const Layer = L.TileLayer.extend({
    getTileUrl(coords) {
      return tileUrl(source, coords.x, coords.y, coords.z);
    },
    createTile(coords, done) {
      const tile = document.createElement('img');
      tile.alt = '';
      tile.setAttribute('role', 'presentation');
      void loadTile(tile, source, coords, done);
      return tile;
    },
  });
  return new Layer('', {
    maxZoom: maxZoomFor(source),
    maxNativeZoom: source.maxNativeZoom,
    minNativeZoom: source.minNativeZoom,
    // A source with a stand-in map hands over to it when zoomed out; any other keeps its shallowest
    // tiles, shrunk (cheap: a source with tiles shallower than zoom 7 is limited to its bounds).
    minZoom: source.fallback ? source.minNativeZoom - SHRINK_ZOOM : (source.minZoom ?? 0),
    ...(source.bounds ? { bounds: L.latLngBounds(source.bounds) } : {}),
    attribution: source.attribution,
    opacity: source.opacity ?? 1,
    ...extra,
  });
}

/**
 * Where a sampled grid line crosses a horizontal or vertical line of the screen, by linear interpolation.
 * @param {Array<{lat: number, lon: number, x: number, y: number}>} points  with their place on screen
 * @param {'x'|'y'} key
 * @param {number} value
 */
function crossing(points, key, value) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if ((a[key] - value) * (b[key] - value) <= 0 && a[key] !== b[key]) {
      const t = (value - a[key]) / (b[key] - a[key]);
      const at = (k) => a[k] + (b[k] - a[k]) * t;
      return { lat: at('lat'), lon: at('lon'), x: at('x'), y: at('y') };
    }
  }
  return null;
}

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function bearingText(deg, unit) {
  return unit === 'mils' ? t('{n} מיל׳', { n: Math.round(toMils(deg)) }) : `${Math.round(deg)}°`;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.area        container with .map, tools, readout
 * @param {object} options.settings         { base, bereshitAll, route, angle }
 * @param {(changes: object) => void} options.onSettings
 * @param {(key: string) => void} options.onSelect
 * @param {(key: string, lat: number, lon: number) => void} options.onMove
 * @param {(lat: number, lon: number) => void} options.onAdd
 * @param {() => void} options.onOffline  opens the offline maps screen
 * @param {() => void} options.onRecord  the record button: start or stop recording the way walked
 * @param {(pos: {lat: number, lon: number, accuracy: number} | null) => void} options.onLocate
 * @param {(message: string) => void} options.notify
 * @param {() => void} options.onUserRotate  the user is turning the map
 * @param {(bearing: number) => void} options.onRotate  the map turned; bearing: the direction at the top
 * @param {Array<{name: string, color?: string, coordinates: Array<[number, number]>}>} options.allPolygons
 * @param {(routes: import('../core/route.js').Route[]) => void} options.onRoutes  a route was drawn, changed or deleted
 * @param {(p: {lat: number, lon: number}) => string} options.describe  a coordinate in the chosen format
 */
export function createMap(options) {
  const { area, settings } = options;
  const mapEl = area.querySelector('.map');
  const readout = area.querySelector('.map-readout');
  const layersPanel = area.querySelector('.layers-panel');

  // The map is drawn on a canvas inside the map area, so that the canvas can be turned (see rotation.js).
  const canvas = h('div.map-canvas');
  mapEl.append(canvas);
  const map = L.map(canvas, {
    zoomControl: false,
    attributionControl: true,
    tap: true,
    // Fixed, or Leaflet takes the deepest minZoom of the layers (the 1:25,000 map would force zoom 13).
    minZoom: 3,
  }).setView(ISRAEL_CENTER, 8);
  map.attributionControl.setPrefix(false);
  // The drawer sits at the right (RTL start) on wide screens; credits go to the other side.
  map.attributionControl.setPosition('bottomleft');
  // The credits stay put when the map turns.
  mapEl.append(canvas.querySelector('.leaflet-control-container'));

  /** Parts of the map covered by the search bar and the drawer, in pixels. */
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  /** The middle of the part of the map that is not covered. */
  const visibleCenterPoint = () => {
    const size = rotation?.view ?? map.getSize();
    return L.point(
      insets.left + (size.x - insets.left - insets.right) / 2,
      insets.top + (size.y - insets.top - insets.bottom) / 2,
    );
  };

  /* ------------------------------- rotation ------------------------------- */
  const compassBtn = area.querySelector('[data-map="compass"]');
  const compassText = compassBtn.querySelector('.compass-deg');
  let rotation = null;
  rotation = createRotation({
    map,
    view: mapEl,
    canvas,
    button: compassBtn,
    middle: visibleCenterPoint,
    onUser: () => options.onUserRotate(),
    onTap: () => options.notify('לסיבוב המפה: סובב בשתי אצבעות, או גרור את המצפן סביב עצמו'),
    onChange: (bearing) => {
      showBearing(bearing);
      renderPin();
      options.onRotate(bearing);
    },
  });
  function showBearing(bearing) {
    compassBtn.style.setProperty('--needle', `${-bearing}deg`);
    compassBtn.classList.toggle('is-rotated', bearing !== 0);
    const text = bearing ? bearingText(bearing, settings.angle) : '';
    compassText.textContent = bearing && settings.angle === 'mils' ? String(Math.round(toMils(bearing))) : text;
    const label = bearing ? t('כיוון המפה {b}. הקש לחזרה לצפון', { b: text }) : t('סיבוב המפה (צפון למעלה)');
    compassBtn.title = label;
    compassBtn.setAttribute('aria-label', label);
  }

  /** Moves the map so that latlng lands in the middle of the uncovered part. */
  function centerOn(latlng, zoom, opts = {}) {
    const offset = rotate(visibleCenterPoint().subtract(rotation.view.divideBy(2)), rotation.bearing);
    const center = map.unproject(map.project(latlng, zoom).subtract(offset), zoom);
    map.setView(center, zoom, opts);
  }

  /** Frames places in the uncovered part of the map, whichever way it is turned. */
  function frameOn(latlngs, { padding = 40, maxZoom = Infinity } = {}) {
    const { view, bearing } = rotation;
    const space = {
      x: view.x - insets.left - insets.right - 2 * padding,
      y: view.y - insets.top - insets.bottom - 2 * padding,
    };
    const points = latlngs.map((ll) => map.project(ll, 0));
    const { center, zoom } = frame(points, space, bearing);
    const limited = Math.max(map.getMinZoom(), Math.min(zoom, maxZoom, map.getMaxZoom()));
    centerOn(map.unproject(center, 0), limited);
  }

  // Zoom limits: the + button turns off at the deepest zoom, and a badge says when tiles are enlarged.
  const zoomInBtn = area.querySelector('[data-map="zoomIn"]');
  const digitalBadge = h('div.map-badge', { hidden: true, text: 'הגדלה דיגיטלית' });
  area.append(digitalBadge);
  function updateZoomState() {
    const z = map.getZoom();
    zoomInBtn.disabled = z >= map.getMaxZoom();
    const shallow = baseSource.fallback && z < baseSource.minNativeZoom - SHRINK_ZOOM;
    digitalBadge.textContent = shallow
      ? t('{name}: התקרב כדי לראות', { name: tr(baseSource.name) })
      : t('הגדלה דיגיטלית');
    digitalBadge.hidden = !shallow && z <= baseSource.maxNativeZoom;
  }
  map.on('zoomend zoomlevelschange', updateZoomState);

  let baseLayer = null;
  let fallbackLayer = null;
  let baseSource = getBase(settings.base);
  function setBase(id) {
    baseSource = getBase(id);
    if (baseLayer) map.removeLayer(baseLayer);
    if (fallbackLayer) map.removeLayer(fallbackLayer);
    fallbackLayer = null;
    // Stop zooming where the source has nothing more to show (plus a little digital zoom).
    map.setMaxZoom(maxZoomFor(baseSource));
    baseLayer = sourceLayer(baseSource).addTo(map);
    baseLayer.bringToBack();
    // Zoomed out past a source's tiles, another map stands in for it.
    if (baseSource.fallback) {
      fallbackLayer = sourceLayer(getBase(baseSource.fallback), {
        maxZoom: baseSource.minNativeZoom - SHRINK_ZOOM - 1,
      }).addTo(map);
      fallbackLayer.bringToBack();
    }
    updateZoomState();
  }
  setBase(settings.base);

  /** @type {Map<string, L.TileLayer>} */
  const overlayLayers = new Map();
  function setOverlay(id, on) {
    const source = getOverlay(id);
    if (!source) return;
    if (on && !overlayLayers.has(id))
      overlayLayers.set(id, sourceLayer(source, { zIndex: 5, maxZoom: MAX_MAP_ZOOM }).addTo(map));
    if (!on && overlayLayers.has(id)) {
      map.removeLayer(overlayLayers.get(id));
      overlayLayers.delete(id);
    }
  }
  for (const id of settings.overlays || []) setOverlay(id, true);

  /* ---------------------------- coordinate grid ---------------------------- */
  // UTM or ITM grid lines over the view, with their values (km) along the top and the side of the
  // uncovered part of the map. Redrawn after every move; the step follows the zoom.
  const gridLayer = L.layerGroup().addTo(map);
  const toScreen = (p) => {
    const { x, y } = rotation.toView(map.latLngToContainerPoint([p.lat, p.lon]));
    return { x, y };
  };
  function drawGrid() {
    gridLayer.clearLayers();
    const system = settings.grid;
    if (system !== 'utm' && system !== 'itm') return;
    const b = rotation.viewBounds().pad(0.1);
    const { lines } = gridGeo(
      { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() },
      system,
    );
    const { view, bearing } = rotation;
    const top = insets.top + 12;
    const side = insets.left + 22;
    // Eastings are labelled along the top and northings along the side; on a map turned sideways the
    // other way round. A line that misses its edge on screen is labelled where it meets the other one.
    const sideways = Math.abs(Math.sin((bearing * Math.PI) / 180)) > Math.SQRT1_2;
    const placed = [];
    const labelAt = (line) => {
      const places = line.points.map((p) => ({ ...p, ...toScreen(p) }));
      const onTop = crossing(places, 'y', top);
      const onSide = crossing(places, 'x', side);
      const [first, second] = (line.axis === 'e') !== sideways ? [onTop, onSide] : [onSide, onTop];
      if (!bearing) return first;
      const shows = (at) => at && at.x >= side && at.x <= view.x && at.y >= top && at.y <= view.y;
      const at = shows(first) ? first : shows(second) ? second : null;
      // On a slanted grid both kinds of value can meet on one edge; one of them gives way.
      if (!at || placed.some((o) => Math.abs(o.x - at.x) < 48 && Math.abs(o.y - at.y) < 14)) return null;
      placed.push(at);
      return at;
    };
    for (const line of lines) {
      gridLayer.addLayer(
        L.polyline(
          line.points.map((p) => [p.lat, p.lon]),
          { color: '#101418', weight: 1, opacity: 0.55, interactive: false, className: 'grid-line' },
        ),
      );
      const at = labelAt(line);
      if (at)
        gridLayer.addLayer(
          L.marker([at.lat, at.lon], {
            interactive: false,
            keyboard: false,
            icon: L.divIcon({ className: 'grid-label', html: `<span>${line.label}</span>`, iconSize: null }),
          }),
        );
    }
  }
  map.on('moveend zoomend', drawGrid);
  drawGrid();
  function setGrid(system) {
    settings.grid = system;
    drawGrid();
  }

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

  /* ------------------------------- routes ------------------------------- */
  const routeTool = createRouteTool({
    map,
    mapEl,
    button: area.querySelector('[data-map="draw"]'),
    showReadout,
    cssVar,
    bearingText: (deg) => bearingText(deg, settings.angle),
    frameOn,
    beforeStart: () => {
      if (measuring) setMeasuring(false);
      if (selecting) setSelecting(false);
      if (pinning) setPinning(false);
      toggleLayers(false);
    },
    onChange: (routes) => options.onRoutes(routes),
  });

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
        .bindTooltip(t('בראשית {name}', { name: poly.name }), { sticky: true, direction: 'top' })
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
    drawPointPolygons();
    drawRoute();
    if (opts.fit || (!didFit && points.length)) fit();
  }

  /** The Bereshit polygons the points fall in, unless hidden in the layers panel. */
  function drawPointPolygons() {
    polygonsLayer.clearLayers();
    if (settings.bereshit === false) return;
    for (const poly of currentPolygons) {
      L.polygon(
        poly.coordinates.map(([lon, lat]) => [lat, lon]),
        polygonStyle(true),
      )
        .bindTooltip(t('בראשית {name}', { name: poly.name }), { permanent: false, direction: 'top' })
        .addTo(polygonsLayer);
    }
  }

  function fit() {
    const latlngs = points.map((p) => [p.lat, p.lon]);
    if (me) latlngs.push([me.lat, me.lon]);
    latlngs.push(...routeTool.bounds());
    if (!latlngs.length) return;
    didFit = true;
    if (latlngs.length === 1) centerOn(L.latLng(latlngs[0]), Math.max(map.getZoom(), 15));
    else frameOn(latlngs, { maxZoom: 16 });
  }

  function focus(key) {
    const p = points.find((x) => x.key === key);
    if (!p) return;
    update(points, { selectedKey: key });
    centerOn(L.latLng(p.lat, p.lon), Math.max(map.getZoom(), 14), { animate: true });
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
              ? t('מקטע אחרון: {d} · כיוון {b}', {
                  d: formatDistance(last.distance),
                  b: bearingText(last.bearing, settings.angle),
                })
              : t('כיוון {b}', { b: bearingText(last.bearing, settings.angle) }),
        }),
      ),
    );
  }

  function setMeasuring(on) {
    if (on) routeTool.stop();
    if (on && pinning) setPinning(false);
    measuring = on;
    measurePts = [];
    area.querySelector('[data-map="measure"]').setAttribute('aria-pressed', String(on));
    canvas.style.cursor = on ? 'crosshair' : '';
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
          checked: baseSource.id === b.id,
          onchange: () => {
            setBase(b.id);
            options.onSettings({ base: b.id });
          },
        }),
        h('span.layer-name', null, sourceLabel(b), b.note ? h('small', { text: b.note }) : null),
      );
    const check = (text, checked, apply, note) =>
      h(
        'label',
        null,
        h('input', { type: 'checkbox', checked, onchange: (e) => apply(e.target.checked) }),
        h('span.layer-name', null, text, note ? h('small', { text: note }) : null),
      );
    const setting = (text, key, apply) =>
      check(text, !!settings[key], (on) => {
        options.onSettings({ [key]: on });
        apply(on);
      });
    const overlay = (o) =>
      check(
        sourceLabel(o),
        (settings.overlays || []).includes(o.id),
        (on) => {
          const ids = new Set(settings.overlays || []);
          on ? ids.add(o.id) : ids.delete(o.id);
          options.onSettings({ overlays: [...ids] });
          setOverlay(o.id, on);
        },
        o.note,
      );

    const main = BASE_SOURCES.filter((b) => b.group === 'main');
    const more = BASE_SOURCES.filter((b) => b.group === 'more');
    const gridChoice = h(
      'div.grid-choice',
      { role: 'radiogroup', 'aria-label': 'רשת קואורדינטות' },
      ...[
        ['none', 'ללא'],
        ['utm', 'UTM'],
        ['itm', 'ITM'],
      ].map(([value, text]) =>
        h(
          'label',
          null,
          h('input', {
            type: 'radio',
            name: 'grid',
            checked: (settings.grid || 'none') === value,
            onchange: () => {
              options.onSettings({ grid: value });
              setGrid(value);
            },
          }),
          h('span', { text }),
        ),
      ),
    );
    layersPanel.replaceChildren(
      h(
        'div.layers-head',
        null,
        h('div.label', { text: 'מפת בסיס' }),
        h('button.btn-text', { type: 'button', text: 'חזרה לברירת המחדל', onclick: resetLayers }),
      ),
      ...main.map(radio),
      h(
        'details.layers-more',
        { open: baseSource.group === 'more' },
        h('summary', null, h('span', { text: 'עוד מפות' }), icon('chevron-down', 'icon-sm')),
        ...more.map(radio),
      ),
      h('hr'),
      h('div.label', { text: 'רשת קואורדינטות' }),
      gridChoice,
      h('hr'),
      h('div.label', { text: 'שכבות' }),
      check('פוליגוני בראשית של הנקודות', settings.bereshit !== false, (on) => {
        options.onSettings({ bereshit: on });
        drawPointPolygons();
      }),
      setting('כל פוליגוני בראשית', 'bereshitAll', setAllPolygons),
      setting('קו בין הנקודות לפי הסדר', 'route', () => drawRoute()),
      ...OVERLAY_SOURCES.map(overlay),
      h('hr'),
      h(
        'button.btn.layers-offline',
        {
          type: 'button',
          onclick: () => {
            toggleLayers(false);
            options.onOffline();
          },
        },
        icon('cloud-download', 'icon-sm'),
        'מפות אופליין',
      ),
    );
  }

  /** Back to the default map: base map, no overlays, no grid, the points' Bereshit polygons only. */
  function resetLayers() {
    const defaults = {
      base: DEFAULT_BASE,
      overlays: [],
      grid: 'none',
      bereshit: true,
      bereshitAll: false,
      route: false,
    };
    for (const id of [...overlayLayers.keys()]) setOverlay(id, false);
    options.onSettings(defaults);
    setBase(DEFAULT_BASE);
    setGrid('none');
    setAllPolygons(false);
    drawPointPolygons();
    drawRoute();
    renderLayersPanel();
  }

  function toggleLayers(force) {
    const open = force ?? layersPanel.hidden;
    if (open) renderLayersPanel();
    layersPanel.hidden = !open;
    area.querySelector('[data-map="layers"]').setAttribute('aria-pressed', String(open));
  }

  /* ----------------------------- area selection ------------------------- */
  // Drag a rectangle, or tap two corners. Map panning is off meanwhile; pinch zoom still works.
  const selectionLayer = L.layerGroup().addTo(map);
  let selecting = false;
  let drag = null; // { start: LatLng, x, y, moved, rect }
  let corner = null; // first tapped corner
  const activePointers = new Set();

  function selectionStyle() {
    return { color: cssVar('--signal'), weight: 2, dashArray: '6 5', fillOpacity: 0.08, interactive: false };
  }

  function clearSelection() {
    selectionLayer.clearLayers();
  }

  /** While choosing an area to download for offline use: where the chosen area goes (else the image export). */
  let onArea = null;

  function setSelecting(on, areaCallback = null) {
    onArea = on ? areaCallback : null;
    if (on && measuring) setMeasuring(false);
    if (on) routeTool.stop();
    if (on && pinning) setPinning(false);
    selecting = on;
    drag = null;
    corner = null;
    clearSelection();
    mapEl.classList.toggle('is-selecting', on);
    area.querySelector('[data-map="snapshot"]').setAttribute('aria-pressed', String(on && !onArea));
    on ? map.dragging.disable() : map.dragging.enable();
    if (!on) {
      showReadout(null);
      return;
    }
    toggleLayers(false);
    const action = (text, onclick) => h('button.btn-text', { type: 'button', text, onclick });
    showReadout(
      h(
        'div',
        null,
        h('div', {
          text: onArea
            ? 'סמן את האזור להורדה: גרור מלבן על המפה, או הקש על שתי פינות'
            : 'גרור מלבן על המפה, או הקש על שתי פינות',
        }),
        h(
          'div.readout-actions',
          null,
          action('כל התצוגה', () => finishSelection(rotation.viewBounds(), rotation.viewFrame())),
          points.length ? action('סביב הנקודות', () => finishSelection(pointsBounds(), pointsFrame())) : null,
          action('ביטול', () => setSelecting(false)),
        ),
      ),
    );
  }

  function pointsBounds() {
    const b = L.latLngBounds(points.map((p) => [p.lat, p.lon]));
    // A lone point, or points in a row, still get a sensible frame around them.
    const minSpan = 0.006;
    const c = b.getCenter();
    const dLat = Math.max(b.getNorth() - b.getSouth(), minSpan) * 0.65;
    const dLon = Math.max(b.getEast() - b.getWest(), minSpan) * 0.65;
    return L.latLngBounds([c.lat - dLat, c.lng - dLon], [c.lat + dLat, c.lng + dLon]);
  }

  /** The points' frame on a turned map: the screen rectangle around them, with a margin. */
  function pointsFrame() {
    const { bearing } = rotation;
    const turned = points.map((p) => rotate(map.project([p.lat, p.lon], 0), -bearing));
    const xs = turned.map((p) => p.x);
    const ys = turned.map((p) => p.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const c = map.unproject(L.point(rotate({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, bearing)), 0);
    const minSide = (0.006 * 256) / 360; // as in pointsBounds: 0.006 degrees, at zoom 0
    const side = (span) => Math.max(span, minSide) * 1.3;
    return { lat: c.lat, lon: c.lng, bearing, width: side(maxX - minX), height: side(maxY - minY) };
  }

  /** Outlines the area an image will show: north-up bounds, or a frame turned with the map. */
  function outline(area) {
    clearSelection();
    if (!('bearing' in area)) {
      L.rectangle(L.latLngBounds([area.south, area.west], [area.north, area.east]), selectionStyle()).addTo(
        selectionLayer,
      );
      return;
    }
    L.polygon(frameCorners(area), selectionStyle()).addTo(selectionLayer);
  }

  function frameCorners(area) {
    const c = map.project([area.lat, area.lon], 0);
    return [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([x, y]) => {
      const d = rotate({ x: (x * area.width) / 2, y: (y * area.height) / 2 }, area.bearing);
      return map.unproject(c.add([d.x, d.y]), 0);
    });
  }

  function finishSelection(bounds, frame) {
    const zoom = map.getZoom();
    // An image can be taken turned as the map is; areas for offline use are always north-up.
    const turned = !onArea && rotation.bearing ? frame : null;
    const target = onArea || options.onSnapshot;
    setSelecting(false);
    const area = { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() };
    outline(turned ?? area);
    target?.(area, zoom, turned);
  }

  mapEl.addEventListener('pointerdown', (e) => {
    activePointers.add(e.pointerId);
    if (!selecting || !e.isPrimary || activePointers.size > 1) {
      if (drag?.rect) selectionLayer.removeLayer(drag.rect);
      drag = null;
      return;
    }
    if (e.target.closest('.map-tools, .leaflet-control')) return;
    drag = { start: map.mouseEventToLatLng(e), x: e.clientX, y: e.clientY, moved: false, rect: null };
  });

  mapEl.addEventListener('pointermove', (e) => {
    if (!drag || activePointers.size > 1) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    drag.moved = true;
    const here = map.mouseEventToLatLng(e);
    const b = rotation.boundsBetween(drag.start, here);
    const corners = onArea
      ? [b.getSouthWest(), b.getNorthWest(), b.getNorthEast(), b.getSouthEast()]
      : frameCorners(rotation.frameBetween(drag.start, here));
    if (drag.rect) drag.rect.setLatLngs(corners);
    else drag.rect = L.polygon(corners, selectionStyle()).addTo(selectionLayer);
  });

  const endPointer = (e) => {
    activePointers.delete(e.pointerId);
    if (!drag || e.type === 'pointercancel') {
      drag = null;
      return;
    }
    const here = map.mouseEventToLatLng(e);
    const { start, moved } = drag;
    drag = null;
    if (moved) {
      finishSelection(rotation.boundsBetween(start, here), rotation.frameBetween(start, here));
      return;
    }
    if (!corner) {
      corner = here;
      L.circleMarker(here, {
        radius: 6,
        color: cssVar('--signal'),
        weight: 2,
        fillOpacity: 1,
        interactive: false,
      }).addTo(selectionLayer);
      showReadout(
        h(
          'div',
          null,
          h('div', { text: 'הקש על הפינה השנייה' }),
          h(
            'div.readout-actions',
            null,
            h('button.btn-text', { type: 'button', text: 'ביטול', onclick: () => setSelecting(false) }),
          ),
        ),
      );
      return;
    }
    finishSelection(rotation.boundsBetween(corner, here), rotation.frameBetween(corner, here));
  };
  mapEl.addEventListener('pointerup', endPointer);
  mapEl.addEventListener('pointercancel', endPointer);

  /* --------------------------------- pin -------------------------------- */
  // Move the map under a fixed crosshair and pin the point there: steadier than a long press,
  // and the crosshair's coordinate shows live, so it also reads coordinates off the map.
  let pinning = false;
  let pinned = 0;
  const pinCross = area.querySelector('#pinCross');

  function visibleCenter() {
    return map.containerPointToLatLng(rotation.toCanvas(visibleCenterPoint()));
  }

  function renderPin() {
    if (!pinning) return;
    const c = visibleCenter();
    const value = options.describe({ lat: c.lat, lon: c.lng });
    showReadout(
      h(
        'div.pin-readout',
        null,
        h('div', {
          text: pinned
            ? t('נעצת {what}. הזז את המפה לנקודה הבאה', { what: plural(pinned, 'נקודה אחת', '{n} נקודות') })
            : 'הזז את המפה כך שהכוונת על המקום',
        }),
        h('div.coord', { dir: 'ltr', text: value }),
        h(
          'div.readout-actions',
          null,
          h('button.btn.btn-primary', {
            type: 'button',
            text: 'נעץ כאן',
            onclick: () => {
              const at = visibleCenter();
              pinned++;
              options.onAdd(at.lat, at.lng);
              renderPin();
            },
          }),
          h('button.btn-text', {
            type: 'button',
            text: 'העתק',
            onclick: () => options.onCopy?.(value),
          }),
          h('button.btn-text', { type: 'button', text: 'סיום', onclick: () => setPinning(false) }),
        ),
      ),
    );
  }

  function setPinning(on) {
    if (on) {
      routeTool.stop();
      if (measuring) setMeasuring(false);
      if (selecting) setSelecting(false);
      toggleLayers(false);
    }
    pinning = on;
    pinned = 0;
    pinCross.hidden = !on;
    area.querySelector('[data-map="pin"]').setAttribute('aria-pressed', String(on));
    if (on) renderPin();
    else showReadout(null);
  }
  map.on('move', renderPin);

  /* ------------------------------- fullscreen --------------------------- */
  // The browser's own full screen (hides the address bar on phones). Where it isn't offered (iPhone
  // Safari) the button stays hidden.
  const fullscreenBtn = area.querySelector('[data-map="fullscreen"]');
  if (document.fullscreenEnabled) area.querySelector('#fullscreenGroup').hidden = false;
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else
      document.documentElement
        .requestFullscreen({ navigationUI: 'hide' })
        .catch(() => options.notify('מסך מלא לא זמין'));
  }
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    fullscreenBtn.setAttribute('aria-pressed', String(on));
    fullscreenBtn.replaceChildren(icon(on ? 'minimize-2' : 'maximize-2'));
    fullscreenBtn.setAttribute('aria-label', t(on ? 'צא ממסך מלא' : 'מסך מלא'));
  });

  /* ------------------------------- events ------------------------------- */
  area.querySelector('.map-tools').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-map]');
    if (!btn) return;
    const action = btn.dataset.map;
    if (action === 'zoomIn') map.zoomIn();
    if (action === 'zoomOut') map.zoomOut();
    if (action === 'fit') fit();
    if (action === 'locate') toggleLocate();
    if (action === 'measure') {
      if (selecting) setSelecting(false);
      setMeasuring(!measuring);
    }
    if (action === 'snapshot') setSelecting(!selecting || !!onArea);
    if (action === 'draw') routeTool.isDrawing() ? routeTool.stop() : routeTool.start();
    if (action === 'pin') setPinning(!pinning);
    if (action === 'record') options.onRecord();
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
    if (measuring || selecting || pinning || routeTool.isDrawing()) return;
    options.onAdd(e.latlng.lat, e.latlng.lng);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (measuring) setMeasuring(false);
      if (pinning) setPinning(false);
      if (selecting) setSelecting(false);
      routeTool.stop();
      toggleLayers(false);
    }
  });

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
      routeTool.refreshTheme();
      update(points, {});
    },
    /**
     * Tells the map which parts of it the search bar and the drawer cover, so framing and the pin
     * crosshair use the part that shows.
     * @param {{ top: number, right: number, bottom: number, left: number }} next
     */
    setInsets(next) {
      insets = next;
      renderPin();
      drawGrid();
    },
    /** Re-renders what depends on the coordinate format or the angle unit. */
    refreshFormat() {
      renderPin();
      showBearing(rotation.bearing);
    },
    clearSelection,
    outline,
    /**
     * Lets the user mark an area on the map (drag or two corners), as for the image export.
     * @param {(bounds: {south: number, west: number, north: number, east: number}, zoom: number) => void} done
     */
    selectArea(done) {
      setSelecting(true, done);
    },
    /** Frames an area and outlines it, until the next selection or clearSelection. */
    showArea(b) {
      clearSelection();
      const bounds = L.latLngBounds([b.south, b.west], [b.north, b.east]);
      L.rectangle(bounds, selectionStyle()).addTo(selectionLayer);
      frameOn([bounds.getSouthWest(), bounds.getNorthWest(), bounds.getNorthEast(), bounds.getSouthEast()]);
    },
    /** The base map on screen and the overlays turned on, for downloading an area. */
    shownSources() {
      return { base: baseSource, overlays: [...overlayLayers.keys()].map(getOverlay).filter(Boolean) };
    },
    /** Switches the base map, as the layers menu does. */
    setBase(id) {
      setBase(id);
      options.onSettings({ base: id });
    },
    /** Redraws the tiles, e.g. after kept tiles were deleted or loaded. */
    redrawTiles() {
      baseLayer?.redraw();
      fallbackLayer?.redraw();
      for (const layer of overlayLayers.values()) layer.redraw();
    },
    setRoutes: (routes) => routeTool.setRoutes(routes),
    /** The Leaflet map, for the navigation layer. */
    leaflet: map,
    centerOn,
    /** The direction at the top of the screen, in degrees. */
    get bearing() {
      return rotation.bearing;
    },
    /** Turns the map so that a direction is at the top, with a place in the middle. */
    orient: (deg, p) => rotation.orient(deg, L.latLng(p.lat, p.lon)),
    northUp: () => rotation.turnTo(0),
    /** Turns "my location" off (navigation shows the position itself). */
    stopLocate() {
      if (watchId != null) toggleLocate();
    },
    /** Continues drawing a route (or starts a new one without an id). */
    drawRoute: (id) => routeTool.start(id),
    focusRoute: (id) => routeTool.focus(id),
    /** What the image export needs to draw what the map shows. */
    snapshotContext() {
      return {
        source: baseSource,
        overlays: [...overlayLayers.keys()].map(getOverlay).filter(Boolean),
        polygons: settings.bereshitAll ? options.allPolygons : settings.bereshit === false ? [] : currentPolygons,
        route: !!settings.route,
        grid: settings.grid === 'utm' || settings.grid === 'itm' ? settings.grid : 'none',
      };
    },
    invalidate() {
      map.invalidateSize();
    },
  };
}
