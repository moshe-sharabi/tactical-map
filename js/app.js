import BERESHIT_POLYGONS from '../data/bereshit-polygons.js';
import {
  FORMATS,
  allRepresentations,
  appleMapsUrl,
  convertMessage,
  getFormat,
  googleMapsUrl,
  govmapUrl,
  segmentsToText,
  wazeUrl,
} from './core/formats.js';
import { EXPORTERS, exportName, importFile, importRoutes } from './core/io.js';
import { parseText } from './core/parse.js';
import { buildPoints, emptyEdits, moveKey, newExtraKey, pruneEdits } from './core/points.js';
import { decodeShareHash, encodeShareHash } from './core/share.js';
import { resolveShortLink } from './core/worker.js';
import {
  capVertices,
  newRouteId,
  nextRouteColor,
  routeColor,
  routeLegs,
  routeLength,
  sanitizeRoutes,
  simplify,
} from './core/route.js';
import { colorSwatches } from './ui/route-draw.js';
import { getLang, joinAnd, plural, setLang, t, translateDom } from './i18n/i18n.js';
import EN from './i18n/en.js';
import { formatDistance, inverse, toMils } from './geo/measure.js';
import { $, coord, h, icon } from './ui/dom.js';
import { copyText, download, toast } from './ui/feedback.js';
import { createDrawer } from './ui/drawer.js';
import { createMap } from './ui/map.js';
import { createNavigator } from './ui/nav.js';
import { createRecorder, takeLeftoverTrack } from './ui/recorder.js';
import { makeSortable } from './ui/reorder.js';
import { openSnapshotSheet } from './ui/snapshot-sheet.js';
import { createOffline } from './ui/offline.js';
import { openDownloadSheet, openOfflineSheet } from './ui/offline-sheet.js';
import {
  clearSeen,
  configure as configureTiles,
  deletePack,
  listPacks,
  seenUsage,
  storageEstimate,
} from './ui/tile-store.js';
import {
  closeSheet,
  examplesTable,
  openExportSheet,
  openHelpSheet,
  openHistorySheet,
  openConfirmSheet,
  openShareSheet,
  openMenuSheet,
  whenClosed,
} from './ui/sheets.js';
import { addToHistory, loadSession, loadSettings, saveSession, saveSettings } from './ui/storage.js';

/* ================================== state ================================= */

const settings = loadSettings();
// Before anything renders: every string from here on is in the chosen language.
setLang(settings.lang, EN);

const state = {
  text: '',
  /** @type {import('./core/parse.js').ParseResult} */
  parsed: { detections: [], unresolved: [] },
  edits: emptyEdits(),
  /** @type {import('./core/points.js').WorkingPoint[]} */
  points: [],
  expanded: /** @type {string|null} */ (null),
  selected: /** @type {string|null} */ (null),
  me: /** @type {{lat: number, lon: number}|null} */ (null),
  /** @type {import('./core/route.js').Route[]} */
  routes: [],
  openRoute: /** @type {string|null} */ (null),
  renamingRoute: /** @type {string|null} */ (null),
  renamingPoint: /** @type {string|null} */ (null),
  coloringRoute: /** @type {string|null} */ (null),
  elevations: new Map(),
};

const input = /** @type {HTMLTextAreaElement} */ ($('input'));
const composer = /** @type {HTMLDialogElement} */ ($('composer'));
let map = null;
/** @type {ReturnType<typeof createDrawer>|null} */
let drawer = null;
/** @type {ReturnType<typeof createNavigator>|null} */
let nav = null;
/** @type {ReturnType<typeof createRecorder>|null} */
let recorder = null;

/* ================================== theme ================================= */

const THEME_ORDER = ['light', 'dark', 'night'];
const THEME_NAMES = { light: 'בהירה', dark: 'כהה', night: 'לילה' };
const THEME_ICONS = { light: 'sun', dark: 'moon', night: 'moon-star' };
const prefersDark = matchMedia('(prefers-color-scheme: dark)');

function resolvedTheme() {
  if (settings.theme !== 'auto') return settings.theme;
  return prefersDark.matches ? 'dark' : 'light';
}

function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  const btn = $('themeBtn');
  if (btn) {
    btn.replaceChildren(icon(THEME_ICONS[theme]));
    btn.title = t('ערכת תצוגה: {name}', { name: t(THEME_NAMES[theme]) });
  }
  document
    .querySelector('meta[name="theme-color"]')
    .setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--surface').trim());
  map?.refreshTheme();
}

prefersDark.addEventListener('change', () => settings.theme === 'auto' && applyTheme());

function updateSettings(changes) {
  Object.assign(settings, changes);
  saveSettings(settings);
  if ('tileCache' in changes || 'tileCacheMB' in changes)
    configureTiles({ enabled: settings.tileCache, limitMB: settings.tileCacheMB });
  // A new language: the simplest way to redraw every string, static and drawn, is a fresh start.
  if ('lang' in changes) return location.reload();
  if ('theme' in changes) applyTheme();
  if ('mode' in changes || 'format' in changes) renderMessage();
  if ('format' in changes) {
    renderFormats();
    renderPoints();
    map?.refreshFormat();
  }
  if ('angle' in changes) {
    renderPoints();
    map?.refreshTheme();
  }
}

/* ================================== model ================================= */

function recompute() {
  state.points = buildPoints(state.parsed.detections, state.edits, BERESHIT_POLYGONS);
  if (state.expanded && !state.points.some((p) => p.key === state.expanded)) state.expanded = null;
}

let historyTimer = 0;
let sessionTimer = 0;

const saveNow = () => saveSession({ text: state.text, edits: state.edits, routes: state.routes });

function persist() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(saveNow, 300);
}

// A save still waiting when the page closes or reloads would be lost.
addEventListener('pagehide', () => {
  clearTimeout(sessionTimer);
  saveNow();
});

function setText(text, { fromUser = true } = {}) {
  state.text = text;
  if (input.value !== text) input.value = text;
  state.parsed = parseText(text);
  state.edits = pruneEdits(state.edits, state.parsed.detections);
  recompute();
  resolveShortLinks();
  render({ fit: true });
  persist();
  if (fromUser) {
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => addToHistory(state.text, state.parsed.detections.length), 1500);
  }
}

/** Short links being opened by the Worker ('pending') or that it couldn't open ('failed'). */
const shortLinks = new Map();

function resolveShortLinks() {
  for (const { raw } of state.parsed.unresolved) {
    if (shortLinks.has(raw)) continue;
    shortLinks.set(raw, 'pending');
    resolveShortLink(raw).then((full) => {
      if (!full) {
        shortLinks.set(raw, 'failed');
        render();
        return;
      }
      shortLinks.delete(raw);
      // The full link replaces the short one, so the message, history and share link all carry it.
      if (state.text.includes(raw)) setText(state.text.split(raw).join(full), { fromUser: false });
    });
  }
}

function setRoutes(routes) {
  state.routes = routes;
  if (state.openRoute && !routes.some((r) => r.id === state.openRoute)) state.openRoute = null;
  map?.setRoutes(routes);
  renderStatus();
  renderPoints();
  renderActions();
  persist();
}

/** Adds routes from a file or link, with ids that don't clash with the routes already here. */
function addRoutes(routes) {
  const added = [];
  for (const r of routes) added.push({ ...r, id: newRouteId([...state.routes, ...added]) });
  setRoutes([...state.routes, ...added]);
}

function edit(mutator, { fit = false } = {}) {
  mutator(state.edits);
  recompute();
  render({ fit });
  persist();
}

function addExtra(points, origin) {
  const added = points.map((p) => ({ key: newExtraKey(origin), name: p.name, lat: p.lat, lon: p.lon, origin }));
  edit((e) => e.extra.push(...added), { fit: true });
  return added;
}

/* ================================= render ================================= */

function render({ fit = false } = {}) {
  renderCompose();
  renderStatus();
  renderPoints();
  renderMessage();
  renderActions();
  renderMap(fit);
}

function renderStatus() {
  const n = state.points.length;
  const polygons = new Set(state.points.flatMap((p) => p.polygons));
  const status = $('status');
  status.replaceChildren();
  const r = state.routes.length;
  const routesText = r ? plural(r, 'ציר אחד', '{n} צירים') : '';
  if (n) {
    status.append(h('strong', { text: plural(n, 'נקודה אחת', '{n} נקודות') }));
    if (r) status.append(` · ${routesText}`);
    if (polygons.size) status.append(` · ${t('בראשית {list}', { list: [...polygons].join(', ') })}`);
  } else if (r && !state.text.trim()) {
    status.append(h('strong', { text: routesText }));
  } else if (state.text.trim()) {
    const opening = state.parsed.unresolved.some((u) => shortLinks.get(u.raw) === 'pending');
    status.textContent = t(
      opening ? 'פותח קישור מקוצר…' : state.parsed.unresolved.length ? 'קישור מקוצר' : 'לא זוהו נ.צ.',
    );
  } else {
    status.textContent = t('הדבק הודעה או נעץ נקודה במפה');
  }
  const anything = !!state.text || state.edits.extra.length > 0 || state.routes.length > 0;
  $('clearBtn').hidden = !anything;
  $('sampleBtn').hidden = !!state.text.trim();
  /** @type {HTMLButtonElement} */ ($('clearScreenBtn')).disabled = !anything;
}

/** The search bar shows the start of the message, or what to do. */
function renderCompose() {
  const first = state.text.trim().split('\n')[0];
  $('composeText').textContent = first || t('הדבק נ.צ., הודעה או קישור');
  $('composeBtn').classList.toggle('has-text', !!first);
}

/** The original formats (UTM, a Google link) as buttons; the others in a "more" list beside them. */
function renderFormats() {
  const el = $('formats');
  const others = FORMATS.filter((f) => !f.primary);
  const other = others.find((f) => f.id === settings.format);
  el.replaceChildren(
    ...FORMATS.filter((f) => f.primary).map((f) =>
      h('button', {
        type: 'button',
        title: f.title,
        'aria-pressed': String(settings.format === f.id),
        text: f.label,
        onclick: () => updateSettings({ format: f.id }),
      }),
    ),
    h(
      'label.format-more',
      { 'aria-pressed': String(!!other) },
      h(
        'select',
        {
          'aria-label': 'פורמטים נוספים',
          onchange: (e) => e.target.value && updateSettings({ format: e.target.value }),
        },
        h('option', { value: '', text: 'עוד…', selected: !other }),
        ...others.map((f) => h('option', { value: f.id, text: `${f.label} · ${t(f.title)}`, selected: f === other })),
      ),
      h('span', { 'aria-hidden': 'true', text: other ? other.label : 'עוד' }),
      icon('chevron-down', 'icon-sm'),
    ),
  );
}

function renderActions() {
  const has = state.points.length > 0;
  const any = has || state.routes.length > 0;
  /** @type {HTMLButtonElement} */ ($('copyBtn')).disabled = !has;
  for (const id of ['shareBtn', 'exportBtn']) /** @type {HTMLButtonElement} */ ($(id)).disabled = !any;
}

function renderMap(fit) {
  if (!map) return;
  const relevant = new Set(state.points.flatMap((p) => p.polygons));
  map.update(state.points, {
    selectedKey: state.selected,
    polygons: BERESHIT_POLYGONS.filter((p) => relevant.has(p.name)),
    fit,
  });
}

/* ---------------------------------- points --------------------------------- */

function unresolvedNotice() {
  if (!state.parsed.unresolved.length) return null;
  const failed = state.parsed.unresolved.filter((u) => shortLinks.get(u.raw) !== 'pending');
  if (!failed.length)
    return h(
      'div.notice',
      { role: 'status' },
      icon('loader-circle', 'spin'),
      h('p', { text: 'פותח את הקישור המקוצר…' }),
    );
  return h(
    'div.notice',
    { role: 'note' },
    icon('triangle-alert'),
    h(
      'div',
      null,
      h('p', {
        text: 'לא הצלחתי לפתוח את הקישור המקוצר (אין חיבור, או שהקישור לא מוביל למיקום). פתח אותו, העתק את הכתובת המלאה מהדפדפן והדבק אותה כאן.',
      }),
      ...failed.map((u) =>
        h(
          'a.btn-text',
          { href: u.raw, target: '_blank', rel: 'noopener noreferrer' },
          h('span.ltr', { dir: 'ltr', text: u.raw }),
        ),
      ),
    ),
  );
}

function emptyState() {
  return h(
    'div.empty',
    null,
    h('h2', { text: 'הדבק הודעה, נ.צ. או קישור' }),
    h('p', { text: 'כל נ.צ. בהודעה מזוהה אוטומטית, בכל אחד מהפורמטים האלה:' }),
    examplesTable(),
    h('p'),
    h('button.btn', {
      type: 'button',
      text: 'נסה עם הודעה לדוגמה',
      onclick: () => setText(sampleMessage()),
    }),
  );
}

function metaLine(p) {
  const items = [h('span', { text: p.label })];
  if (p.polygons.length) items.push(h('span', { text: t('בראשית {list}', { list: p.polygons.join(', ') }) }));
  if (p.swapped) items.push(h('span', { text: 'סדר הפוך' }));
  if (p.moved) items.push(h('span', { text: 'הוזז במפה' }));
  if (p.outside && !p.moved) items.push(h('span.warn', { text: 'מחוץ לישראל, בדוק' }));
  return h('div.point-meta', null, ...items);
}

function bearingText(deg) {
  return settings.angle === 'mils' ? t('{n} מיל׳', { n: Math.round(toMils(deg)) }) : `${Math.round(deg)}°`;
}

function legText(from, to) {
  const { distance, bearing } = inverse(from, to);
  return `${formatDistance(distance)} · ${t('כיוון {b}', { b: bearingText(bearing) })}`;
}

async function loadElevation(p, target) {
  const cacheKey = `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  if (state.elevations.has(cacheKey)) {
    target.textContent = state.elevations.get(cacheKey);
    return;
  }
  target.textContent = '…';
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${p.lat}&longitude=${p.lon}`);
    const data = await res.json();
    const value = t('{n} מ׳ (±30 מ׳)', { n: Math.round(data.elevation[0]) });
    state.elevations.set(cacheKey, value);
    target.textContent = value;
  } catch {
    target.textContent = t('לא זמין (צריך חיבור לאינטרנט)');
  }
}

function pointDetails(p) {
  // The original UTM, how the point was written, and the chosen format first; the rest folded away.
  const reps = allRepresentations(p);
  const shown = new Set(['utm', settings.format, reps.find((r) => p.label?.startsWith(r.label))?.id]);
  const primaryReps = reps.filter((r) => shown.has(r.id));
  const moreReps = reps.filter((r) => !shown.has(r.id));
  const facts = [];
  const prev = state.points[p.index - 2];
  if (prev) facts.push([t('מנקודה {n}', { n: prev.index }), legText(prev, p)]);
  if (state.me) facts.push(['ממני', legText(state.me, p)]);
  const elevation = h('dd', { text: '…' });
  loadElevation(p, elevation);

  const interpretation =
    p.interpretations.length > 1
      ? h(
          'label.detail-field',
          null,
          h('span.field-label', { text: 'זוהה כ' }),
          h(
            'select',
            {
              onchange: (e) =>
                edit(
                  (ed) => {
                    ed.choices[p.key] = Number(e.target.value);
                    const o = ed.overrides[p.key];
                    if (o) ed.overrides[p.key] = { name: o.name };
                  },
                  { fit: true },
                ),
            },
            ...p.interpretations.map((it, i) =>
              h('option', {
                value: String(i),
                selected: i === p.choice,
                text: `${t(it.label)}${it.swapped ? t(' (סדר הפוך)') : ''} · ${it.lat.toFixed(4)}, ${it.lon.toFixed(4)}`,
              }),
            ),
          ),
        )
      : null;

  return h(
    'div.point-details',
    null,
    repsTable(primaryReps),
    h(
      'details.reps-more',
      null,
      h('summary', null, h('span', { text: 'פורמטים נוספים' }), icon('chevron-down', 'icon-sm')),
      repsTable(moreReps),
    ),
    h(
      'dl.facts',
      null,
      h('div', null, h('dt', { text: 'גובה' }), elevation),
      ...facts.map(([k, v]) => h('div', null, h('dt', { text: k }), h('dd', { text: v }))),
    ),
    h(
      'div.detail-links',
      null,
      ...[
        ['Google Maps', googleMapsUrl(p)],
        ['Waze', wazeUrl(p)],
        ['Apple Maps', appleMapsUrl(p)],
        ['Govmap', govmapUrl(p)],
      ].map(([text, href]) => h('a', { href, target: '_blank', rel: 'noopener', text })),
    ),
    interpretation,
    h(
      'div.detail-actions',
      null,
      h(
        'button.btn',
        {
          type: 'button',
          onclick: () => showOnMap(() => map?.focus(p.key)),
        },
        icon('map', 'icon-sm'),
        'הצג במפה',
      ),
      h(
        'button.btn',
        { type: 'button', onclick: () => startNav(() => nav?.toPoint(p, state.me)) },
        icon('navigation', 'icon-sm'),
        'נווט',
      ),
    ),
  );
}

function repsTable(reps) {
  return h(
    'table.reps',
    null,
    h(
      'tbody',
      null,
      ...reps.map((r) =>
        h(
          'tr',
          null,
          h('th.label', { scope: 'row', text: r.label }),
          h(
            'td',
            null,
            h('button.rep-value', {
              type: 'button',
              title: 'העתק',
              text: r.value,
              onclick: async () => toast((await copyText(r.value)) ? t('הועתק: {v}', { v: r.value }) : 'ההעתקה נכשלה'),
            }),
          ),
        ),
      ),
    ),
  );
}

function renderPoints() {
  const view = $('pointsView');
  const format = getFormat(settings.format);
  const notice = unresolvedNotice();

  if (!state.points.length) {
    const empty = state.text.trim() || state.routes.length ? null : emptyState();
    view.replaceChildren(...[notice, empty].filter(Boolean));
    if (state.text.trim() && !notice) {
      view.append(
        h(
          'div.empty',
          null,
          h('h2', { text: 'לא זוהו נ.צ. בטקסט' }),
          h('p', { text: 'אלה הפורמטים שמזוהים:' }),
          examplesTable(),
        ),
      );
    }
    if (state.routes.length) view.append(...routesSection());
    return;
  }

  const items = state.points.map((p) => {
    const value = format.format(p);
    const expanded = state.expanded === p.key;
    return h(
      'li.point',
      { 'aria-current': String(state.selected === p.key), 'data-key': p.key },
      h(
        'div.point-row',
        {
          role: 'button',
          tabindex: '0',
          'aria-expanded': String(expanded),
          onclick: () => toggleExpanded(p.key),
          onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggleExpanded(p.key)),
        },
        h(
          'button.btn.btn-quiet.btn-icon.point-handle',
          {
            type: 'button',
            'aria-label': 'גרור לשינוי סדר',
            title: 'גרור לשינוי סדר',
            onclick: (e) => e.stopPropagation(),
          },
          icon('grip-vertical'),
        ),
        h('span.pin-badge', { 'aria-hidden': 'true', text: String(p.index) }),
        h('div.point-main', null, pointName(p), coord(value, 'point-coord'), metaLine(p)),
        h(
          'button.btn.btn-quiet.btn-icon.point-copy',
          {
            type: 'button',
            'aria-label': t('העתק {v}', { v: value }),
            title: 'העתק',
            onclick: async (e) => {
              e.stopPropagation();
              toast((await copyText(value)) ? t('הועתק: {v}', { v: value }) : 'ההעתקה נכשלה');
            },
          },
          icon('copy'),
        ),
        h(
          'button.btn.btn-quiet.btn-icon.point-remove',
          {
            type: 'button',
            'aria-label': t('הסר את {name}', { name: p.name }),
            title: 'הסר',
            onclick: (e) => {
              e.stopPropagation();
              removePoint(p);
            },
          },
          icon('trash-2'),
        ),
      ),
      expanded ? pointDetails(p) : null,
    );
  });
  view.replaceChildren(...[notice, h('ol.points', null, ...items), ...routesSection()].filter(Boolean));
}

/* ---------------------------------- routes --------------------------------- */

const isNarrow = () => matchMedia('(max-width: 959.98px)').matches;

/** On a phone the drawer drops to its summary line so the map shows, then `then` runs. */
function showOnMap(then) {
  if (isNarrow()) drawer?.setSnap('peek');
  requestAnimationFrame(then);
}

/** Starts navigation with the map in view (the drawer down to its summary line). */
function startNav(begin) {
  if (!nav) return;
  closeComposer();
  drawer?.setSnap('peek');
  map?.stopLocate();
  begin();
}

/** Keeps a recorded track as a directed route, named by the time it ended. */
function keepTrack(coords, restored = false) {
  const time = new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  const name = restored ? t('מסלול מוקלט (שוחזר)') : t('מסלול {time}', { time });
  addRoutes(
    sanitizeRoutes([
      {
        id: 'track',
        name,
        color: nextRouteColor(state.routes),
        directed: true,
        coords: capVertices(simplify(coords, 2)),
      },
    ]),
  );
  toast(restored ? t('מסלול שהוקלט קודם נשמר כ"{name}"', { name }) : t('"{name}" נשמר בצירים', { name }));
}

function routeItem(r) {
  const legs = routeLegs(r.coords);
  const open = state.openRoute === r.id;
  const action = (text, iconName, onclick) =>
    h('button.route-action', { type: 'button', onclick }, icon(iconName, 'icon-sm'), h('span', { text }));
  const name =
    state.renamingRoute === r.id
      ? h('input.route-name-input', {
          type: 'text',
          value: r.name,
          'aria-label': 'שם הציר',
          maxlength: '80',
          onkeydown: (e) => {
            if (e.key === 'Enter') e.target.blur();
            if (e.key === 'Escape') ((state.renamingRoute = null), renderPoints());
          },
          onblur: (e) => {
            const value = e.target.value.trim();
            state.renamingRoute = null;
            setRoutes(state.routes.map((x) => (x.id === r.id && value ? { ...x, name: value.slice(0, 80) } : x)));
          },
        })
      : h(
          'button.route-name.editable-name',
          {
            type: 'button',
            title: 'שנה שם',
            'aria-label': t('{name}, שנה שם', { name: r.name }),
            onclick: () => {
              state.renamingRoute = r.id;
              renderPoints();
              /** @type {HTMLInputElement|null} */ (document.querySelector('.route-name-input'))?.select();
            },
          },
          h('span', { text: r.name }),
          icon('pencil', 'name-hint'),
        );
  return h(
    'li.route',
    { 'data-route': r.id },
    h(
      'div.route-row',
      null,
      state.routes.length > 1
        ? h(
            'button.btn.btn-quiet.btn-icon.route-handle',
            { type: 'button', 'aria-label': 'גרור לשינוי סדר', title: 'גרור לשינוי סדר' },
            icon('grip-vertical'),
          )
        : null,
      // The colour mark is the colour button: a tap opens the colours under the name.
      h(
        'button.route-swatch-btn',
        {
          type: 'button',
          title: 'צבע הציר',
          'aria-label': 'צבע הציר',
          'aria-expanded': String(state.coloringRoute === r.id),
          onclick: () => {
            state.coloringRoute = state.coloringRoute === r.id ? null : r.id;
            renderPoints();
          },
        },
        h('span.route-swatch', { style: `--swatch: ${routeColor(r)}` }),
      ),
      name,
      h(
        'button.btn.btn-quiet.btn-icon.route-delete',
        {
          type: 'button',
          'aria-label': t('מחק את {name}', { name: r.name }),
          title: 'מחק',
          onclick: () =>
            undoable(t('"{name}" נמחק', { name: r.name }), () => setRoutes(state.routes.filter((x) => x.id !== r.id))),
        },
        icon('trash-2'),
      ),
    ),
    h('div.route-meta', {
      text: `${formatDistance(routeLength(r.coords))} · ${plural(legs.length, 'מקטע אחד', '{n} מקטעים')}`,
    }),
    open
      ? h(
          'ol.route-legs',
          null,
          ...legs.map((leg, i) =>
            h(
              'li',
              null,
              h('span', { text: `${i + 1}.` }),
              h('span', { dir: 'ltr', text: formatDistance(leg.distance) }),
              h('span', { dir: 'ltr', text: bearingText(leg.bearing) }),
            ),
          ),
        )
      : null,
    state.coloringRoute === r.id
      ? colorSwatches(routeColor(r), (hex) => {
          state.coloringRoute = null;
          setRoutes(state.routes.map((x) => (x.id === r.id ? { ...x, color: hex } : x)));
        })
      : null,
    h(
      'div.route-actions',
      null,
      action('נווט', 'navigation', () => startNav(() => nav?.alongRoute(r, state.me, state.routes))),
      action('במפה', 'map', () => showOnMap(() => map?.focusRoute(r.id))),
      action(open ? 'הסתר מקטעים' : 'מקטעים', 'list-ordered', () => {
        state.openRoute = open ? null : r.id;
        renderPoints();
      }),
      action(r.directed ? 'בטל כיוון' : 'כיווני', 'move-right', () =>
        setRoutes(state.routes.map((x) => (x.id === r.id ? { ...x, directed: !r.directed } : x))),
      ),
      r.directed
        ? action('הפוך כיוון', 'arrow-left-right', () => {
            setRoutes(state.routes.map((x) => (x.id === r.id ? { ...x, coords: x.coords.slice().reverse() } : x)));
            toast(t('הכיוון של "{name}" התהפך', { name: r.name }));
          })
        : null,
      action('המשך ציור', 'spline', () => showOnMap(() => map?.drawRoute(r.id))),
    ),
  );
}

/**
 * A point's name, with a pencil: a tap on the name edits it in place, open or closed, as for a route.
 * The rest of the row opens the point.
 */
function pointName(p) {
  if (state.renamingPoint !== p.key)
    return h(
      'button.point-name.editable-name',
      {
        type: 'button',
        title: 'שנה שם',
        'aria-label': t('{name}, שנה שם', { name: p.name }),
        onclick: (e) => {
          e.stopPropagation();
          state.renamingPoint = p.key;
          renderPoints();
          /** @type {HTMLInputElement|null} */ (document.querySelector('.point-name-input'))?.select();
        },
      },
      h('span', { text: p.name }),
      icon('pencil', 'name-hint'),
    );
  const stop = (e) => e.stopPropagation();
  return h('input.point-name-input', {
    type: 'text',
    value: p.name,
    'aria-label': 'שם הנקודה',
    maxlength: '80',
    onclick: stop,
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') e.target.blur();
      if (e.key === 'Escape') ((state.renamingPoint = null), renderPoints());
    },
    onblur: (e) => {
      const value = e.target.value.trim();
      state.renamingPoint = null;
      if (value && value !== p.name) edit((ed) => (ed.overrides[p.key] = { ...ed.overrides[p.key], name: value }));
      else renderPoints();
    },
  });
}

function routesSection() {
  if (!state.routes.length) return [];
  return [h('h2.routes-title', { text: 'צירים' }), h('ol.routes', null, ...state.routes.map(routeItem))];
}

function toggleExpanded(key) {
  state.expanded = state.expanded === key ? null : key;
  state.selected = key;
  renderPoints();
  renderMap(false);
}

/* --------------------------------- message --------------------------------- */

function convertedSegments() {
  const pts = state.points.filter((p) => p.fromText).sort((a, b) => a.start - b.start);
  return convertMessage(state.text, pts, settings.format);
}

/** Text to copy/share: the converted message, or a list when the points didn't come from text. */
function convertedText() {
  const format = getFormat(settings.format);
  const fromText = state.points.some((p) => p.fromText);
  const extras = state.points.filter((p) => !p.fromText).map((p) => `${p.name}\n${format.format(p)}`);
  const body = fromText ? segmentsToText(convertedSegments(), settings.mode) : '';
  return [body, ...extras].filter(Boolean).join('\n\n');
}

function renderMessage() {
  const view = $('messageView');
  if (!state.points.length) {
    view.replaceChildren(h('p', { class: 'point-meta', text: 'ההודעה המומרת תופיע כאן.' }));
    return;
  }
  const out = h('div.message-output', { dir: 'auto' });
  if (state.points.some((p) => p.fromText)) {
    for (const s of convertedSegments()) {
      if (s.type === 'text') {
        out.append(s.text);
        continue;
      }
      if (settings.mode === 'append') out.append(h('span.orig.ltr', { dir: 'ltr', text: s.original }), '\n');
      const lines = s.converted.split('\n');
      lines.forEach((line, i) => {
        if (i) out.append('\n');
        out.append(
          s.isLink
            ? h('a.conv.ltr', { dir: 'ltr', href: line, target: '_blank', rel: 'noopener', text: line })
            : h('span.conv.ltr', { dir: 'ltr', text: line }),
        );
      });
    }
  }
  for (const p of state.points.filter((x) => !x.fromText)) {
    out.append(
      out.childNodes.length ? '\n\n' : '',
      p.name,
      '\n',
      h('span.conv.ltr', { dir: 'ltr', text: getFormat(settings.format).format(p) }),
    );
  }
  const modeToggle = h('button.btn-text', {
    type: 'button',
    text: settings.mode === 'replace' ? 'הצג גם את המקור' : 'הסתר את המקור',
    onclick: () => updateSettings({ mode: settings.mode === 'replace' ? 'append' : 'replace' }),
  });
  view.replaceChildren(
    h(
      'div.message-toolbar',
      null,
      h('span.field-label', null, 'המרה ל-', h('span.mono', { text: getFormat(settings.format).label })),
      modeToggle,
    ),
    out,
  );
}

/* ================================= actions ================================ */

function openComposer() {
  if (!composer.open) composer.showModal();
  input.focus();
}

function closeComposer() {
  if (composer.open) composer.close();
}

async function paste() {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) {
      toast('הלוח ריק');
      return;
    }
    setText(text);
    if (!state.points.length && !state.parsed.unresolved.length) toast('לא זוהו נ.צ. בטקסט שהודבק');
    else if (state.points.length) toast(plural(state.points.length, 'נמצאה נקודה אחת', 'נמצאו {n} נקודות'));
  } catch {
    openComposer();
    toast('אין גישה ללוח. לחיצה ארוכה בתיבה ואז "הדבק".');
  }
}

async function copyMessage() {
  const text = convertedText();
  toast((await copyText(text)) ? 'ההודעה המומרת הועתקה' : 'ההעתקה נכשלה');
}

/** The share sheet: choose points and routes, then a link or a file. */
function openShare() {
  const format = getFormat(settings.format);
  openShareSheet({
    title: state.points[0]?.name && state.points.length === 1 ? state.points[0].name : t('מרשם'),
    points: state.points.map((p) => ({
      key: p.key,
      name: `${p.index}. ${p.name}`,
      value: format.isLink ? '' : format.format(p),
    })),
    routes: state.routes.map((r) => ({
      id: r.id,
      name: r.name,
      color: routeColor(r),
      meta: formatDistance(routeLength(r.coords)),
    })),
    onShare: shareSelection,
  });
}

/**
 * @param {{ title: string, pointKeys: string[], routeIds: string[], as: 'link'|'kml'|'gpx' }} choice
 */
async function shareSelection(choice) {
  const keys = new Set(choice.pointKeys);
  const ids = new Set(choice.routeIds);
  const points = state.points.filter((p) => keys.has(p.key));
  const routes = state.routes.filter((r) => ids.has(r.id));
  if (!points.length && !routes.length) return;

  if (choice.as === 'link') {
    const everything = points.length === state.points.length && routes.length === state.routes.length;
    const format = getFormat(settings.format);
    const lines =
      everything && points.length
        ? [convertedText()]
        : [choice.title, ...points.map((p) => `${p.name}\n${format.format(p)}`)];
    if (routes.length) lines.push(t('צירים: {list}', { list: routes.map((r) => r.name).join(', ') }));
    const url = location.href.split('#')[0].split('?')[0] + encodeShareHash(points, routes);
    const text = `${lines.join('\n\n')}\n\n${t('מפה: {url}', { url })}`;
    closeSheet();
    if (navigator.share) {
      try {
        await navigator.share({ title: choice.title, text });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    toast((await copyText(text)) ? 'המרשם וקישור למפה הועתקו' : 'השיתוף נכשל');
    return;
  }

  const exporter = EXPORTERS[choice.as];
  // The chosen name goes inside the file; the file name stays ASCII (Map_date_time_code), which every
  // phone, controller and file system accepts.
  const filename = `${exportName(points.length ? points : routes.flatMap((r) => r.coords.map(([lat, lon]) => ({ lat, lon }))))}.${exporter.extension}`;
  const content = exporter.build(points, choice.title, routes);
  closeSheet();
  // Phones share only some file types: try the file's own type, then plain text, then download it.
  for (const type of [exporter.mime, 'text/plain']) {
    const file = new File([content], filename, { type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: choice.title });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
      break;
    }
  }
  download(filename, content, exporter.mime);
  toast(t('נשמר {file}', { file: filename }));
}

function exportFile(id) {
  const exporter = EXPORTERS[id];
  const name = exportName(state.points);
  download(`${name}.${exporter.extension}`, exporter.build(state.points, name, state.routes), exporter.mime);
  closeSheet();
  toast(t('נשמר {file}', { file: `${name}.${exporter.extension}` }));
}

async function importFromFile(file) {
  if (/\.zip$/i.test(file.name)) return importOfflineFile(file);
  try {
    const text = await file.text();
    const points = importFile(file.name, text);
    const routes = importRoutes(file.name, text);
    if (!points.length && !routes.length) {
      toast('לא נמצאו נקודות או צירים בקובץ');
      return;
    }
    if (points.length) addExtra(points, 'file');
    if (routes.length) addRoutes(routes);
    closeSheet();
    const parts = [
      points.length ? plural(points.length, 'נקודה אחת', '{n} נקודות') : '',
      routes.length ? plural(routes.length, 'ציר אחד', '{n} צירים') : '',
    ];
    toast(t('נטענו {what} מ-{file}', { what: joinAnd(parts), file: file.name }));
    if (!points.length) map?.fit();
  } catch (err) {
    toast(err instanceof Error ? err.message : 'הקובץ לא נקרא');
  }
}

/**
 * Runs a change that removes something, then offers to take it back: the message, the points' edits and
 * the routes as they were before.
 */
function undoable(message, change) {
  const before = { text: state.text, edits: structuredClone(state.edits), routes: state.routes.slice() };
  change();
  toast(message, {
    label: 'בטל',
    run: () => {
      state.text = before.text;
      if (input.value !== before.text) input.value = before.text;
      state.parsed = parseText(before.text);
      state.edits = before.edits;
      recompute();
      render();
      setRoutes(before.routes);
      persist();
      toast('בוטל');
    },
  });
}

/** Removes a point from the list (the message itself is untouched). */
function removePoint(p) {
  undoable(t('"{name}" הוסרה', { name: p.name }), () => {
    if (state.expanded === p.key) state.expanded = null;
    edit((ed) => ed.hidden.push(p.key));
  });
}

function clearAll() {
  // The message stays in history, so it can be brought back.
  if (state.text.trim()) addToHistory(state.text, state.parsed.detections.length);
  state.edits = emptyEdits();
  state.expanded = null;
  state.selected = null;
  setRoutes([]);
  setText('', { fromUser: false });
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (composer.open) input.focus();
}

/** Clears the message, the points and the routes, after asking. */
function confirmClear() {
  const parts = [];
  const n = state.points.length;
  if (n) parts.push(plural(n, 'נקודה אחת', '{n} נקודות'));
  if (state.routes.length) parts.push(plural(state.routes.length, 'ציר אחד', '{n} צירים'));
  if (state.text.trim()) parts.push(t('ההודעה'));
  if (!parts.length) return toast('המסך כבר ריק');
  openConfirmSheet({
    title: 'לנקות את המסך?',
    message: t('יימחקו {what}. ההודעה נשמרת בהיסטוריה.', { what: joinAnd(parts) }),
    confirm: 'נקה הכל',
    onConfirm: () => undoable('המסך נוקה', clearAll),
  });
}

/** The first version's example: three springs, in field UTM (names in the interface language). */
const SAMPLE_MESSAGE = {
  he: '1 - עין רשאש\n724021/547439\n\n2 - עין סיילון\n716912/549590\n\n3 - עין בובין\n702385/3533182',
  en: '1 - Ein Rashash\n724021/547439\n\n2 - Ein Sailun\n716912/549590\n\n3 - Ein Bubin\n702385/3533182',
};
const sampleMessage = () => SAMPLE_MESSAGE[getLang()];

const ACTIONS = {
  paste,
  clear: clearAll,
  clearScreen: confirmClear,
  sample: () => setText(sampleMessage()),
  copyMessage,
  share: openShare,
  export: () => openExportSheet({ count: state.points.length, routes: state.routes.length, onExport: exportFile }),
  history: () => {
    closeComposer();
    openHistorySheet({ onRestore: (text) => (closeSheet(), setText(text)) });
  },
  theme: () => {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(resolvedTheme()) + 1) % THEME_ORDER.length];
    updateSettings({ theme: next });
    toast(t('תצוגה {name}', { name: t(THEME_NAMES[next]) }));
  },
  menu: () =>
    openMenuSheet({
      settings,
      onSettings: updateSettings,
      onImport: () => $('fileInput').click(),
      onOffline: () => openOffline(),
      onHistory: () => ACTIONS.history(),
      onClear: confirmClear,
      onHelp: openHelpSheet,
    }),
  closeSheet,
  compose: openComposer,
  closeComposer,
};

/* ================================== init ================================== */

function initMap() {
  if (typeof L === 'undefined') {
    $('map').replaceChildren(h('p.empty', { text: 'המפה לא נטענה.' }));
    return;
  }
  map = createMap({
    area: $('mapArea'),
    settings,
    allPolygons: BERESHIT_POLYGONS,
    onSettings: (c) => updateSettings(c),
    onSelect: (key) => {
      state.selected = key;
      state.expanded = key;
      renderPoints();
      renderMap(false);
      drawer?.open();
      document.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'start' });
    },
    describe: (p) => getFormat(settings.format).format(p),
    onCopy: async (value) => toast((await copyText(value)) ? t('הועתק: {v}', { v: value }) : 'ההעתקה נכשלה'),
    onMove: (key, lat, lon) => {
      edit((ed) => (ed.overrides[key] = { ...ed.overrides[key], lat, lon }));
      toast('המיקום עודכן');
    },
    onSnapshot: (bounds, viewZoom, frame) => {
      const format = getFormat(settings.format);
      // Links make poor map labels; label points in decimal degrees instead.
      const describe = format.id === 'google' || format.id === 'waze' ? getFormat('wgs84').format : format.format;
      openSnapshotSheet({
        bounds,
        frame,
        bearingText,
        onArea: (area) => map.outline(area),
        viewZoom,
        map: map.snapshotContext(),
        points: state.points,
        routes: state.routes,
        describe,
        fileName: exportName(state.points),
        onClose: () => map.clearSelection(),
      });
    },
    onRecord: () => recorder?.toggle(),
    onOffline: () => openOffline(),
    onAdd: (lat, lon) => {
      const [added] = addExtra([{ name: t('נקודה {n}', { n: state.points.length + 1 }), lat, lon }], 'map');
      state.selected = added.key;
      renderPoints();
      renderMap(false);
      toast(t('"{name}" נוספה', { name: state.points.find((p) => p.key === added.key)?.name || t('נקודה') }));
    },
    onLocate: (me) => {
      state.me = me;
      if (state.expanded) renderPoints();
    },
    onRoutes: (routes) => {
      const added = routes.length > state.routes.length;
      setRoutes(routes);
      if (added) toast(t('"{name}" נשמר', { name: routes.at(-1).name }));
    },
    onUserRotate: () => nav?.userTurned(),
    onRotate: () => nav?.mapTurned(),
    notify: toast,
  });
}

function initNav() {
  if (!map) return;
  const app = $('app');
  const panel = $('navPanel');
  recorder = createRecorder({
    leaflet: map.leaflet,
    chip: $('recChip'),
    notify: toast,
    onTrack: (coords) => keepTrack(coords),
    onChange: (on) => {
      document.querySelector('[data-map="record"]')?.setAttribute('aria-pressed', String(on));
      nav?.refresh();
    },
  });
  nav = createNavigator({
    leaflet: map.leaflet,
    centerOn: map.centerOn,
    orient: map.orient,
    northUp: map.northUp,
    mapBearing: () => map.bearing,
    headingUp: settings.navHeadingUp,
    onHeadingUp: (on) => updateSettings({ navHeadingUp: on }),
    panel,
    angleText: bearingText,
    notify: toast,
    onActive: (on) => {
      app.classList.toggle('navigating', on);
      drawer?.setSnap(drawer.snap);
    },
    onLocate: (me) => {
      state.me = me;
      if (state.expanded) renderPoints();
    },
    recorder,
    headingMode: () => settings.navHeading,
    onHeadingMode: (mode) => updateSettings({ navHeading: mode }),
  });
  // The panel's height decides where the map tools start and what part of the map is uncovered.
  new ResizeObserver(() => {
    const box = panel.getBoundingClientRect();
    app.style.setProperty('--nav-h', `${Math.round(box.height)}px`);
    if (!panel.hidden) drawer?.setSnap(drawer.snap);
  }).observe(panel);
}

/* ------------------------------ offline maps ------------------------------ */

let offline = null;
let offlineSheetShown = false;

/** Closes the offline maps screen, so that progress updates don't bring it back. */
function closeOffline() {
  offlineSheetShown = false;
  closeSheet();
}

function initOffline() {
  configureTiles({ enabled: settings.tileCache, limitMB: settings.tileCacheMB });
  if (!map) return;
  offline = createOffline({
    chip: $('dlChip'),
    notify: toast,
    onChange: () => offlineSheetShown && openOffline(),
  });
  const chip = $('offlineChip');
  const showState = () => {
    chip.hidden = navigator.onLine !== false;
    // Back online: tiles that failed while offline load now.
    if (navigator.onLine) map.redrawTiles();
  };
  window.addEventListener('online', showState);
  window.addEventListener('offline', showState);
  showState();
}

/** The offline maps screen: saved areas, loading from a file, and the browsing cache. */
async function openOffline() {
  if (!offline) return;
  const [packs, seen, storage] = await Promise.all([listPacks(), seenUsage().catch(() => null), storageEstimate()]);
  openOfflineSheet({
    packs,
    seen,
    storage,
    settings,
    busy: offline.busy,
    onSettings: (changes) => updateSettings(changes),
    onNew: () => {
      closeOffline();
      showOnMap(() => {
        map.selectArea((bounds) => openAreaDownload(bounds, packs.length + 1));
      });
    },
    onImport: () => pickFile('.zip,application/zip', importOfflineFile),
    onShow: (pack) => {
      closeOffline();
      if (settings.base !== pack.base) {
        map.setBase(pack.base);
        toast(t('מוצגת המפה של "{name}"', { name: pack.name }));
      }
      showOnMap(() => map.showArea(pack.bounds));
    },
    onResume: (pack) => {
      closeOffline();
      void offline.downloadArea({ pack, refresh: pack.state === 'done' });
    },
    onExport: (pack) => void offline.exportArea(pack),
    onDelete: async (pack) => {
      await deletePack(pack.id).catch(() => toast('המחיקה נכשלה'));
      toast(t('"{name}" נמחק', { name: pack.name }));
      openOffline();
    },
    onClearSeen: async () => {
      await clearSeen().catch(() => {});
      toast('המפות שנצפו נמחקו מהמכשיר');
      openOffline();
    },
  });
  offlineSheetShown = true;
  whenClosed(() => (offlineSheetShown = false));
}

/** After an area was marked on the map: what to download for it. */
async function openAreaDownload(bounds, n) {
  const { base, overlays } = map.shownSources();
  const inside = state.points.find(
    (p) => p.lat >= bounds.south && p.lat <= bounds.north && p.lon >= bounds.west && p.lon <= bounds.east,
  );
  openDownloadSheet({
    bounds,
    base,
    overlays,
    name: inside?.name || t('אזור {n}', { n }),
    storage: await storageEstimate(),
    onStart: (spec) => void offline.downloadArea({ ...spec, bounds, base }),
    onClose: () => map.clearSelection(),
  });
}

async function importOfflineFile(file) {
  if (!offline) return;
  closeOffline();
  const pack = await offline.importArea(file);
  if (!pack) return;
  if (settings.base !== pack.base) map.setBase(pack.base);
  if (pack.bounds) showOnMap(() => map.showArea(pack.bounds));
}

/** Opens a file chooser for one file. */
function pickFile(accept, then) {
  const picker = h('input', { type: 'file', accept, hidden: true });
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    picker.remove();
    if (file) then(file);
  });
  document.body.append(picker);
  picker.click();
}

function initDrawer() {
  const app = $('app');
  drawer = createDrawer({
    app,
    drawer: $('drawer'),
    head: $('drawerHead'),
    grip: $('drawerGrip'),
    topBar: () => (nav?.active ? $('navPanel') : document.querySelector('.searchbar')),
    onChange: (_snap, height) => {
      // The part of the map the search bar and the drawer leave uncovered: points are framed in it,
      // and the pin crosshair sits in its middle.
      const bar = (nav?.active ? $('navPanel') : document.querySelector('.searchbar')).getBoundingClientRect();
      const box = $('drawer').getBoundingClientRect();
      const tools = document.querySelector('.map-tools').getBoundingClientRect();
      const insets = isNarrow()
        ? { top: bar.bottom, right: 0, bottom: Math.min(height, app.clientHeight * 0.6), left: 0 }
        : { top: 0, right: app.clientWidth - box.left, bottom: 0, left: 0 };
      // Keep clear of the tool column too, on whichever side it stands.
      if (tools.width) {
        if (tools.left < app.clientWidth / 2) insets.left = Math.max(insets.left, tools.right);
        else insets.right = Math.max(insets.right, app.clientWidth - tools.left);
      }
      for (const [k, v] of Object.entries(insets)) app.style.setProperty(`--inset-${k}`, `${Math.round(v)}px`);
      map?.setInsets(insets);
    },
  });
  drawer.setSnap(isNarrow() ? 'peek' : 'half');
}

/** Moves a point in the list (positions are 0-based). */
/** Moves a route in the list. Navigation goes on along the list's order (see chainRoutes). */
function moveRoute(from, to) {
  if (from === to) return;
  const routes = state.routes.slice();
  const [moved] = routes.splice(from, 1);
  routes.splice(to, 0, moved);
  setRoutes(routes);
  toast(t('"{name}" עבר למקום {n}', { name: moved.name, n: to + 1 }));
}

function movePoint(from, to) {
  if (from === to) return;
  const moved = state.points[from];
  edit(
    (ed) =>
      (ed.order = moveKey(
        state.points.map((p) => p.key),
        from,
        to,
      )),
  );
  toast(t('"{name}" עברה למקום {n}', { name: moved.name, n: to + 1 }));
}

function readIncoming() {
  const params = new URLSearchParams(location.search);
  const shared = [params.get('title'), params.get('text'), params.get('url')].filter(Boolean).join('\n');
  if (shared) {
    history.replaceState(null, '', location.pathname + location.hash);
    return { text: shared };
  }
  const link = decodeShareHash(location.hash);
  if (link) return { shared: link };
  return null;
}

/** Replaces the workspace with the points and routes of a shared link (#p=…&r=…). */
function openShared({ points, routes }) {
  state.edits = emptyEdits();
  state.expanded = null;
  state.selected = null;
  setText('', { fromUser: false });
  setRoutes(routes);
  if (points.length) addExtra(points, 'link');
  else map?.fit();
  drawer?.setSnap('peek');
}

function init() {
  document.documentElement.lang = getLang();
  document.documentElement.dir = getLang() === 'he' ? 'rtl' : 'ltr';
  document.title = t('מפה טקטית');
  translateDom(document.body);
  applyTheme();
  renderFormats();
  initMap();
  initDrawer();
  initNav();
  initOffline();

  const incoming = readIncoming();
  const session = loadSession();
  if (session) setRoutes(sanitizeRoutes(session.routes));
  const leftover = takeLeftoverTrack();
  if (leftover) keepTrack(leftover, true);
  if (incoming?.text) setText(incoming.text);
  else if (incoming?.shared) openShared(incoming.shared);
  else if (session) {
    state.edits = { ...emptyEdits(), ...session.edits };
    setText(session.text || '', { fromUser: false });
  } else setText('', { fromUser: false });

  input.addEventListener('input', () => setText(input.value));
  // A shared link opened in a tab that already runs the app only changes the hash.
  window.addEventListener('hashchange', () => {
    const shared = decodeShareHash(location.hash);
    if (shared) openShared(shared);
  });

  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (target && ACTIONS[target.dataset.action]) ACTIONS[target.dataset.action]();
  });
  // A press anywhere but the open colours (or the mark that opened them) closes them. Only those
  // elements are removed, not the whole list, so the press still lands on what it pressed.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (
        !state.coloringRoute ||
        /** @type {Element} */ (e.target).closest?.('li.route .color-swatches, .route-swatch-btn')
      )
        return;
      state.coloringRoute = null;
      document.querySelectorAll('li.route .color-swatches').forEach((el) => el.remove());
      document.querySelectorAll('.route-swatch-btn').forEach((el) => el.setAttribute('aria-expanded', 'false'));
    },
    true,
  );

  const sheet = $('sheet');
  sheet.addEventListener('click', (e) => e.target === sheet && closeSheet());
  composer.addEventListener('click', (e) => e.target === composer && closeComposer());

  makeSortable($('pointsView'), {
    handle: '.point-handle',
    scroller: $('drawerBody'),
    onMove: (from, to) => movePoint(from, to),
  });
  makeSortable($('pointsView'), {
    handle: '.route-handle',
    scroller: $('drawerBody'),
    onMove: (from, to) => moveRoute(from, to),
  });

  const fileInput = /** @type {HTMLInputElement} */ ($('fileInput'));
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) importFromFile(fileInput.files[0]);
    fileInput.value = '';
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    dragDepth++;
    $('dropzone').hidden = false;
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('dropzone').hidden = true;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('dropzone').hidden = true;
    const file = e.dataTransfer?.files?.[0];
    if (file) importFromFile(file);
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
