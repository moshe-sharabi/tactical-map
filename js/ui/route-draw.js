/* global L -- Leaflet is loaded as a classic script from vendor/ */
/**
 * Drawn routes on the map: showing them, and drawing one by tapping vertices or by freehand
 * (finger or mouse). Freehand turns map panning off; two fingers still pinch-zoom.
 */
import { formatDistance } from '../geo/measure.js';
import { MAX_LABELED_LEGS, newRouteId, nextRouteName, routeLegs, routeLength, simplify } from '../core/route.js';
import { h } from './dom.js';

/** Freehand samples closer than this on screen are skipped. */
const SAMPLE_PX = 4;
/** Freehand strokes are simplified to within this many screen pixels of what was drawn. */
const SMOOTH_PX = 2;
/** A stroke starting this close to the route's end continues it without a tiny joining leg. */
const SNAP_PX = 20;
/** Legs shorter than this on screen get no distance label (they would pile up). */
const LABEL_MIN_PX = 90;

/**
 * @param {object} o
 * @param {L.Map} o.map
 * @param {HTMLElement} o.mapEl
 * @param {HTMLElement} o.button        the toolbar button that toggles drawing
 * @param {(content: Node|null) => void} o.showReadout
 * @param {(name: string) => string} o.cssVar
 * @param {(deg: number) => string} o.bearingText
 * @param {() => void} o.beforeStart    turns other map modes off
 * @param {(routes: import('../core/route.js').Route[]) => void} o.onChange
 */
export function createRouteTool(o) {
  const { map, mapEl } = o;
  const layer = L.layerGroup().addTo(map);
  const draftLayer = L.layerGroup().addTo(map);

  /** @type {import('../core/route.js').Route[]} */
  let routes = [];
  let draft = null; // { id, name, coords, steps: number[] } steps = coords.length before each action
  let mode = 'tap';
  let stroke = null; // { pointerId, coords, line, x, y }
  const pointers = new Set();

  const color = () => o.cssVar('--route') || o.cssVar('--signal');

  function label(html) {
    return L.divIcon({ className: '', html: `<span class="measure-label">${html}</span>`, iconSize: null });
  }

  const escapeHtml = (s) =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function drawLine(target, coords, { interactive = false, dashed = false } = {}) {
    L.polyline(coords, { color: '#ffffff', weight: 7, opacity: 0.75, interactive: false }).addTo(target);
    return L.polyline(coords, {
      color: color(),
      weight: 4,
      opacity: 0.95,
      dashArray: dashed ? '8 6' : undefined,
      interactive,
    }).addTo(target);
  }

  function drawLegLabels(target, coords) {
    const legs = routeLegs(coords);
    legs.forEach((leg, i) => {
      const [a, b] = [coords[i], coords[i + 1]];
      if (map.latLngToLayerPoint(a).distanceTo(map.latLngToLayerPoint(b)) < LABEL_MIN_PX) return;
      L.marker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], {
        interactive: false,
        keyboard: false,
        icon: label(`${formatDistance(leg.distance)} · ${o.bearingText(leg.bearing)}`),
      }).addTo(target);
    });
  }

  function vertexDots(target, coords) {
    for (const c of coords)
      L.circleMarker(c, {
        radius: 4,
        color: color(),
        weight: 2,
        fillColor: o.cssVar('--surface'),
        fillOpacity: 1,
        interactive: false,
      }).addTo(target);
  }

  function render() {
    layer.clearLayers();
    for (const r of routes) {
      if (draft && draft.id === r.id) continue;
      const line = drawLine(layer, r.coords, { interactive: true });
      line.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        if (!draft) showRoute(r.id);
      });
      drawLegLabels(layer, r.coords);
      L.marker(r.coords.at(-1), {
        interactive: false,
        keyboard: false,
        icon: label(`${escapeHtml(r.name)} · ${formatDistance(routeLength(r.coords))}`),
      }).addTo(layer);
    }
    renderDraft();
  }

  function renderDraft() {
    draftLayer.clearLayers();
    if (!draft) return;
    if (draft.coords.length > 1) drawLine(draftLayer, draft.coords, { dashed: true });
    if (draft.coords.length <= 60) vertexDots(draftLayer, draft.coords);
    else vertexDots(draftLayer, [draft.coords[0], draft.coords.at(-1)]);
    drawLegLabels(draftLayer, draft.coords);
    renderReadout();
  }

  function renderReadout() {
    const legs = routeLegs(draft.coords);
    const last = legs.at(-1);
    const btn = (text, onclick, extra = {}) => h('button.btn-text', { type: 'button', text, onclick, ...extra });
    const modeBtn = (id, text) =>
      h('button.seg', {
        type: 'button',
        text,
        'aria-pressed': String(mode === id),
        onclick: () => setMode(id),
      });
    o.showReadout(
      h(
        'div.route-readout',
        null,
        h(
          'div.route-head',
          null,
          h('strong', { text: draft.name }),
          h(
            'div.seg-group',
            { role: 'group', 'aria-label': 'אופן ציור' },
            modeBtn('tap', 'נקודות'),
            modeBtn('free', 'חופשי'),
          ),
        ),
        h('div', {
          text: !draft.coords.length
            ? mode === 'tap'
              ? 'הקש על המפה נקודה אחר נקודה לאורך הציר'
              : 'צייר באצבע (או בעכבר) לאורך הציר. שתי אצבעות מזיזות ומגדילות.'
            : legs.length
              ? `${formatDistance(routeLength(draft.coords))} · ${legs.length === 1 ? 'מקטע אחד' : `${legs.length} מקטעים`}${
                  last && legs.length <= MAX_LABELED_LEGS
                    ? ` · אחרון: ${formatDistance(last.distance)}, ${o.bearingText(last.bearing)}`
                    : ''
                }`
              : 'המשך: עוד נקודה',
        }),
        h(
          'div.readout-actions',
          null,
          btn('סיום', finish, { disabled: draft.coords.length < 2 }),
          btn('בטל אחרון', undo, { disabled: !draft.steps.length }),
          btn('ביטול', cancel),
        ),
      ),
    );
  }

  function showRoute(id) {
    const r = routes.find((x) => x.id === id);
    if (!r) return;
    const legs = routeLegs(r.coords);
    o.showReadout(
      h(
        'div.route-readout',
        null,
        h('strong', { text: r.name }),
        h('div', {
          text: `${formatDistance(routeLength(r.coords))} · ${legs.length === 1 ? 'מקטע אחד' : `${legs.length} מקטעים`}`,
        }),
        h(
          'div.readout-actions',
          null,
          h('button.btn-text', { type: 'button', text: 'המשך ציור', onclick: () => start(r.id) }),
          h('button.btn-text', {
            type: 'button',
            text: 'מחק',
            onclick: () => {
              setRoutes(routes.filter((x) => x.id !== r.id));
              o.onChange(routes);
              o.showReadout(null);
            },
          }),
          h('button.btn-text', { type: 'button', text: 'סגור', onclick: () => o.showReadout(null) }),
        ),
      ),
    );
  }

  function setMode(next) {
    mode = next;
    const free = !!draft && mode === 'free';
    mapEl.classList.toggle('is-drawing', free);
    free ? map.dragging.disable() : map.dragging.enable();
    renderReadout();
  }

  /** @param {string} [id] continue this route instead of starting a new one */
  function start(id) {
    o.beforeStart();
    const existing = id && routes.find((r) => r.id === id);
    draft = existing
      ? { id: existing.id, name: existing.name, coords: existing.coords.slice(), steps: [] }
      : { id: newRouteId(routes), name: nextRouteName(routes), coords: [], steps: [] };
    o.button.setAttribute('aria-pressed', 'true');
    mapEl.style.cursor = 'crosshair';
    setMode(mode);
    render();
  }

  function stop() {
    draft = null;
    stroke = null;
    mapEl.classList.remove('is-drawing');
    mapEl.style.cursor = '';
    map.dragging.enable();
    o.button.setAttribute('aria-pressed', 'false');
    o.showReadout(null);
    render();
  }

  function finish() {
    if (!draft || draft.coords.length < 2) return;
    const saved = { id: draft.id, name: draft.name, coords: draft.coords };
    const i = routes.findIndex((r) => r.id === saved.id);
    routes = i >= 0 ? routes.map((r, j) => (j === i ? saved : r)) : [...routes, saved];
    stop();
    o.onChange(routes);
  }

  function cancel() {
    stop();
  }

  function undo() {
    if (!draft?.steps.length) return;
    draft.coords.length = draft.steps.pop();
    renderDraft();
  }

  function add(coords) {
    if (!coords.length) return;
    draft.steps.push(draft.coords.length);
    draft.coords.push(...coords);
    renderDraft();
  }

  // Which legs have room for a label depends on the zoom.
  map.on('zoomend', render);

  /* ------------------------------ input ------------------------------- */
  map.on('click', (e) => {
    if (draft && mode === 'tap') add([[e.latlng.lat, e.latlng.lng]]);
  });

  const metersPerPixel = () =>
    (40075016.686 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / 2 ** (map.getZoom() + 8);

  mapEl.addEventListener('pointerdown', (e) => {
    pointers.add(e.pointerId);
    if (!draft || mode !== 'free') return;
    if (pointers.size > 1) {
      // A second finger: this is a pan or pinch, not drawing. Drop what the first finger began
      // (it may not have moved yet, so there may be no line).
      if (stroke?.line) draftLayer.removeLayer(stroke.line);
      stroke = null;
      return;
    }
    if (e.target.closest('.map-tools, .leaflet-control, .map-readout')) return;
    const ll = map.mouseEventToLatLng(e);
    const end = draft.coords.at(-1);
    const snapped = end && map.latLngToContainerPoint(end).distanceTo(map.mouseEventToContainerPoint(e)) < SNAP_PX;
    stroke = {
      pointerId: e.pointerId,
      coords: snapped ? [] : [[ll.lat, ll.lng]],
      x: e.clientX,
      y: e.clientY,
      line: null,
    };
  });

  mapEl.addEventListener('pointermove', (e) => {
    if (!stroke || e.pointerId !== stroke.pointerId) return;
    if (Math.hypot(e.clientX - stroke.x, e.clientY - stroke.y) < SAMPLE_PX) return;
    stroke.x = e.clientX;
    stroke.y = e.clientY;
    const ll = map.mouseEventToLatLng(e);
    stroke.coords.push([ll.lat, ll.lng]);
    const joined = draft.coords.length ? [draft.coords.at(-1), ...stroke.coords] : stroke.coords;
    if (joined.length < 2) return;
    if (stroke.line) stroke.line.setLatLngs(joined);
    else stroke.line = L.polyline(joined, { color: color(), weight: 4, interactive: false }).addTo(draftLayer);
  });

  const endStroke = (e) => {
    pointers.delete(e.pointerId);
    if (!stroke || e.pointerId !== stroke.pointerId) return;
    const done = stroke;
    stroke = null;
    if (e.type === 'pointercancel') {
      if (done.line) draftLayer.removeLayer(done.line);
      return;
    }
    if (done.line) draftLayer.removeLayer(done.line);
    // A tap in freehand mode adds a single vertex, like tap mode.
    add(done.coords.length > 1 ? simplify(done.coords, metersPerPixel() * SMOOTH_PX) : done.coords);
  };
  // On the window: a finger lifted over the readout or a button must still count as lifted.
  addEventListener('pointerup', endStroke);
  addEventListener('pointercancel', endStroke);

  function setRoutes(next) {
    routes = next;
    if (draft && !routes.some((r) => r.id === draft.id) && draft.steps.length === 0 && draft.coords.length) stop();
    else render();
  }

  return {
    setRoutes,
    /** Starts drawing a new route, or continues the route with this id. */
    start,
    stop: () => draft && cancel(),
    isDrawing: () => !!draft,
    /** Frames a route on the map and shows its summary. */
    focus(id) {
      const r = routes.find((x) => x.id === id);
      if (!r) return;
      map.fitBounds(L.latLngBounds(r.coords), { padding: [48, 48], maxZoom: 16 });
      if (!draft) showRoute(id);
    },
    refreshTheme: render,
    bounds: () => routes.flatMap((r) => r.coords),
  };
}
