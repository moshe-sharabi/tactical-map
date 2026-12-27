/** Bottom sheets: export, menu (import, settings, help, about) and history. */
import { EXPORTERS } from '../core/io.js';
import { joinAnd, plural, t, tr } from '../i18n/i18n.js';
import { VERSION } from '../version.js';
import { $, h, icon } from './dom.js';
import { clearHistory, loadHistory } from './storage.js';

let onClose = null;

/** Runs the close callback of the sheet being shown, once. */
function settleClose() {
  const fn = onClose;
  onClose = null;
  fn?.();
}

/**
 * Shows the sheet. A sheet that needs cleanup passes it with `whenClosed` right after opening;
 * it runs when the dialog closes or another sheet replaces it.
 * @param {string} title @param {...Node} body
 */
export function openSheet(title, ...body) {
  const sheet = /** @type {HTMLDialogElement} */ ($('sheet'));
  settleClose();
  if (!sheet.dataset.bound) {
    sheet.dataset.bound = '1';
    sheet.addEventListener('close', settleClose);
  }
  $('sheetTitle').textContent = tr(title);
  // A part left out (null, e.g. the points group when there are none) is skipped, not shown as "null".
  $('sheetBody').replaceChildren(...body.filter((part) => part != null && part !== false));
  if (!sheet.open) sheet.showModal();
}

/** @param {() => void} fn */
export function whenClosed(fn) {
  onClose = fn;
}

export function closeSheet() {
  const sheet = /** @type {HTMLDialogElement} */ ($('sheet'));
  if (sheet.open) sheet.close();
}

/**
 * Asks before something that can't be undone from the screen.
 * @param {{ title: string, message: string, confirm: string, onConfirm: () => void }} ctx
 */
export function openConfirmSheet(ctx) {
  openSheet(
    ctx.title,
    h('p.confirm-text', { text: ctx.message }),
    h(
      'div.confirm-actions',
      null,
      h('button.btn.btn-danger', {
        type: 'button',
        text: ctx.confirm,
        onclick: () => {
          closeSheet();
          ctx.onConfirm();
        },
      }),
      h('button.btn', { type: 'button', text: 'ביטול', onclick: closeSheet }),
    ),
  );
}

/**
 * Share a chosen set of points and routes ("מרשם"): as a link that opens exactly them, or as a file.
 * @param {{ title: string,
 *   points: Array<{ key: string, name: string, value: string }>,
 *   routes: Array<{ id: string, name: string, color: string, meta: string }>,
 *   onShare: (choice: { title: string, pointKeys: string[], routeIds: string[], as: 'link'|'kml'|'gpx' }) => void }} ctx
 */
export function openShareSheet(ctx) {
  const titleInput = h('input', { type: 'text', value: ctx.title, maxlength: 60, 'aria-label': 'שם המרשם' });
  const boxes = [];
  const status = h('p.share-status', { role: 'status' });
  const buttons = [];

  function update() {
    const n = boxes.filter((b) => b.kind === 'point' && b.input.checked).length;
    const m = boxes.filter((b) => b.kind === 'route' && b.input.checked).length;
    const parts = [n ? plural(n, 'נקודה אחת', '{n} נקודות') : '', m ? plural(m, 'ציר אחד', '{n} צירים') : ''];
    status.textContent = n || m ? t('ישותפו {what}', { what: joinAnd(parts) }) : t('לא נבחר כלום');
    for (const b of buttons) b.disabled = !n && !m;
  }

  const item = (kind, id, name, sub, swatch) => {
    const input = h('input', { type: 'checkbox', checked: true, onchange: update });
    boxes.push({ kind, id, input });
    return h(
      'li',
      null,
      h(
        'label.share-item',
        null,
        input,
        swatch ? h('span.route-swatch', { 'aria-hidden': 'true', style: `--swatch: ${swatch}` }) : h('span'),
        h('span.share-name', { text: name }),
        h('span.share-sub', { dir: 'ltr', text: sub }),
      ),
    );
  };

  const group = (label, kind, list) => {
    if (!list.length) return null;
    const all = h('button.btn-text', {
      type: 'button',
      text: 'הכל / כלום',
      onclick: () => {
        const mine = boxes.filter((b) => b.kind === kind);
        const on = !mine.every((b) => b.input.checked);
        for (const b of mine) b.input.checked = on;
        update();
      },
    });
    return h(
      'section.share-group',
      null,
      h('div.share-group-head', null, h('h3', { text: `${t(label)} (${list.length})` }), all),
      h('ul.share-list', null, ...list),
    );
  };

  const act = (as, text, primary) => {
    const b = h(`button.btn${primary ? '.btn-primary' : ''}`, {
      type: 'button',
      onclick: () =>
        ctx.onShare({
          title: titleInput.value.trim() || ctx.title,
          pointKeys: boxes.filter((x) => x.kind === 'point' && x.input.checked).map((x) => x.id),
          routeIds: boxes.filter((x) => x.kind === 'route' && x.input.checked).map((x) => x.id),
          as,
        }),
    });
    b.append(icon(as === 'link' ? 'share-2' : 'file-up'), t(text));
    buttons.push(b);
    return b;
  };

  openSheet(
    'שיתוף מרשם',
    h('label.detail-field', null, h('span.field-label', { text: 'שם' }), titleInput),
    group(
      'נקודות',
      'point',
      ctx.points.map((p) => item('point', p.key, p.name, p.value)),
    ),
    group(
      'צירים',
      'route',
      ctx.routes.map((r) => item('route', r.id, r.name, r.meta, r.color)),
    ),
    status,
    h('div.share-actions', null, act('link', 'שתף קישור', true), act('kml', 'קובץ KML'), act('gpx', 'קובץ GPX')),
    h('p.share-note', {
      text: 'הקישור פותח את מה שנבחר באתר הזה. קובץ KML שומר גם צבעים וכיוון של צירים, ונטען בחזרה כאן (תפריט > פתיחת קובץ), ב-Google Earth ובאפליקציות ניווט. GPX מתאים למכשירי GPS.',
    }),
  );
  update();
}

const EXPORT_NOTES = {
  kml: 'Google Earth ומערכות GIS',
  gpx: 'אפליקציות ניווט ומכשירי GPS',
  geojson: 'מערכות מידע גיאוגרפי ופיתוח',
  csv: 'Excel, עם עמודות UTM ו-ITM',
  pr: 'שלט רחפני Evo',
};

/**
 * @param {{ count: number, onExport: (id: string) => void }} ctx
 */
export function openExportSheet(ctx) {
  const items = Object.entries(EXPORTERS).map(([id, e]) =>
    h(
      'li',
      null,
      h(
        'button',
        // CSV and the Evo prescription hold points only.
        { type: 'button', disabled: !ctx.count && !e.routes, onclick: () => ctx.onExport(id) },
        icon('download'),
        h('span', { text: e.label }),
        h('span.tag', { text: `.${e.extension}` }),
        h('span.sub', { text: EXPORT_NOTES[id] }),
      ),
    ),
  );
  openSheet(
    t('ייצוא {what}', {
      what: joinAnd([
        ctx.count ? plural(ctx.count, 'נקודה אחת', '{n} נקודות') : '',
        ctx.routes ? plural(ctx.routes, 'ציר אחד', '{n} צירים') : '',
      ]),
    }),
    h('ul.menu-list', null, ...items),
    h('h3', { text: 'טעינת קובץ מרשם לשלט Evo' }),
    h('p', {
      text: 'העתק את קובץ ה-.pr לתיקייה Downloads/Sketches בשלט הרחפן, ואז ייבא אותו באפליקציה, בלשונית "מרשמים".',
    }),
  );
}

/**
 * @param {{ settings: object, onSettings: (c: object) => void, onImport: () => void, onHistory: () => void, onClear: () => void, onHelp: () => void }} ctx
 */
export function openMenuSheet(ctx) {
  const choice = (label, key, options) =>
    h(
      'div',
      null,
      h('h3', { text: label }),
      h(
        'div.choice-row',
        null,
        ...options.map(([value, text]) =>
          h('button.btn', {
            type: 'button',
            'aria-pressed': String(ctx.settings[key] === value),
            text,
            onclick: (e) => {
              ctx.onSettings({ [key]: value });
              for (const b of e.currentTarget.parentElement.children)
                b.setAttribute('aria-pressed', String(b === e.currentTarget));
            },
          }),
        ),
      ),
    );

  openSheet(
    'תפריט',
    h(
      'ul.menu-list',
      null,
      h(
        'li',
        null,
        h(
          'button',
          { type: 'button', onclick: ctx.onImport },
          icon('file-up'),
          h('span', { text: 'פתיחת קובץ' }),
          h('span'),
          h('span.sub', { text: 'KML, GPX, GeoJSON, CSV, מרשם או מפה אופליין (ZIP). אפשר גם לגרור קובץ לחלון.' }),
        ),
      ),
      h(
        'li',
        null,
        h(
          'button',
          { type: 'button', onclick: ctx.onOffline },
          icon('cloud-download'),
          h('span', { text: 'מפות אופליין' }),
          h('span'),
          h('span.sub', { text: 'הורדת אזורים לשימוש בלי קליטה, ושמירה לקובץ' }),
        ),
      ),
      h(
        'li',
        null,
        h(
          'button',
          { type: 'button', onclick: ctx.onHistory },
          icon('history'),
          h('span', { text: 'היסטוריה' }),
          h('span'),
          h('span.sub', { text: 'הודעות שהודבקו קודם במכשיר הזה' }),
        ),
      ),
      h(
        'li',
        null,
        h(
          'button',
          { type: 'button', onclick: ctx.onClear },
          icon('trash-2'),
          h('span', { text: 'נקה מסך' }),
          h('span'),
          h('span.sub', { text: 'מוחק את ההודעה, הנקודות והצירים (אחרי אישור)' }),
        ),
      ),
      h(
        'li',
        null,
        h(
          'button',
          { type: 'button', onclick: ctx.onHelp },
          icon('info'),
          h('span', { text: 'פורמטים נתמכים' }),
          h('span'),
          h('span.sub', { text: 'מה אפשר להדביק, ואיך מזהים כל פורמט' }),
        ),
      ),
    ),
    choice('ערכת תצוגה', 'theme', [
      ['auto', 'לפי המכשיר'],
      ['light', 'בהירה'],
      ['dark', 'כהה'],
      ['night', 'לילה (אדום)'],
    ]),
    choice('בהודעה המומרת', 'mode', [
      ['replace', 'החלף את הנ.צ.'],
      ['append', 'הוסף מתחת למקור'],
    ]),
    choice('שפה · Language', 'lang', [
      ['he', 'עברית'],
      ['en', 'English'],
    ]),
    choice('כיוון', 'angle', [
      ['deg', 'מעלות'],
      ['mils', 'מילים (6400)'],
    ]),
    h(
      'div.colophon',
      null,
      h('div', null, 'מפה טקטית · גרסה ', h('span.mono', { text: VERSION })),
      h(
        'div',
        null,
        'פיתח משה שרעבי · ',
        h('a', { href: 'https://wa.me/972546405831', target: '_blank', rel: 'noopener', text: 'וואטסאפ' }),
        ' · ',
        h('a', {
          href: 'https://github.com/moshe-sharabi/tactical-map',
          target: '_blank',
          rel: 'noopener',
          text: 'קוד מקור',
        }),
      ),
      h(
        'div',
        null,
        'פוליגונים: ',
        h('a', {
          href: 'https://yuvalbublil2.github.io/Bereshit-map/',
          target: '_blank',
          rel: 'noopener',
          text: 'מפת בראשית',
        }),
        '. הכל רץ במכשיר; שום הודעה לא נשלחת לשרת.',
      ),
    ),
  );
}

const timeFormat = new Intl.DateTimeFormat('he-IL', { dateStyle: 'short', timeStyle: 'short' });

/** @param {{ onRestore: (text: string) => void }} ctx */
export function openHistorySheet(ctx) {
  const list = loadHistory();
  if (!list.length) {
    openSheet('היסטוריה', h('p', { text: 'הודעות שהומרו יופיעו כאן. ההיסטוריה נשמרת רק במכשיר הזה.' }));
    return;
  }
  openSheet(
    'היסטוריה',
    h(
      'ul.menu-list',
      null,
      ...list.map((item) =>
        h(
          'li.history-item',
          null,
          h(
            'button',
            { type: 'button', onclick: () => ctx.onRestore(item.text) },
            icon('history'),
            h('span', { text: item.text.trim().split('\n')[0].slice(0, 60) }),
            h('span.tag', { text: `${item.count}` }),
            h('span.sub', { text: timeFormat.format(item.at) }),
          ),
        ),
      ),
    ),
    h('p'),
    h('button.btn-text', {
      type: 'button',
      text: 'מחק היסטוריה',
      onclick: () => {
        clearHistory();
        openHistorySheet(ctx);
      },
    }),
  );
}

export const EXAMPLES = [
  ['UTM', '709643/516887', 'קיצור שדה, אזור 36. גם 709643/3516887 או עם רווח'],
  ['ITM', '220333/630626', 'רשת ישראל החדשה'],
  ['MGRS', '36R YA 09643 16886', 'עם או בלי רווחים'],
  ['WGS84', '31.7683, 35.2137', 'מעלות עשרוניות, בכל סדר'],
  ['DMS', `31°46'05.9"N 35°12'49.3"E`, 'מעלות, דקות, שניות'],
  ['Google', 'https://maps.google.com/?q=31.7683,35.2137', 'קישורי מקום, חיפוש ומסלול'],
  ['Waze', 'https://waze.com/ul/hsv9h9r1', 'כולל קישורי שיתוף מקוצרים של Waze'],
  ['עוד', 'Apple Maps · OSM · Govmap · geo:', ''],
];

export function examplesTable() {
  return h(
    'table.examples',
    null,
    h(
      'tbody',
      null,
      ...EXAMPLES.map(([label, sample, note]) =>
        h(
          'tr',
          null,
          h('th.label', { scope: 'row', text: label }),
          h('td', null, h('code', { text: sample }), note ? h('div', { text: note }) : null),
        ),
      ),
    ),
  );
}

export function openHelpSheet() {
  openSheet(
    'פורמטים נתמכים',
    h('p', {
      text: 'אפשר להדביק הודעה שלמה. כל נ.צ. בה מזוהה, בכל פורמט, ומקבל שם מהטקסט שלפניו. כל הדוגמאות כאן הן אותה נקודה.',
    }),
    examplesTable(),
    h('h3', { text: 'כשהזיהוי לא חד-משמעי' }),
    h('p', {
      text: 'זוג מספרים כמו 724021/547439 יכול להיות UTM או ITM, ולפעמים הסדר הפוך. נבחרת הקריאה שנופלת בתוך ישראל, והאחרות זמינות בפרטי הנקודה.',
    }),
    h('h3', { text: 'קישורים מקוצרים' }),
    h('p', {
      text: 'קישורי maps.app.goo.gl נפתחים אוטומטית (צריך חיבור לאינטרנט). אם הקישור לא נפתח, פתח אותו בדפדפן, העתק את הכתובת המלאה והדבק אותה כאן.',
    }),
    h('h3', { text: 'סיבוב המפה' }),
    h('p', {
      text: 'סובב בשתי אצבעות, או גרור את המצפן שבין כלי המפה סביב עצמו (במחשב גם Alt וגרירה). הקשה על המצפן מחזירה לצפון. בניווט, הכפתור "כיוון ההתקדמות למעלה" מסובב את המפה איתך.',
    }),
    h('h3', { text: 'ציור ציר' }),
    h('p', {
      text: 'בכפתור העיפרון שבמפה: "נקודות" מוסיף נקודה בכל הקשה, ו"חופשי" מצייר בגרירת אצבע (שתי אצבעות עדיין מזיזות ומגדילות). הציר נשמר עם אורך, מרחק וכיוון לכל מקטע, עובר בקישור השיתוף, בייצוא KML/GPX/GeoJSON ובצילום המפה.',
    }),
  );
}
