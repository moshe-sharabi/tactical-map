/** Offline maps screens: the saved areas and settings, and choosing what to download for an area. */
import { LTR, formatSizeRange, getBase, sourceLabel } from '../core/layers.js';
import { defaultDetail, detailOptions, formatBytes } from '../core/offline.js';
import { formatDistance, inverse } from '../geo/measure.js';
import { t } from '../i18n/i18n.js';
import { h, icon, parts } from './dom.js';
import { closeSheet, openConfirmSheet, openSheet, whenClosed } from './sheets.js';

/** Size limits offered for tiles kept from browsing, in MB. */
export const CACHE_LIMITS = [250, 500, 1000, 2000, 5000];

const dateFormat = () => new Intl.DateTimeFormat(document.documentElement.lang || 'he', { dateStyle: 'short' });
const size = (bytes) => LTR(formatBytes(bytes));

/**
 * @param {object} ctx
 * @param {import('./tile-store.js').Pack[]} ctx.packs
 * @param {{ bytes: number, count: number } | null} ctx.seen  tiles kept from browsing
 * @param {{ usage: number, quota: number, persisted: boolean } | null} ctx.storage
 * @param {{ tileCache: boolean, tileCacheMB: number }} ctx.settings
 * @param {boolean} ctx.busy  a download or file is in progress
 * @param {(changes: object) => void} ctx.onSettings
 * @param {() => void} ctx.onNew
 * @param {() => void} ctx.onImport
 * @param {(pack: import('./tile-store.js').Pack) => void} ctx.onShow
 * @param {(pack: import('./tile-store.js').Pack) => void} ctx.onResume  download the rest, or again
 * @param {(pack: import('./tile-store.js').Pack) => void} ctx.onExport
 * @param {(pack: import('./tile-store.js').Pack) => void} ctx.onDelete
 * @param {() => void} ctx.onClearSeen
 */
export function openOfflineSheet(ctx) {
  const action = (iconName, label, onclick, disabled = false) =>
    h(
      'button.btn.btn-quiet.btn-icon',
      { type: 'button', title: label, 'aria-label': label, onclick, disabled },
      icon(iconName, 'icon-sm'),
    );

  const packRow = (p) => {
    const missing = p.state !== 'done' ? Math.max(0, p.expected - p.tiles) : 0;
    const meta = [
      sourceLabel(getBase(p.base)),
      t('עד זום {z}', { z: p.maxZoom }),
      size(p.bytes),
      dateFormat().format(new Date(p.updated || p.created)),
    ].join(' · ');
    return h(
      'li.offline-pack',
      { 'data-pack': p.id },
      h(
        'button.offline-name',
        { type: 'button', title: 'הצג במפה', onclick: () => ctx.onShow(p) },
        h('strong', { text: p.name }),
        h('small', { text: meta }),
        missing
          ? h('small.offline-partial', {
              text: p.state === 'downloading' && ctx.busy ? 'בהורדה…' : t('חלקי: חסרים {n} אריחים', { n: missing }),
            })
          : null,
      ),
      action('refresh-cw', missing ? 'השלם הורדה' : 'הורד מחדש (עדכון)', () => ctx.onResume(p), ctx.busy),
      action('download', 'שמור לקובץ', () => ctx.onExport(p), ctx.busy || !p.tiles),
      action(
        'trash-2',
        'מחק אזור',
        () =>
          openConfirmSheet({
            title: 'מחיקת אזור',
            message: t('למחוק את "{name}" מהמכשיר? ({size})', { name: p.name, size: size(p.bytes) }),
            confirm: 'מחק',
            onConfirm: () => ctx.onDelete(p),
          }),
        ctx.busy,
      ),
    );
  };

  const limit = h(
    'select',
    {
      'aria-label': 'גודל מרבי',
      disabled: !ctx.settings.tileCache,
      onchange: (e) => ctx.onSettings({ tileCacheMB: Number(e.target.value) }),
    },
    ...CACHE_LIMITS.map((mb) => h('option', { value: String(mb), text: formatBytes(mb * 1e6) })),
  );
  limit.value = String(ctx.settings.tileCacheMB);

  const storageLine = ctx.storage?.quota
    ? t('האתר תופס במכשיר {used} מתוך {quota} שהדפדפן מקצה.', {
        used: size(ctx.storage.usage),
        quota: size(ctx.storage.quota),
      }) + (ctx.storage.persisted ? ` ${t('המפות לא יימחקו כשהמכשיר מתמלא.')}` : '')
    : null;

  openSheet(
    'מפות אופליין',
    h('p.sheet-intro', {
      text: 'אזור שהורדת מוצג גם בלי קליטה. הורד לפני היציאה לשטח, או שמור לקובץ כדי להעביר למכשיר אחר.',
    }),
    h(
      'div.sheet-actions',
      null,
      h(
        'button.btn.btn-primary',
        { type: 'button', onclick: ctx.onNew, disabled: ctx.busy },
        icon('cloud-download', 'icon-sm'),
        'הורדת אזור',
      ),
      h(
        'button.btn',
        { type: 'button', onclick: ctx.onImport, disabled: ctx.busy },
        icon('file-up', 'icon-sm'),
        'טעינה מקובץ',
      ),
    ),
    h('h3', { text: 'אזורים שמורים' }),
    ctx.packs.length
      ? h('ul.offline-list', null, ...ctx.packs.map(packRow))
      : h('p.offline-empty', { text: 'עוד לא הורדת אזורים.' }),
    h('h3', { text: 'מפות שנצפו' }),
    h(
      'div.offline-seen',
      null,
      h(
        'label.check',
        null,
        h('input', {
          type: 'checkbox',
          checked: ctx.settings.tileCache,
          onchange: (e) => {
            limit.disabled = !e.target.checked;
            ctx.onSettings({ tileCache: e.target.checked });
          },
        }),
        h('span', { text: 'שמור במכשיר כל מפה שנצפתה, עד' }),
      ),
      limit,
    ),
    h(
      'p.offline-usage',
      null,
      ctx.seen
        ? t('שמורים {size} ({n} אריחים). הישנים נמחקים ראשונים.', {
            size: size(ctx.seen.bytes),
            n: ctx.seen.count.toLocaleString(),
          })
        : '',
      ' ',
      ctx.seen?.count
        ? h('button.btn-text', { type: 'button', text: 'נקה', onclick: ctx.onClearSeen, disabled: ctx.busy })
        : null,
    ),
    storageLine ? h('p.snapshot-note', { text: storageLine }) : null,
  );
}

/**
 * What to download for a marked area: name, detail and overlays.
 * @param {object} ctx
 * @param {import('../core/offline.js').Bounds} ctx.bounds
 * @param {import('../core/layers.js').MapSource} ctx.base
 * @param {import('../core/layers.js').MapSource[]} ctx.overlays  turned on on the map
 * @param {string} ctx.name  suggested name
 * @param {{ usage: number, quota: number } | null} ctx.storage
 * @param {(spec: { name: string, maxZoom: number, overlays: object[] }) => void} ctx.onStart
 * @param {() => void} ctx.onClose
 */
export function openDownloadSheet(ctx) {
  const { bounds, base } = ctx;
  const width = inverse({ lat: bounds.south, lon: bounds.west }, { lat: bounds.south, lon: bounds.east }).distance;
  const height = inverse({ lat: bounds.south, lon: bounds.west }, { lat: bounds.north, lon: bounds.west }).distance;
  const chosen = new Set(ctx.overlays.filter((o) => !o.noBulk).map((o) => o.id));
  let options = [];
  let detail = null;
  const free = ctx.storage?.quota ? ctx.storage.quota - ctx.storage.usage : Infinity;

  const nameInput = h('input.offline-name-input', {
    type: 'text',
    value: ctx.name,
    'aria-label': 'שם האזור',
    maxLength: 60,
  });
  const list = h('div.choice-list', { role: 'radiogroup', 'aria-label': 'רמת פירוט' });
  const summary = h('p.snapshot-note', { role: 'status' });
  const startBtn = h(
    'button.btn.btn-primary',
    {
      type: 'button',
      onclick: () => {
        if (!detail) return;
        const spec = {
          name: nameInput.value.trim() || ctx.name,
          maxZoom: detail.zoom,
          overlays: ctx.overlays.filter((o) => chosen.has(o.id)),
        };
        closeSheet();
        ctx.onStart(spec);
      },
    },
    icon('cloud-download', 'icon-sm'),
    'הורדה',
  );

  function render() {
    const overlays = ctx.overlays.filter((o) => chosen.has(o.id));
    options = detailOptions(bounds, base, overlays);
    const keep = detail && options.find((o) => o.zoom === detail.zoom && !o.tooBig);
    detail = keep || defaultDetail(options);
    list.replaceChildren(
      ...options.map((o) =>
        h(
          'label',
          null,
          h('input', {
            type: 'radio',
            name: 'detail',
            checked: o === detail,
            disabled: o.tooBig,
            onchange: () => {
              detail = o;
              renderSummary();
            },
          }),
          h(
            'span',
            null,
            h('strong', {
              text:
                o.zoom === base.maxNativeZoom
                  ? `${t('עד זום {z}', { z: o.zoom })} · ${t('פירוט מרבי')}`
                  : t('עד זום {z}', { z: o.zoom }),
            }),
            h(
              'small',
              null,
              o.tooBig
                ? t('{n} אריחים: גדול מדי. סמן אזור קטן יותר.', { n: o.tiles.toLocaleString() })
                : parts(
                    `${t('{n} מ׳ לפיקסל', { n: o.mpp < 1 ? o.mpp.toFixed(2) : o.mpp.toFixed(1) })} · ${t('{n} אריחים', { n: o.tiles.toLocaleString() })} · ${formatRange(o.bytes)}`,
                  ),
            ),
          ),
        ),
      ),
    );
    renderSummary();
  }

  function renderSummary() {
    startBtn.disabled = !detail;
    if (!detail) {
      summary.textContent = t('האזור גדול מדי. סמן אזור קטן יותר.');
      return;
    }
    const tooMuch = detail.bytes[0] > free;
    summary.textContent = tooMuch
      ? t('אין מספיק מקום פנוי במכשיר ({free}). בחר פירוט נמוך יותר או אזור קטן יותר.', { free: size(free) })
      : t('נשמרים גם הזומים הרחוקים (מ-6), כדי שהמפה תוצג גם כשמתרחקים. אפשר להמשיך להשתמש במפה בזמן ההורדה.');
  }

  const overlayChecks = ctx.overlays.length
    ? [
        h('h3', { text: 'שכבות' }),
        h(
          'div.check-list',
          null,
          ...ctx.overlays.map((o) =>
            h(
              'label.check',
              null,
              h('input', {
                type: 'checkbox',
                checked: chosen.has(o.id),
                disabled: !!o.noBulk,
                onchange: (e) => {
                  e.target.checked ? chosen.add(o.id) : chosen.delete(o.id);
                  render();
                },
              }),
              h('span', { text: o.noBulk ? `${sourceLabel(o)} (${t('לא ניתנת להורדה')})` : sourceLabel(o) }),
            ),
          ),
        ),
      ]
    : [];

  if (base.noBulk) {
    openSheet(
      'הורדת אזור',
      h('p', {
        text: t('{map} לא מאפשרת הורדה מראש של אזורים. בחר מפת בסיס אחרת בשכבות, וסמן שוב.', {
          map: sourceLabel(base),
        }),
      }),
      h('div.sheet-actions', null, h('button.btn', { type: 'button', text: 'סגור', onclick: closeSheet })),
    );
    whenClosed(ctx.onClose);
    return;
  }

  render();
  openSheet(
    'הורדת אזור',
    h('p', { text: `${formatDistance(width)} × ${formatDistance(height)} · ${sourceLabel(base)}` }),
    h('label.field', null, h('span', { text: 'שם' }), nameInput),
    h('h3', { text: 'רמת פירוט' }),
    list,
    ...overlayChecks,
    summary,
    h('div.sheet-actions', null, startBtn, h('button.btn', { type: 'button', text: 'ביטול', onclick: closeSheet })),
  );
  whenClosed(ctx.onClose);
}

/** "כ-12–30 MB", or "כ-0.4–0.7 MB" */
const formatRange = formatSizeRange;
