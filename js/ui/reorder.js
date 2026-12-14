/**
 * Drag to reorder a list by a handle, with a finger or the mouse. The other items slide aside to show
 * where the dragged one will land, and the list scrolls when the finger nears its edge.
 */

const EDGE = 48; // px from the scroller's edge where auto-scroll starts
const SPEED = 12; // px per frame at the very edge

/**
 * @param {HTMLElement} list       a stable element holding the <ol> (which may be re-rendered)
 * @param {object} o
 * @param {string} o.handle        selector of the drag handle inside an item
 * @param {HTMLElement} o.scroller the element that scrolls the list
 * @param {(from: number, to: number) => void} o.onMove
 */
export function makeSortable(list, o) {
  let drag = null;

  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest(o.handle);
    if (!handle || e.button > 0) return;
    const item = handle.closest('li');
    const items = [...item.parentElement.children];
    const from = items.indexOf(item);
    if (from < 0 || items.length < 2) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const rects = items.map((el) => el.getBoundingClientRect());
    drag = {
      id: e.pointerId,
      handle,
      item,
      items,
      from,
      to: from,
      rects,
      height: rects[from].height,
      startY: e.clientY,
      y: e.clientY,
      startScroll: o.scroller.scrollTop,
      raf: 0,
    };
    item.classList.add('is-lifted');
    item.parentElement.classList.add('is-sorting');
  });

  function layout() {
    const d = drag;
    const dy = d.y - d.startY + (o.scroller.scrollTop - d.startScroll);
    d.item.style.transform = `translateY(${dy}px)`;
    const mid = d.rects[d.from].top + d.height / 2 + dy;
    let to = d.from;
    d.rects.forEach((r, i) => {
      if (i === d.from) return;
      const m = r.top + r.height / 2;
      if (i > d.from && mid > m) to = Math.max(to, i);
      if (i < d.from && mid < m) to = Math.min(to, i);
    });
    d.to = to;
    d.items.forEach((el, i) => {
      if (i === d.from) return;
      const shift =
        d.from < to && i > d.from && i <= to ? -d.height : to < d.from && i >= to && i < d.from ? d.height : 0;
      el.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }

  function autoscroll() {
    if (!drag) return;
    const box = o.scroller.getBoundingClientRect();
    const up = drag.y - box.top;
    const down = box.bottom - drag.y;
    const step = up < EDGE ? -SPEED * (1 - up / EDGE) : down < EDGE ? SPEED * (1 - down / EDGE) : 0;
    if (step) {
      o.scroller.scrollTop += step;
      layout();
    }
    drag.raf = requestAnimationFrame(autoscroll);
  }

  list.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.y = e.clientY;
    layout();
    if (!drag.raf) drag.raf = requestAnimationFrame(autoscroll);
  });

  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { from, to, items, item, raf } = drag;
    cancelAnimationFrame(raf);
    drag = null;
    for (const el of items) el.style.transform = '';
    item.classList.remove('is-lifted');
    item.parentElement?.classList.remove('is-sorting');
    if (e.type === 'pointerup' && to !== from) o.onMove(from, to);
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
}
