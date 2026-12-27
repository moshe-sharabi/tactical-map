/* global L -- Leaflet is loaded as a classic script from vendor/ */
/**
 * Drawn routes on the map: showing them, and drawing one by tapping vertices or by freehand
 * (finger or mouse). Freehand turns map panning off; two fingers still pinch-zoom.
 */
import { formatDistance } from '../geo/measure.js';
import {
  MAX_LABELED_LEGS,
  ROUTE_COLORS,
  arrowsAlong,
  newRouteId,
  nextRouteColor,
  nextRouteName,
  routeColor,
  routeLegs,
  routeLength,
  simplify,
} from '../core/route.js';
import { plural, t } from '../i18n/i18n.js';
import { h } from './dom.js';

/** Freehand samples closer than this on screen are skipped. */
const SAMPLE_PX = 4;
/** Freehand strokes are simplified to within this many screen pixels of what was drawn. */
const SMOOTH_PX = 2;
/** A stroke starting this close to the route's end continues it without a tiny joining leg. */
const SNAP_PX = 20;
/** Legs shorter than this on screen get no distance label (they would pile up). */
const LABEL_MIN_PX = 90;
/** Screen distance between direction arrows on a directed route. */
const ARROW_SPACING_PX = 110;

/**
 * A row of route colour swatches.
 * @param {string} current  hex of the chosen colour
 * @param {(hex: string) => void} onPick
 */
export function colorSwatches(current, onPick) {
  const row = h(
    'div.color-swatches',
    { role: 'radiogroup', 'aria-label': 'צבע הציר' },
    ...ROUTE_COLORS.map((c) =>
      h('button.swatch', {
        type: 'button',
        role: 'radio',
        title: c.name,
        'aria-label': c.name,
        'aria-checked': String(c.hex === current),
        style: `--swatch: ${c.hex}`,
        onclick: () => {
          for (const b of row.children) b.setAttribute('aria-checked', String(b.title === c.name));
          onPick(c.hex);
        },
      }),
    ),
  );
  return row;
}

/**
 * @param {object} o
 * @param {L.Map} o.map
 * @param {HTMLElement} o.mapEl
 * @param {HTMLElement} o.button        the toolbar button that toggles drawing
 * @param {(content: Node|null) => void} o.showReadout
 * @param {(name: string) => string} o.cssVar
 * @param {(deg: number) => string} o.bearingText
 * @param {(coords: Array<[number, number]>, opts: { padding: number, maxZoom: number }) => void} o.frameOn
 * @param {() => void} o.beforeStart    turns other map modes off
 * @param {(routes: import('../core/route.js').Route[]) => void} o.onChange
 */
export function createRouteTool(o) {
  const { map, mapEl } = o;
  const layer = L.layerGroup().addTo(map);
  const draftLayer = L.layerGroup().addTo(map);

  /** @type {import('../core/route.js').Route[]} */
  let routes = [];
  let draft = null; // { id, name, color, coords, steps: number[] } steps = coords.length before each action
  let mode = 'tap';
  let stroke = null; // { pointerId, coords, line, x, y }
  const pointers = new Set();

  // The red night theme keeps every line in its one colour.
  const color = (route) =>
    document.documentElement.dataset.theme === 'night' ? o.cssVar('--route') : routeColor(route);

  function label(html) {
    return L.divIcon({ className: '', html: `<span class="measure-label">${html}</span>`, iconSize: null });
  }

  const escapeHtml = (s) =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /** Arrows along a directed route, spaced on screen (so redrawn on zoom). */
  function drawArrows(target, route) {
    if (!route.directed || route.coords.length < 2) return;
    const points = route.coords.map((c) => map.latLngToLayerPoint(c));
    for (const a of arrowsAlong(points, ARROW_SPACING_PX)) {
      L.marker(map.layerPointToLatLng([a.x, a.y]), {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: 'route-arrow',
          iconSize: [22, 22],
          html: `<svg viewBox="0 0 16 16" style="transform: rotate(${a.angle.toFixed(1)}deg)"><path d="M3 2 L14 8 L3 14 L6 8 Z" fill="${color(route)}" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
        }),
      }).addTo(target);
    }
  }

  function drawLine(target, route, { interactive = false, dashed = false } = {}) {
    L.polyline(route.coords, { color: '#ffffff', weight: 7, opacity: 0.75, interactive: false }).addTo(target);
    const line = L.polyline(route.coords, {
      color: color(route),
      weight: 4,
      opacity: 0.95,
      dashArray: dashed ? '8 6' : undefined,
      interactive,
    }).addTo(target);
    drawArrows(target, route);
    return line;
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
        color: color(draft),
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
      const line = drawLine(layer, r, { interactive: true });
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
    if (draft.coords.length > 1) drawLine(draftLayer, draft, { dashed: true });
    if (draft.coords.length <= 60) vertexDots(draftLayer, draft.coords);
    else vertexDots(draftLayer, [draft.coords[0], draft.coords.at(-1)]);
    drawLegLabels(draftLayer, draft.coords);
    renderReadout();
  }

  // The drawing panel is built once per drawing and then only updated, so typing the name is never
  // interrupted by a redraw.
  let panel = null;

  function buildPanel() {
    const btn = (text, onclick) => h('button.btn-text', { type: 'button', text, onclick });
    const modeBtn = (id, text) =>
      h('button.seg', { type: 'button', text, 'data-mode': id, onclick: () => setMode(id) });
    const nameInput = h('input.route-name-field', {
      type: 'text',
      value: draft.name,
      maxlength: 80,
      'aria-label': 'שם הציר',
      enterkeyhint: 'done',
      onfocus: (e) => e.target.select(),
      oninput: (e) => (draft.name = e.target.value),
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.stopPropagation();
          e.target.blur();
        }
      },
    });
    const status = h('div.route-status');
    const finishBtn = btn('סיום', finish);
    const undoBtn = btn('בטל אחרון', undo);
    const modes = h(
      'div.seg-group',
      { role: 'group', 'aria-label': 'אופן ציור' },
      modeBtn('tap', 'נקודות'),
      modeBtn('free', 'חופשי'),
    );
    const directed = h(
      'label.route-directed',
      null,
      h('input', {
        type: 'checkbox',
        checked: !!draft.directed,
        onchange: (e) => {
          draft.directed = e.target.checked;
          renderDraft();
        },
      }),
      h('span', { text: 'כיווני' }),
    );
    const root = h(
      'div.route-readout',
      null,
      h('div.route-head', null, nameInput, modes),
      h(
        'div.route-style',
        null,
        colorSwatches(draft.color, (hex) => {
          draft.color = hex;
          renderDraft();
        }),
        directed,
      ),
      status,
      h('div.readout-actions', null, finishBtn, undoBtn, btn('ביטול', cancel)),
    );
    panel = { root, status, finishBtn, undoBtn, modes };
    o.showReadout(root);
  }

  function renderReadout() {
    if (!draft) return;
    if (!panel) buildPanel();
    const legs = routeLegs(draft.coords);
    const last = legs.at(-1);
    panel.status.textContent = !draft.coords.length
      ? mode === 'tap'
        ? t('הקש על המפה נקודה אחר נקודה לאורך הציר')
        : t('צייר באצבע (או בעכבר) לאורך הציר. שתי אצבעות מזיזות ומגדילות.')
      : legs.length
        ? `${formatDistance(routeLength(draft.coords))} · ${plural(legs.length, 'מקטע אחד', '{n} מקטעים')}${
            last && legs.length <= MAX_LABELED_LEGS
              ? t(' · אחרון: {d}, {b}', { d: formatDistance(last.distance), b: o.bearingText(last.bearing) })
              : ''
          }`
        : t('המשך: עוד נקודה');
    panel.finishBtn.disabled = draft.coords.length < 2;
    panel.undoBtn.disabled = !draft.steps.length;
    for (const b of panel.modes.children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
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
          text: `${formatDistance(routeLength(r.coords))} · ${plural(legs.length, 'מקטע אחד', '{n} מקטעים')}`,
        }),
        colorSwatches(routeColor(r), (hex) => recolor(r.id, hex)),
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

  function recolor(id, hex) {
    setRoutes(routes.map((r) => (r.id === id ? { ...r, color: hex } : r)));
    o.onChange(routes);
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
      ? {
          id: existing.id,
          name: existing.name,
          color: routeColor(existing),
          directed: !!existing.directed,
          coords: existing.coords.slice(),
          steps: [],
        }
      : { id: newRouteId(routes), name: nextRouteName(routes), color: nextRouteColor(routes), coords: [], steps: [] };
    panel = null;
    o.button.setAttribute('aria-pressed', 'true');
    map.getContainer().style.cursor = 'crosshair';
    setMode(mode);
    render();
  }

  function stop() {
    draft = null;
    panel = null;
    stroke = null;
    mapEl.classList.remove('is-drawing');
    map.getContainer().style.cursor = '';
    map.dragging.enable();
    o.button.setAttribute('aria-pressed', 'false');
    o.showReadout(null);
    render();
  }

  function finish() {
    if (!draft || draft.coords.length < 2) return;
    const name = draft.name.trim().slice(0, 80) || nextRouteName(routes.filter((r) => r.id !== draft.id));
    const saved = { id: draft.id, name, color: draft.color, coords: draft.coords };
    if (draft.directed) saved.directed = true;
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
    else stroke.line = L.polyline(joined, { color: color(draft), weight: 4, interactive: false }).addTo(draftLayer);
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
      o.frameOn(r.coords, { padding: 48, maxZoom: 16 });
      if (!draft) showRoute(id);
    },
    refreshTheme: render,
    bounds: () => routes.flatMap((r) => r.coords),
  };
}
