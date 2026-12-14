/** The "map image" sheet: pick quality and what to draw, then render and download or share. */
import { LTR, estimateBytes, formatSizeRange, sourceAtZoom, sourceLabel } from '../core/layers.js';
import { defaultQuality, planSnapshot, qualityOptions } from '../core/snapshot.js';
import { formatDistance, inverse } from '../geo/measure.js';
import { plural, t, tr } from '../i18n/i18n.js';
import { h, icon } from './dom.js';
import { download, toast } from './feedback.js';
import { openSheet, whenClosed } from './sheets.js';
import { canvasToBlob, footerHeight, renderSnapshot } from './snapshot.js';

const pad2 = (n) => String(n).padStart(2, '0');

function intersects(poly, b) {
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const [lon, lat] of poly.coordinates) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    west = Math.min(west, lon);
    east = Math.max(east, lon);
  }
  return south <= b.north && north >= b.south && west <= b.east && east >= b.west;
}

/**
 * @param {object} ctx
 * @param {import('../core/snapshot.js').Bounds} ctx.bounds
 * @param {number} ctx.viewZoom
 * @param {{ source: object, overlays: object[], polygons: object[], route: boolean, grid?: string }} ctx.map  from map.snapshotContext()
 * @param {Array<{index: number, name: string, lat: number, lon: number}>} ctx.points
 * @param {import('../core/route.js').Route[]} [ctx.routes]  drawn routes
 * @param {(p: {lat: number, lon: number}) => string} ctx.describe
 * @param {string} ctx.fileName  without extension
 * @param {() => void} ctx.onClose
 */
export function openSnapshotSheet(ctx) {
  const { bounds, map } = ctx;
  const width = inverse({ lat: bounds.south, lon: bounds.west }, { lat: bounds.south, lon: bounds.east }).distance;
  const height = inverse({ lat: bounds.south, lon: bounds.west }, { lat: bounds.north, lon: bounds.west }).distance;
  const inArea = ctx.points.filter(
    (p) => p.lat >= bounds.south && p.lat <= bounds.north && p.lon >= bounds.west && p.lon <= bounds.east,
  );
  const polygons = map.polygons.filter((poly) => intersects(poly, bounds));
  const routes = (ctx.routes || []).filter((r) =>
    intersects({ coordinates: r.coords.map(([lat, lon]) => [lon, lat]) }, bounds),
  );

  // The caption strip's height depends on the final width; estimate it with a generous width.
  const options = qualityOptions(bounds, map.source, ctx.viewZoom, footerHeight(4000));
  let quality = defaultQuality(options, ctx.viewZoom);
  const state = {
    points: true,
    grid: map.grid || 'none',
    polygons: polygons.length > 0,
    route: map.route,
    routes: routes.length > 0,
  };
  let controller = null;

  const qualityList = h(
    'div.choice-list',
    { role: 'radiogroup', 'aria-label': 'איכות' },
    ...options.map((o) =>
      h(
        'label',
        null,
        h('input', {
          type: 'radio',
          name: 'quality',
          checked: o === quality,
          onchange: () => (quality = o),
        }),
        h(
          'span',
          null,
          h('strong', { text: o.name }),
          h('small', {
            text: `${LTR(`${o.width}×${o.height}`)} · ${t('{n} מ׳ לפיקסל', { n: o.mpp < 1 ? o.mpp.toFixed(2) : o.mpp.toFixed(1) })} · ${formatSizeRange(estimateBytes(map.source, o.width, o.height + footerHeight(o.width)))}`,
          }),
        ),
      ),
    ),
  );

  const check = (text, key, disabled = false) =>
    h(
      'label.check',
      null,
      h('input', { type: 'checkbox', checked: state[key], disabled, onchange: (e) => (state[key] = e.target.checked) }),
      h('span', { text }),
    );

  const gridSelect = h(
    'select',
    { 'aria-label': 'רשת קואורדינטות', onchange: (e) => (state.grid = e.target.value) },
    h('option', { value: 'none', text: 'בלי רשת' }),
    h('option', { value: 'utm', text: 'רשת UTM' }),
    h('option', { value: 'itm', text: 'רשת ITM' }),
  );
  gridSelect.value = state.grid;

  const progress = h('div.snapshot-progress', { role: 'status', 'aria-live': 'polite' });
  const bar = h('progress', { max: 1, value: 0, hidden: true });
  const shareSupported = typeof navigator.canShare === 'function' && typeof File === 'function';

  async function produce() {
    if (!quality) return null;
    controller?.abort();
    controller = new AbortController();
    const plan = planSnapshot(bounds, quality.zoom);
    // A very large area may need a zoom shallower than the map's tiles: its stand-in map is drawn.
    const source = sourceAtZoom(map.source, quality.zoom);
    const overlays = map.overlays.filter((o) => quality.zoom >= (o.minZoom ?? 0));
    const now = new Date();
    setBusy(true);
    bar.hidden = false;
    bar.value = 0;
    progress.textContent = t('טוען אריחי מפה…');
    try {
      const { canvas, failed } = await renderSnapshot({
        source,
        overlays,
        plan,
        bounds,
        points: state.points ? ctx.points : [],
        polygons: state.polygons ? polygons : [],
        route: state.route,
        routes: state.routes ? routes : [],
        grid: state.grid === 'none' ? null : state.grid,
        describe: ctx.describe,
        caption: {
          title: `${tr(source.name)} · ${LTR(source.provider)}${inArea.length ? ` · ${plural(inArea.length, 'נקודה אחת', '{n} נקודות')}` : ''}`,
          corners: t('צפון-מערב {nw}   ·   דרום-מזרח {se}', {
            nw: ctx.describe({ lat: bounds.north, lon: bounds.west }),
            se: ctx.describe({ lat: bounds.south, lon: bounds.east }),
          }),
          date: `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
        },
        signal: controller.signal,
        onProgress: (done, total) => {
          bar.value = done / total;
          progress.textContent = t('טוען אריחי מפה {done}/{total}', { done, total });
        },
      });
      progress.textContent = t('שומר תמונה…');
      const type = source.imagery ? 'image/jpeg' : 'image/png';
      const blob = await canvasToBlob(canvas, type, 0.9);
      canvas.width = 0; // free the memory now, not at the next GC
      const file = `${ctx.fileName}.${type === 'image/jpeg' ? 'jpg' : 'png'}`;
      progress.textContent = failed
        ? t('{n} אריחים לא נטענו ומופיעים באפור. נסה שוב או בחר מפה אחרת.', { n: failed })
        : t('מוכן: {file} · {size} MB', { file, size: (blob.size / 1e6).toFixed(1) });
      return { blob, file, type };
    } catch (err) {
      if (err?.name === 'AbortError') return null;
      progress.textContent = t('יצירת התמונה נכשלה. נסה איכות נמוכה יותר.');
      return null;
    } finally {
      bar.hidden = true;
      setBusy(false);
    }
  }

  const downloadBtn = h(
    'button.btn.btn-primary',
    {
      type: 'button',
      onclick: async () => {
        const out = await produce();
        if (!out) return;
        download(out.file, out.blob, out.type);
        toast(t('נשמר {file}', { file: out.file }));
      },
    },
    icon('download', 'icon-sm'),
    'הורד תמונה',
  );
  const shareBtn = shareSupported
    ? h(
        'button.btn',
        {
          type: 'button',
          onclick: async () => {
            const out = await produce();
            if (!out) return;
            const file = new File([out.blob], out.file, { type: out.type });
            if (!navigator.canShare({ files: [file] })) {
              download(out.file, out.blob, out.type);
              return;
            }
            try {
              await navigator.share({ files: [file] });
            } catch (err) {
              if (err?.name !== 'AbortError') download(out.file, out.blob, out.type);
            }
          },
        },
        icon('share-2', 'icon-sm'),
        'שתף',
      )
    : null;

  function setBusy(busy) {
    downloadBtn.disabled = busy;
    if (shareBtn) shareBtn.disabled = busy;
  }

  openSheet(
    'צילום מפה',
    h('p', {
      text: `${formatDistance(width)} × ${formatDistance(height)} · ${sourceLabel(map.source)}${
        map.overlays.length ? ` + ${map.overlays.map((o) => tr(o.name)).join(', ')}` : ''
      }`,
    }),
    options.length ? qualityList : h('p', { text: 'האזור גדול מדי לתמונה. סמן אזור קטן יותר או התרחק במפה.' }),
    h('h3', { text: 'בתמונה' }),
    h(
      'div.check-list',
      null,
      check(inArea.length ? `${t('נקודות עם שם ונ.צ.')} (${inArea.length})` : 'נקודות עם שם ונ.צ.', 'points'),
      check(
        polygons.length ? `${t('פוליגוני בראשית')} (${polygons.length})` : 'פוליגוני בראשית',
        'polygons',
        !polygons.length,
      ),
      check('קו בין הנקודות', 'route', ctx.points.length < 2),
      check(routes.length ? `${t('צירים')} (${routes.length})` : 'צירים', 'routes', !routes.length),
      gridSelect,
    ),
    h('p.snapshot-note', {
      text: 'בפינות התמונה: נ.צ. של שתי הפינות, קנה מידה, חץ צפון, מקור המפה ותאריך. המפה נטענת ישירות משרת המקור.',
    }),
    bar,
    progress,
    h('div.sheet-actions', null, downloadBtn, shareBtn),
  );
  if (!options.length) setBusy(true);
  whenClosed(() => {
    controller?.abort();
    ctx.onClose();
  });
}
