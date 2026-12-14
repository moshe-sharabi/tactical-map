/**
 * The drawer over the bottom of the map (a floating side panel on wide screens) with three heights:
 * peek (just its summary line), half and full. Drag its head with a finger or the mouse, or tap the
 * grip to switch between peek and half.
 */

/** @typedef {'peek'|'half'|'full'} Snap */

const SNAPS = /** @type {Snap[]} */ (['peek', 'half', 'full']);
/** Finger speed (px/ms) that throws the drawer to the next height in that direction. */
const FLING = 0.45;

/**
 * @param {object} o
 * @param {HTMLElement} o.app      gets --drawer-h
 * @param {HTMLElement} o.drawer
 * @param {HTMLElement} o.head     the draggable part
 * @param {HTMLElement} o.grip     tap target
 * @param {HTMLElement} o.topBar   the drawer stops below it
 * @param {(snap: Snap, height: number) => void} o.onChange
 */
export function createDrawer(o) {
  const wide = matchMedia('(min-width: 960px)');
  /** @type {Snap} */
  let snap = /** @type {Snap} */ (o.drawer.dataset.snap) || 'peek';

  function heights() {
    const appH = o.app.clientHeight;
    const peek = o.head.offsetHeight + parseFloat(getComputedStyle(o.drawer).paddingBottom || '0');
    const gap = wide.matches ? 24 : 0;
    const bar = (typeof o.topBar === 'function' ? o.topBar() : o.topBar).getBoundingClientRect();
    const top = wide.matches ? bar.bottom + 12 : bar.bottom + 8;
    const full = Math.max(peek, appH - top - gap / 2);
    const half = Math.min(full, Math.max(peek, Math.round(appH * (wide.matches ? 0.55 : 0.48))));
    return { peek, half, full };
  }

  function apply(height) {
    o.app.style.setProperty('--drawer-h', `${Math.round(height)}px`);
  }

  /** @param {Snap} next */
  function setSnap(next) {
    snap = next;
    o.drawer.dataset.snap = next;
    o.grip.setAttribute('aria-expanded', String(next !== 'peek'));
    const h = heights()[next];
    apply(h);
    o.onChange(next, h);
  }

  /* ------------------------------- dragging ------------------------------- */
  let drag = null; // { id, y, start, moved, lastY, lastT, v }

  o.head.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || e.target.closest('.drawer-actions')) return;
    drag = {
      id: e.pointerId,
      y: e.clientY,
      start: heights()[snap],
      moved: false,
      lastY: e.clientY,
      lastT: e.timeStamp,
      v: 0,
    };
    o.head.setPointerCapture(e.pointerId);
  });

  o.head.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = drag.y - e.clientY;
    if (!drag.moved && Math.abs(dy) < 6) return;
    if (!drag.moved) o.drawer.classList.add('is-dragging');
    drag.moved = true;
    const { peek, full } = heights();
    apply(Math.min(full, Math.max(peek, drag.start + dy)));
    const dt = e.timeStamp - drag.lastT;
    if (dt > 0) drag.v = (drag.lastY - e.clientY) / dt;
    drag.lastY = e.clientY;
    drag.lastT = e.timeStamp;
  });

  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    o.drawer.classList.remove('is-dragging');
    if (!d.moved) {
      if (e.type === 'pointerup') setSnap(snap === 'peek' ? 'half' : 'peek');
      return;
    }
    const hs = heights();
    const now = d.start + (d.y - e.clientY);
    let i = SNAPS.indexOf(
      SNAPS.reduce((best, s) => (Math.abs(hs[s] - now) < Math.abs(hs[best] - now) ? s : best), 'peek'),
    );
    if (d.v > FLING && hs[SNAPS[i]] <= now) i = Math.min(2, i + 1);
    if (d.v < -FLING && hs[SNAPS[i]] >= now) i = Math.max(0, i - 1);
    setSnap(SNAPS[i]);
  };
  o.head.addEventListener('pointerup', end);
  o.head.addEventListener('pointercancel', end);

  // Keyboard: the grip is a button.
  o.grip.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') setSnap(SNAPS[Math.min(2, SNAPS.indexOf(snap) + 1)]);
    if (e.key === 'ArrowDown') setSnap(SNAPS[Math.max(0, SNAPS.indexOf(snap) - 1)]);
  });
  o.grip.addEventListener('click', (e) => {
    // Pointer taps are handled on pointerup; this is for the keyboard (Enter/Space).
    if (e.detail === 0) setSnap(snap === 'peek' ? 'half' : 'peek');
  });

  new ResizeObserver(() => setSnap(snap)).observe(o.app);

  return {
    setSnap,
    get snap() {
      return snap;
    },
    /** Opens the drawer at least to half height. */
    open() {
      if (snap === 'peek') setSnap('half');
    },
  };
}
