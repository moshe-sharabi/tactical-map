/* global L -- Leaflet is loaded as a classic script from vendor/ */
/**
 * Turning the map. Leaflet only draws north-up, so it draws on a canvas larger than the screen and the
 * canvas is turned with CSS. Inside, Leaflet's own math stays true; what this module fixes is where the
 * screen meets it: pointer positions, dragging, arrow keys, the zoom box, tooltips and tile ranges.
 * While the map is north-up and at rest the canvas is exactly the screen's map area.
 *
 * It uses a few of Leaflet's internals (names starting with _); Leaflet is self-hosted at a fixed version.
 */
import { angleDiff, normalize } from '../core/nav.js';
import {
  TWIST_THRESHOLD,
  canvasToView,
  coverSize,
  createTwist,
  rotate,
  screenAngle,
  viewExtent,
  viewToCanvas,
} from '../core/rotation.js';

const ANIMATION_MS = 250;
/** How often the tiles and the grid catch up while the map turns. */
const SETTLE_MS = 150;
/** Moving the compass button further than this is a turn, not a tap. */
const DRAG_PX = 5;
const KEY_STEP = 15;

/**
 * @param {object} o
 * @param {any} o.map  the L.Map, on o.canvas
 * @param {HTMLElement} o.view  the map area on screen
 * @param {HTMLElement} o.canvas  the element that turns, inside o.view
 * @param {HTMLElement} o.button  the compass button
 * @param {() => {x: number, y: number}} o.middle  the middle of the uncovered part of the view
 * @param {() => void} o.onUser  the user is turning the map (stops turning with the heading)
 * @param {() => void} o.onTap  the compass was pressed while the map is north-up
 * @param {(bearing: number) => void} o.onChange
 */
export function createRotation(o) {
  const { map, view: viewEl, canvas } = o;
  let bearing = 0;
  let expanded = false;
  let gesture = false; // two fingers on the map, or a turn by mouse or compass
  let animation = 0;

  const measure = () => L.point(viewEl.clientWidth, viewEl.clientHeight);
  let view = measure();

  const toCanvas = (p) => L.point(viewToCanvas(p, view, map.getSize(), bearing));
  const toView = (p) => L.point(canvasToView(p, view, map.getSize(), bearing));
  const viewPoint = (e) => {
    const box = viewEl.getBoundingClientRect();
    return L.point(e.clientX - box.left, e.clientY - box.top);
  };

  /* ------------------------------- the canvas ------------------------------- */
  function sizeCanvas() {
    if (expanded) {
      const size = coverSize(view);
      Object.assign(canvas.style, {
        inset: 'auto',
        left: `${(view.x - size.x) / 2}px`,
        top: `${(view.y - size.y) / 2}px`,
        width: `${size.x}px`,
        height: `${size.y}px`,
      });
    } else for (const k of ['inset', 'left', 'top', 'width', 'height']) canvas.style[k] = '';
    map.invalidateSize();
  }

  function expand() {
    if (expanded) return;
    expanded = true;
    sizeCanvas();
  }

  const panning = () => !!map._panAnim?._inProgress;
  const dragging = () => !!map.dragging?.moving();

  /** Back to the plain canvas once the map is north-up and nothing moves. */
  let shrinkTimer = 0;
  function shrinkSoon() {
    clearTimeout(shrinkTimer);
    if (!expanded || bearing) return;
    shrinkTimer = setTimeout(() => {
      if (bearing) return;
      if (gesture || panning() || dragging() || map._animatingZoom) return shrinkSoon();
      expanded = false;
      sizeCanvas();
    }, 120);
  }

  new ResizeObserver(() => {
    view = measure();
    sizeCanvas();
  }).observe(viewEl);

  /* -------------------------------- turning -------------------------------- */
  // Lets the tiles, the lines and the grid catch up. Not during a pinch: Leaflet settles that itself.
  const settle = L.Util.throttle(() => {
    if (!map._animatingZoom && !pinch) map.fire('moveend');
  }, SETTLE_MS);

  let anchor = null; // what stayed in place in the last turn, so that small steps don't add up to a drift
  function anchorAt(p) {
    const pane = map._getMapPanePos();
    if (
      anchor &&
      anchor.zoom === map.getZoom() &&
      anchor.at.equals(p) &&
      anchor.pane.equals(pane) &&
      anchor.size.equals(map.getSize())
    )
      return anchor.latlng;
    return map.containerPointToLatLng(toCanvas(p));
  }

  /**
   * Turns the map, keeping a place where it is on screen (the middle of the uncovered part).
   * @param {number} deg
   * @param {{ latlng?: any, pinching?: boolean }} [opts]  latlng: bring this place to the middle;
   *   pinching: Leaflet's pinch keeps the ground under the fingers
   * @returns {boolean} false when it can't be done now (a zoom is under way)
   */
  function set(deg, { latlng, pinching = false } = {}) {
    if (map._animatingZoom) return false;
    let next = normalize(deg);
    if (Math.abs(angleDiff(next, 0)) < 0.05) next = 0;
    const turned = next !== bearing;
    if (!turned && !latlng) return true;
    if (panning()) map._panAnim.stop();
    if (next) expand();
    const at = L.point(o.middle());
    const keep = pinching ? null : (latlng ?? anchorAt(at));
    bearing = next;
    if (turned) {
      canvas.style.transform = bearing ? `rotate(${-bearing}deg)` : '';
      canvas.style.setProperty('--map-bearing', `${bearing}deg`);
      viewEl.classList.toggle('is-rotated', bearing !== 0);
      turnKeys();
    }
    if (keep) {
      const offset = map.latLngToContainerPoint(keep).subtract(toCanvas(at)).round();
      const moved = offset.x || offset.y;
      if (moved) map._rawPanBy(offset);
      anchor = { at, latlng: keep, pane: map._getMapPanePos(), zoom: map.getZoom(), size: map.getSize() };
      if (moved || turned) {
        map.fire('move');
        settle();
      }
    }
    if (turned) o.onChange(bearing);
    shrinkSoon();
    return true;
  }

  function stopAnimation() {
    cancelAnimationFrame(animation);
    animation = 0;
  }

  /** Turns the map smoothly, the short way round. */
  function turnTo(deg) {
    stopAnimation();
    const from = bearing;
    const by = angleDiff(deg, from);
    const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ANIMATION_MS;
    const start = performance.now();
    const step = () => {
      const k = ms ? Math.min(1, (performance.now() - start) / ms) : 1;
      const done = set(k === 1 ? deg : from + by * (1 - (1 - k) ** 3));
      animation = k < 1 || !done ? requestAnimationFrame(step) : 0;
    };
    step();
  }

  /* ------------------------- turning by hand: two fingers ------------------------- */
  const fingers = new Map();
  let pinch = null;
  const fingerAngle = () => screenAngle(...fingers.values());

  function endPinch() {
    if (!pinch) return;
    pinch = null;
    gesture = false;
    // Leaflet's pinch ends with its own zoom animation and moveend; without one, settle here.
    setTimeout(settle, 0);
    shrinkSoon();
  }

  viewEl.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch') return;
      if (e.isPrimary) fingers.clear();
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size !== 2) return endPinch();
      if (map._animatingZoom) return;
      stopAnimation();
      gesture = true;
      // The canvas must have its full size before Leaflet's pinch takes its starting point.
      expand();
      pinch = createTwist(fingerAngle(), bearing, TWIST_THRESHOLD);
    },
    true,
  );
  addEventListener(
    'pointermove',
    (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!pinch) return;
      const next = pinch(fingerAngle());
      if (next == null || next === bearing) return;
      o.onUser();
      set(next, { pinching: true });
    },
    true,
  );
  const lift = (e) => {
    if (fingers.delete(e.pointerId)) endPinch();
  };
  addEventListener('pointerup', lift, true);
  addEventListener('pointercancel', lift, true);

  /* --------------------- turning by hand: around a centre --------------------- */
  /** Follows a pointer around a centre until it is lifted. */
  function followAround(e, centre, slack, onEnd) {
    const at = (ev) => ({ x: ev.clientX, y: ev.clientY });
    const from = at(e);
    let twist = slack ? null : createTwist(screenAngle(centre, from), bearing);
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!twist) {
        if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < slack) return;
        twist = createTwist(screenAngle(centre, at(ev)), bearing);
      }
      stopAnimation();
      gesture = true;
      const next = twist(screenAngle(centre, at(ev)));
      if (next !== bearing) {
        o.onUser();
        set(next);
      }
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', end, true);
      removeEventListener('pointercancel', end, true);
      gesture = false;
      shrinkSoon();
      onEnd(!!twist);
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', end, true);
    addEventListener('pointercancel', end, true);
  }

  // Alt + drag with a mouse. Nothing else on the map may take the press: not a pan, a drawing or a click.
  let altDrag = false;
  viewEl.addEventListener(
    'pointerdown',
    (e) => {
      altDrag = e.pointerType === 'mouse' && e.button === 0 && e.altKey;
      if (!altDrag) return;
      e.stopImmediatePropagation();
      const box = viewEl.getBoundingClientRect();
      const m = o.middle();
      followAround(e, { x: box.left + m.x, y: box.top + m.y }, 0, () => {});
    },
    true,
  );
  for (const type of ['mousedown', 'click'])
    viewEl.addEventListener(
      type,
      (e) => {
        if (!altDrag) return;
        e.stopImmediatePropagation();
        e.preventDefault();
      },
      true,
    );

  /* ------------------------------- the compass ------------------------------ */
  let dragged = false;
  o.button.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragged = false;
    const box = o.button.getBoundingClientRect();
    followAround(e, { x: box.left + box.width / 2, y: box.top + box.height / 2 }, DRAG_PX, (turned) => {
      dragged = turned;
      // The click that follows a drag comes right away, if at all.
      setTimeout(() => (dragged = false), 0);
    });
  });
  o.button.addEventListener('click', () => {
    if (dragged) return;
    if (!bearing) return o.onTap();
    o.onUser();
    turnTo(0);
  });
  o.button.addEventListener('keydown', (e) => {
    const by = { ArrowRight: KEY_STEP, ArrowLeft: -KEY_STEP }[e.key];
    if (!by) return;
    e.preventDefault();
    stopAnimation();
    o.onUser();
    set(Math.round((bearing + by) / KEY_STEP) * KEY_STEP);
  });

  /* --------------------------- Leaflet on a turned canvas -------------------------- */
  map.mouseEventToContainerPoint = (e) => toCanvas(viewPoint(e));

  // Dragging the map or a point: the finger's way on screen, turned to the canvas.
  const dragMove = L.Draggable.prototype._onMove;
  L.Draggable.include({
    _onMove(e) {
      if (!bearing || !this._startPoint || e.touches?.length > 1) return dragMove.call(this, e);
      const p = e.touches?.length === 1 ? e.touches[0] : e;
      const d = rotate({ x: p.clientX - this._startPoint.x, y: p.clientY - this._startPoint.y }, bearing);
      // Leaflet takes the turned canvas's larger outline for a scale; it isn't scaled.
      this._parentScale = { x: 1, y: 1 };
      return dragMove.call(this, {
        clientX: this._startPoint.x + d.x,
        clientY: this._startPoint.y + d.y,
        type: e.type,
        target: e.target,
        preventDefault: () => e.preventDefault(),
      });
    },
  });

  // Arrow keys move the way they point on screen.
  function turnKeys() {
    const keys = map.keyboard;
    if (!keys) return;
    keys._setPanDelta(map.options.keyboardPanDelta);
    for (const code of Object.keys(keys._panKeys)) {
      const [x, y] = keys._panKeys[code];
      const d = rotate({ x, y }, bearing);
      keys._panKeys[code] = [d.x, d.y];
    }
  }

  // Shift + drag zooms to a box: the north-up box around what was marked on screen.
  const box = map.boxZoom;
  if (box) {
    const { _onMouseMove: boxMove, _onMouseUp: boxUp } = box;
    const around = () => L.bounds(boxCorners(toView(box._startPoint), toView(box._point)));
    box._onMouseMove = function (e) {
      boxMove.call(this, e);
      if (!bearing) return;
      const b = around();
      L.DomUtil.setPosition(this._box, b.min);
      this._box.style.width = `${b.getSize().x}px`;
      this._box.style.height = `${b.getSize().y}px`;
    };
    box._onMouseUp = function (e) {
      if (bearing && this._moved) {
        const b = around();
        this._startPoint = b.min;
        this._point = b.max;
      }
      boxUp.call(this, e);
    };
  }

  // A point focused with the keyboard is brought into view when it is off the screen.
  const panInside = map.panInside;
  map.panInside = function (latlng, opts) {
    if (!bearing) return panInside.call(this, latlng, opts);
    const p = toView(map.latLngToContainerPoint(latlng));
    const inside = p.x > 14 && p.y > 14 && p.x < view.x - 14 && p.y < view.y - 14;
    return inside ? this : this.panTo(latlng);
  };

  // Tooltips stay upright, above their place.
  const tooltipPosition = L.Tooltip.prototype._setPosition;
  L.Tooltip.include({
    _setPosition(pos) {
      tooltipPosition.call(this, pos);
      const { style } = this._container;
      style.transformOrigin = bearing ? '0 0' : '';
      style.marginTop = bearing ? '0' : '';
      if (bearing)
        style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) rotate(var(--map-bearing)) translate(-50%, calc(-100% - 6px))`;
    },
  });

  // Tiles only for what the screen shows, not for the corners of the canvas beyond it.
  const tileBounds = L.GridLayer.prototype._getTiledPixelBounds;
  L.GridLayer.include({
    _getTiledPixelBounds(center) {
      const b = tileBounds.call(this, center);
      if (!expanded) return b;
      const size = map.getSize();
      const shown = viewExtent(view, bearing);
      const half = b.getSize().divideBy(2);
      const cut = L.point(half.x * (1 - shown.x / size.x), half.y * (1 - shown.y / size.y));
      return L.bounds(b.min.add(cut), b.max.subtract(cut));
    },
  });

  /** The canvas points of the screen rectangle between two screen points. */
  function boxCorners(a, b) {
    return [
      [a.x, a.y],
      [b.x, a.y],
      [b.x, b.y],
      [a.x, b.y],
    ].map(([x, y]) => toCanvas({ x, y }));
  }

  const boundsOf = (a, b) => L.latLngBounds(boxCorners(a, b).map((p) => map.containerPointToLatLng(p)));

  /** The screen rectangle between two screen points, on the ground. @returns {import('../core/snapshot.js').Frame} */
  function frameOf(a, b) {
    const c = map.containerPointToLatLng(toCanvas({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }));
    const scale = 2 ** -map.getZoom();
    return {
      lat: c.lat,
      lon: c.lng,
      bearing,
      width: Math.abs(a.x - b.x) * scale,
      height: Math.abs(a.y - b.y) * scale,
    };
  }

  return {
    get bearing() {
      return bearing;
    },
    /** The size of the map area on screen. */
    get view() {
      return view;
    },
    toCanvas,
    toView,
    turnTo,
    /**
     * Turns with the heading and keeps a place in the middle. Waits while the user moves the map.
     * @param {number} deg
     * @param {any} latlng
     */
    orient(deg, latlng) {
      if (gesture || dragging()) return;
      stopAnimation();
      // Compass noise below a degree would keep the map trembling.
      set(Math.abs(angleDiff(deg, bearing)) < 1 ? bearing : deg, { latlng });
    },
    /** The rectangle on screen between two places at its opposite corners, turned as the map is. */
    frameBetween: (a, b) => frameOf(toView(map.latLngToContainerPoint(a)), toView(map.latLngToContainerPoint(b))),
    /** Everything on screen, turned as the map is. */
    viewFrame: () => frameOf({ x: 0, y: 0 }, view),
    /** The north-up bounds of everything on screen. */
    viewBounds: () => boundsOf({ x: 0, y: 0 }, view),
    /** The north-up bounds of the screen rectangle with two places at opposite corners. */
    boundsBetween(a, b) {
      if (!bearing) return L.latLngBounds(a, b);
      return boundsOf(toView(map.latLngToContainerPoint(a)), toView(map.latLngToContainerPoint(b)));
    },
  };
}
