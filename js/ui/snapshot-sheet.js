/** The "map image" sheet: pick quality and what to draw, then render and download or share. */
import { LTR, estimateBytes, formatSizeRange, sourceAtZoom, sourceLabel } from '../core/layers.js';
import {
  HEAVY_BYTES,
  TILE_SIZE,
  defaultQuality,
  frameBounds,
  fromImage,
  metersPerPixel,
  planSnapshot,
  qualityOptions,
  toImage,
} from '../core/snapshot.js';
import { formatDistance, inverse } from '../geo/measure.js';
import { plural, t, tr } from '../i18n/i18n.js';
import { h, icon, parts } from './dom.js';
import { download, toast } from './feedback.js';
import { openSheet, whenClosed } from './sheets.js';
import { canvasToBlob, footerHeight, renderLargeSnapshot, renderSnapshot } from './snapshot.js';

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
 * @param {import('../core/snapshot.js').Frame|null} [ctx.frame]  the marked area turned as the map is, on a turned map
 * @param {(area: import('../core/snapshot.js').Bounds | import('../core/snapshot.js').Frame) => void} ctx.onArea  outlines what
 *   the image will show
 * @param {(deg: number) => string} ctx.bearingText
 * @param {number} ctx.viewZoom
 * @param {{ source: object, overlays: object[], polygons: object[], route: boolean, grid?: string }} ctx.map  from map.snapshotContext()
 * @param {Array<{index: number, name: string, lat: number, lon: number}>} ctx.points
 * @param {import('../core/route.js').Route[]} [ctx.routes]  drawn routes
 * @param {(p: {lat: number, lon: number}) => string} ctx.describe
 * @param {string} ctx.fileName  without extension
 * @param {() => void} ctx.onClose
 */
export function openSnapshotSheet(ctx) {
  const { map, frame = null } = ctx;
  // On a turned map the image is what was marked on screen, turned as it is, unless aligned to north.
  const alignedArea = () => ({ area: ctx.bounds, bounds: ctx.bounds });
  const turnedArea = () => ({ area: frame, bounds: frameBounds(frame) });
  let { area, bounds } = frame ? turnedArea() : alignedArea();

  /** Width and height on the ground, in meters. */
  function groundSize() {
    if ('bearing' in area) {
      const mpp = metersPerPixel(area.lat, 0);
      return [area.width * mpp, area.height * mpp];
    }
    const sw = { lat: bounds.south, lon: bounds.west };
    return [
      inverse(sw, { lat: bounds.south, lon: bounds.east }).distance,
      inverse(sw, { lat: bounds.north, lon: bounds.west }).distance,
    ];
  }
  // What the marks list offers is counted once, on everything that was marked.
  const wide = ctx.bounds;
  const pointsIn = () => {
    const plan = planSnapshot(area, 12);
    return ctx.points.filter((p) => {
      const at = toImage(plan, p.lat, p.lon);
      return at.x >= 0 && at.y >= 0 && at.x <= plan.width && at.y <= plan.height;
    });
  };
  const inArea = ctx.points.filter(
    (p) => p.lat >= wide.south && p.lat <= wide.north && p.lon >= wide.west && p.lon <= wide.east,
  );
  const polygons = map.polygons.filter((poly) => intersects(poly, wide));
  const routes = (ctx.routes || []).filter((r) =>
    intersects({ coordinates: r.coords.map(([lat, lon]) => [lon, lat]) }, wide),
  );

  let options = [];
  let quality = null;
  const state = {
    points: true,
    grid: map.grid || 'none',
    polygons: polygons.length > 0,
    route: map.route,
    routes: routes.length > 0,
  };
  let controller = null;

  const sizeOf = (o) => estimateBytes(map.source, o.width, o.height + footerHeight(o.width));
  const available = (o) => !o.tooBig && !(o.large && map.source.noBulk);
  const heavy = (o) => !!o && (o.large || sizeOf(o)[1] >= HEAVY_BYTES);
  // Volunteer-run servers aren't asked for the thousands of tiles of a large image.
  const largeOverlays = map.overlays.filter((o) => !o.noBulk);

  const summary = h('p');
  const qualityList = h('div.choice-list', { role: 'radiogroup', 'aria-label': 'איכות' });
  const warning = h('div.notice.snapshot-warning', { role: 'status', hidden: true });

  function describeOption(o) {
    if (o.large && map.source.noBulk) return t('המפה הזו לא מאפשרת תמונה כל כך גדולה. בחר מפת בסיס אחרת בשכבות.');
    if (o.tooBig) return t('גדול מדי ({size} פיקסלים). סמן אזור קטן יותר.', { size: LTR(`${o.width}×${o.height}`) });
    return `${LTR(`${o.width}×${o.height}`)} · ${t('{n} מ׳ לפיקסל', { n: o.mpp < 1 ? o.mpp.toFixed(2) : o.mpp.toFixed(1) })} · ${formatSizeRange(sizeOf(o))}`;
  }

  /** The choices for the area as it is now: aligned to north or turned. */
  function renderOptions() {
    const zoom = quality?.zoom;
    // The caption strip's height depends on the final width; estimate it with a generous width.
    options = qualityOptions(area, map.source, ctx.viewZoom, footerHeight(4000));
    quality = options.find((o) => o.zoom === zoom && available(o)) ?? defaultQuality(options, ctx.viewZoom);
    const [width, height] = groundSize();
    summary.textContent = `${formatDistance(width)} × ${formatDistance(height)} · ${sourceLabel(map.source)}${
      map.overlays.length ? ` + ${map.overlays.map((o) => tr(o.name)).join(', ')}` : ''
    }`;
    qualityList.replaceChildren(
      ...options.map((o) =>
        h(
          'label',
          null,
          h('input', {
            type: 'radio',
            name: 'quality',
            checked: o === quality,
            disabled: !available(o),
            onchange: () => {
              quality = o;
              renderWarning();
            },
          }),
          h(
            'span',
            null,
            h('strong', { text: o.name }),
            h('small', null, available(o) ? parts(describeOption(o)) : describeOption(o)),
          ),
        ),
      ),
    );
    renderWarning();
  }

  /** Before a heavy download: how heavy, and what to expect. */
  function renderWarning() {
    progress.textContent = '';
    const show = heavy(quality);
    warning.hidden = !show;
    downloadBtn.lastChild.textContent = t(show ? 'הורד בכל זאת' : 'הורד תמונה');
    downloadBtn.disabled = !quality;
    if (shareBtn) shareBtn.disabled = !quality;
    if (!show) return;
    const layers = 1 + (quality.large ? largeOverlays : map.overlays).length;
    const tiles = Math.ceil((quality.width * quality.height * layers) / TILE_SIZE ** 2);
    const skipped = quality.large ? map.overlays.filter((o) => o.noBulk) : [];
    warning.replaceChildren(
      icon('triangle-alert'),
      h(
        'div',
        null,
        h('p', null, h('strong', { text: t('קובץ כבד: {size}', { size: formatSizeRange(sizeOf(quality)) }) })),
        h('p', {
          text: t('יורדים כ-{n} אריחי מפה. זה יכול לקחת כמה דקות ולצרוך חבילת גלישה. השאר את המסך פתוח עד הסוף.', {
            n: tiles.toLocaleString(),
          }),
        }),
        h('p', { text: 'יש טלפונים ואפליקציות (כמו וואטסאפ) שלא יפתחו תמונה כזו, או יקטינו אותה.' }),
        skipped.length
          ? h('p', {
              text: t('בלי השכבה {list}: היא לא מאפשרת הורדה גדולה.', {
                list: skipped.map((o) => tr(o.name)).join(', '),
              }),
            })
          : null,
      ),
    );
  }

  // On a turned map: as on screen, or aligned to north.
  const alignNote = h('small');
  function showAlignment(aligned) {
    alignNote.textContent = aligned
      ? t('הצפון למעלה, והתמונה מכסה את כל מה שסימנת.')
      : t('כבוי: בזווית שבה המפה מוצגת, {b} למעלה.', { b: ctx.bearingText(frame.bearing) });
  }
  const alignCheck = frame
    ? h(
        'label.check.align-north',
        null,
        h('input', {
          type: 'checkbox',
          onchange: (e) => {
            const aligned = e.target.checked;
            ({ area, bounds } = aligned ? alignedArea() : turnedArea());
            showAlignment(aligned);
            renderOptions();
            ctx.onArea(area);
          },
        }),
        h('span', null, h('strong', { text: 'ליישר לצפון' }), alignNote),
      )
    : null;
  if (frame) showAlignment(false);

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

  function cornersText(plan) {
    if (!plan.turn)
      return t('צפון-מערב {nw}   ·   דרום-מזרח {se}', {
        nw: ctx.describe({ lat: bounds.north, lon: bounds.west }),
        se: ctx.describe({ lat: bounds.south, lon: bounds.east }),
      });
    return t('שמאל למעלה {a}   ·   ימין למטה {b}', {
      a: ctx.describe(fromImage(plan, 0, 0)),
      b: ctx.describe(fromImage(plan, plan.width, plan.height)),
    });
  }

  async function renderOnCanvas(job, type) {
    const { canvas, failed } = await renderSnapshot(job);
    progress.textContent = t('שומר תמונה…');
    const blob = await canvasToBlob(canvas, type, 0.9);
    canvas.width = 0; // free the memory now, not at the next GC
    return { blob, failed };
  }

  async function produce() {
    if (!quality) return null;
    controller?.abort();
    controller = new AbortController();
    const { large } = quality;
    const plan = planSnapshot(area, quality.zoom);
    // A very large area may need a zoom shallower than the map's tiles: its stand-in map is drawn.
    const source = sourceAtZoom(map.source, quality.zoom);
    const overlays = (large ? largeOverlays : map.overlays).filter((o) => quality.zoom >= (o.minZoom ?? 0));
    const now = new Date();
    setBusy(true);
    bar.hidden = false;
    bar.value = 0;
    progress.textContent = t('טוען אריחי מפה…');
    try {
      const shown = pointsIn().length;
      const job = {
        source,
        overlays,
        plan,
        area,
        bounds,
        points: state.points ? ctx.points : [],
        polygons: state.polygons ? polygons : [],
        route: state.route,
        routes: state.routes ? routes : [],
        grid: state.grid === 'none' ? null : state.grid,
        describe: ctx.describe,
        caption: {
          title: `${tr(source.name)} · ${LTR(source.provider)}${plan.turn ? ` · ${t('{b} למעלה', { b: ctx.bearingText(plan.turn.bearing) })}` : ''}${shown ? ` · ${plural(shown, 'נקודה אחת', '{n} נקודות')}` : ''}`,
          corners: cornersText(plan),
          date: `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
        },
        signal: controller.signal,
        onProgress: (done, total) => {
          bar.value = done / total;
          progress.textContent = t('טוען אריחי מפה {done}/{total}', { done, total });
        },
      };
      const type = large || source.imagery ? 'image/jpeg' : 'image/png';
      const { blob, failed } = large ? await renderLargeSnapshot(job) : await renderOnCanvas(job, type);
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
    // The choice can't change under an image being made.
    qualityList.querySelectorAll('input').forEach((input, i) => (input.disabled = busy || !available(options[i])));
    const align = alignCheck?.querySelector('input');
    if (align) align.disabled = busy;
  }
  renderOptions();

  openSheet(
    'צילום מפה',
    summary,
    alignCheck,
    qualityList,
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
    warning,
    bar,
    progress,
    h('div.sheet-actions', null, downloadBtn, shareBtn),
  );
  whenClosed(() => {
    controller?.abort();
    ctx.onClose();
  });
}
