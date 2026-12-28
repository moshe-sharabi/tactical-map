import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

const JERUSALEM = '31.768300, 35.213700';

test.beforeEach(async ({ page }) => {
  // Map tiles and the elevation API are third-party; keep tests offline and deterministic.
  await page.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());

  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on(
    'console',
    (msg) =>
      msg.type() === 'error' && !/net::ERR_FAILED|Failed to load resource/.test(msg.text()) && errors.push(msg.text()),
  );
  page.errors = errors;

  await page.goto('/');
});

test.afterEach(async ({ page }) => {
  expect(page.errors, 'no JavaScript errors on the page').toEqual([]);
});

const isMobile = (page) => page.viewportSize().width < 960;

/** Types a message in the composer, closes it, and opens the drawer on the list. */
async function enter(page, text) {
  await page.locator('#composeBtn').click();
  await page.locator('#input').fill(text);
  await page.locator('#showOnMapBtn').click();
  await showList(page);
}

const snap = (page) => page.locator('#drawer').getAttribute('data-snap');

/** Opens the drawer to half height, so the list can be used. */
async function showList(page) {
  if ((await snap(page)) === 'peek') await page.locator('#drawerGrip').click();
  await expect(page.locator('#drawer')).not.toHaveAttribute('data-snap', 'peek');
}

/** On a phone, lowers the drawer to its summary line so the map is free. */
async function openMap(page) {
  if (isMobile(page) && (await snap(page)) !== 'peek') {
    await page.locator('#drawerGrip').click();
    await expect(page.locator('#drawer')).toHaveAttribute('data-snap', 'peek');
  }
}

/** The part of the map not covered by the search bar, the tools or the drawer, in page pixels. */
async function mapBox(page) {
  const box = await page.locator('#map').boundingBox();
  const inset = await page.evaluate(() => {
    const st = getComputedStyle(document.getElementById('app'));
    const v = (k) => parseFloat(st.getPropertyValue(`--inset-${k}`)) || 0;
    return { top: v('top'), right: v('right'), bottom: v('bottom'), left: v('left') };
  });
  return {
    x: box.x + inset.left,
    y: box.y + inset.top,
    width: box.width - inset.left - inset.right,
    height: box.height - inset.top - inset.bottom,
  };
}

/** UTM and Google are buttons; the other formats are in the "more" list. */
async function chooseFormat(page, label) {
  const button = page.locator('#formats').getByRole('button', { name: label, exact: true });
  if (await button.count()) await button.click();
  else await page.locator('#formats select').selectOption(label.toLowerCase());
}

const points = (page) => page.locator('#pointsView li.point');

test('shows the empty state with examples', async ({ page }) => {
  await showList(page);
  await expect(page.getByRole('heading', { name: 'הדבק הודעה, נ.צ. או קישור' })).toBeVisible();
  await expect(page.locator('#pointsView table code')).toHaveCount(8);
  await expect(page.locator('#copyBtn')).toBeDisabled();
});

test('parses the sample message and names the points', async ({ page }) => {
  await showList(page);
  await page.getByRole('button', { name: 'נסה עם הודעה לדוגמה' }).click();
  await expect(points(page)).toHaveCount(3);
  await expect(page.locator('#status')).toContainText('3 נקודות');
  await expect(page.locator('#status')).toContainText('בראשית');
  // The first version's example: three springs in field UTM.
  await expect(points(page).locator('.point-name')).toHaveText(['1 - עין רשאש', '2 - עין סיילון', '3 - עין בובין']);
  await expect(page.locator('#copyBtn')).toBeEnabled();
});

test('every format converts the same point', async ({ page }) => {
  await enter(page, 'יעד 31.7683, 35.2137');
  const expected = {
    UTM: '709643/516887',
    ITM: '220333/630626',
    WGS84: JERUSALEM,
    MGRS: '36R YA 09643 16886',
  };
  for (const [label, value] of Object.entries(expected)) {
    await chooseFormat(page, label);
    await expect(points(page).locator('.point-coord')).toHaveText(value);
  }
});

test('reads a Google Maps link and converts it to UTM', async ({ page }) => {
  await enter(
    page,
    'הנה https://www.google.com/maps/place/Western+Wall/@31.7767,35.2345,17z/data=!3d31.7767!4d35.2345',
  );
  await expect(points(page)).toHaveCount(1);
  await chooseFormat(page, 'UTM');
  await expect(points(page).locator('.point-coord')).toHaveText(/^\d{6}\/\d{6}$/);
  await expect(points(page).locator('.point-meta')).toContainText('Google');
});

test('converts a whole message, in replace and append modes', async ({ page }) => {
  await enter(page, 'כינוס ב-31.7683, 35.2137 בשעה 10');
  await chooseFormat(page, 'ITM');
  await page.locator('#composeBtn').click();
  await expect(page.locator('#composeText')).toHaveText('כינוס ב-31.7683, 35.2137 בשעה 10');
  const out = page.locator('#messageView .message-output');
  await expect(out).toHaveText('כינוס ב-220333/630626 בשעה 10');

  await page.getByRole('button', { name: 'הצג גם את המקור' }).click();
  await expect(out).toContainText('31.7683, 35.2137');
  await expect(out).toContainText('220333/630626');
});

test('point details: all representations, rename, delete', async ({ page }) => {
  await enter(page, 'יעד 31.7683, 35.2137\nשני 220333/630626');
  await expect(points(page)).toHaveCount(2);

  await points(page).first().locator('.point-row').click();
  const details = points(page).first();
  await expect(details).toContainText('709643/516887');
  await expect(details).toContainText('36R YA 09643 16886');
  await expect(details.getByRole('link', { name: 'Waze' })).toHaveAttribute(
    'href',
    /waze\.com\/ul\?ll=31\.768300,35\.213700/,
  );

  // Renaming is on the name and removing on the row's button; the details only show and navigate.
  await expect(details.locator('.detail-actions .btn')).toHaveCount(2);
  await expect(details.getByRole('textbox')).toHaveCount(0);
});

test('remove a point from its row, and undo it', async ({ page }) => {
  await enter(page, THREE);
  await expect(points(page).nth(1).locator('.point-remove')).toHaveAttribute('aria-label', 'הסר את תצפית');
  await points(page).nth(1).locator('.point-remove').click();
  await expect(names(page)).toHaveText(['כינוס', 'מעיין']);
  await page.locator('#toast').getByRole('button', { name: 'בטל' }).click();
  await expect(names(page)).toHaveText(['כינוס', 'תצפית', 'מעיין']);
  await expect(page.locator('#toast')).toContainText('בוטל');
});

test('tap a point’s name to rename it', async ({ page }) => {
  await enter(page, THREE);
  // A tap on the name edits it right away, without opening the point.
  await points(page).first().locator('button.point-name').click();
  await expect(points(page).first().locator('.point-details')).toHaveCount(0);
  const field = points(page).first().locator('.point-name-input');
  await field.fill('נקודת כינוס');
  await field.press('Enter');
  await expect(names(page)).toHaveText(['נקודת כינוס', 'תצפית', 'מעיין']);
});

test('an ambiguous grid pair can be read the other way', async ({ page }) => {
  await enter(page, '220333/630626');
  await points(page).first().locator('.point-row').click();
  const select = points(page).first().locator('select');
  await expect(select).toBeVisible();
  const before = await points(page).first().locator('.rep-value').first().textContent();
  await select.selectOption({ index: 1 });
  await expect(points(page).first().locator('.rep-value').first()).not.toHaveText(before);
});

test('copies a single coordinate', async ({ page }) => {
  await enter(page, '220333/630626');
  await chooseFormat(page, 'ITM');
  await points(page).first().getByRole('button', { name: 'העתק 220333/630626', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('220333/630626');
});

test('shows markers on the map and adds a point with a long press', async ({ page }) => {
  await showList(page);
  await page.getByRole('button', { name: 'נסה עם הודעה לדוגמה' }).click();
  await openMap(page);
  await expect(page.locator('#map .pin')).toHaveCount(3);

  const box = await mapBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3, { button: 'right' });
  await expect(page.locator('#map .pin')).toHaveCount(4);
});

test('opens points from a shared link', async ({ page }) => {
  await page.goto('/#p=31.768300,35.213700,%D7%A0%D7%A7%D7%95%D7%93%D7%94~32.040975,35.372470,B');
  await expect(page.locator('#map .pin')).toHaveCount(2);
  await showList(page);
  await expect(points(page)).toHaveCount(2);
  await expect(points(page).first().locator('.point-name')).toHaveText('נקודה');
});

test('exports KML and an Evo prescription', async ({ page }) => {
  await enter(page, 'יעד 31.7683, 35.2137\nשני 32.040975, 35.37247');

  await page.locator('#exportBtn').click();
  let download = page.waitForEvent('download');
  await page.getByRole('button', { name: /KML/ }).click();
  let file = await download;
  expect(file.suggestedFilename()).toMatch(/^Map_\d{8}_\d{4}_[A-Z0-9]+\.kml$/);
  const kml = await readFile(await file.path(), 'utf8');
  expect(kml).toContain('<name>יעד</name>');
  expect(kml).toContain('35.2137000,31.7683000');

  await page.locator('#exportBtn').click();
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: /מרשם Evo/ }).click();
  file = await download;
  expect(file.suggestedFilename()).toMatch(/\.pr$/);
  const pr = JSON.parse(await readFile(await file.path(), 'utf8'));
  expect(Object.keys(pr)).toEqual(['prescription', 'sketches']);
  expect(pr.sketches).toHaveLength(2);
});

test('imports a GPX file', async ({ page }) => {
  await showList(page);
  const gpx =
    '<?xml version="1.0"?><gpx version="1.1"><wpt lat="31.7683" lon="35.2137"><name>ממקובץ</name></wpt></gpx>';
  await page
    .locator('#fileInput')
    .setInputFiles({ name: 'route.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) });
  await expect(points(page)).toHaveCount(1);
  await expect(points(page).locator('.point-name')).toHaveText('ממקובץ');
});

test('renders names as text, never as HTML', async ({ page }) => {
  await enter(page, '<img src=x onerror="window.__xss=1"> 220333/630626');
  await expect(points(page)).toHaveCount(1);
  await expect(page.locator('#pointsView img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test('explains short links that cannot be resolved', async ({ page }) => {
  await enter(page, 'https://maps.app.goo.gl/AbCdEf123');
  await expect(page.locator('#pointsView')).toContainText('לא הצלחתי לפתוח את הקישור המקוצר');
});

test('opens a short link through the Worker', async ({ page }) => {
  let release;
  const replied = new Promise((resolve) => (release = resolve));
  await page.route('https://tactical-map.tactical-map.workers.dev/resolve?**', async (route) => {
    await replied;
    await route.fulfill({
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({
        url: 'https://www.google.com/maps/place/Western+Wall/@31.7767,35.2345,17z/data=!3d31.7767!4d35.2345',
      }),
    });
  });
  await enter(page, 'מפגש https://maps.app.goo.gl/AbCdEf123');
  await expect(page.locator('#pointsView')).toContainText('פותח את הקישור המקוצר');
  release();
  await expect(points(page)).toHaveCount(1);
  await expect(points(page).locator('.point-meta')).toContainText('Google');
  await expect(page.locator('#input')).toHaveValue(/google\.com\/maps\/place\/Western/);
});

test('picks a theme in the menu and remembers it', async ({ page }) => {
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  for (const [label, value] of [
    ['כהה', 'dark'],
    ['לילה (אדום)', 'night'],
    ['בהירה', 'light'],
    ['לילה (אדום)', 'night'],
  ]) {
    await page.getByRole('button', { name: 'תפריט' }).click();
    await page.locator('#sheet').getByRole('button', { name: label, exact: true }).click();
    expect(await theme()).toBe(value);
    await page.keyboard.press('Escape');
  }
  await page.reload();
  expect(await theme()).toBe('night');
});

test('restores the last session after a reload', async ({ page }) => {
  await enter(page, 'יעד 220333/630626');
  await expect(points(page)).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator('#input')).toHaveValue('יעד 220333/630626');
  await expect(page.locator('#composeText')).toHaveText('יעד 220333/630626');
  await expect(points(page)).toHaveCount(1);
});

test('the menu shows the version and the credit', async ({ page }) => {
  await page.getByRole('button', { name: 'תפריט' }).click();
  const sheet = page.locator('#sheet');
  await expect(sheet).toContainText(pkg.version);
  await expect(sheet.getByRole('link', { name: /וואטסאפ|WhatsApp/ })).toHaveAttribute(
    'href',
    'https://wa.me/972546405831',
  );
  await expect(sheet).toContainText('משה שרעבי');
});

/* ----------------------------- map layers and image ---------------------------- */

// A 1×1 PNG served for every tile host, with the CORS header real tile servers send.
const TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const TILE_HOSTS =
  /google\.com\/vt|virtualearth\.net|arcgisonline\.com|govmap\.gov\.il|opentopomap\.org|openstreetmap\.org|waymarkedtrails\.org|workers\.dev\/govmap/;

async function serveTiles(page) {
  await page.route(TILE_HOSTS, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: TILE,
    }),
  );
}

test('layers menu: main maps first, the rest behind "more maps"', async ({ page }) => {
  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  const panel = page.locator('#layersPanel');
  const more = panel.locator('details.layers-more');
  await expect(more).not.toHaveAttribute('open', '');
  const visibleBases = panel.locator('input[name="base"]:visible');
  await expect(visibleBases).toHaveCount(7);

  await more.locator('summary').click();
  await expect(panel.locator('input[name="base"]:visible')).toHaveCount(25);
  await panel.getByText('תבליט · Google').click();

  await page.reload();
  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  // The chosen map is remembered, and its section opens by itself.
  await expect(page.locator('#layersPanel details.layers-more')).toHaveAttribute('open', '');
  await expect(page.locator('#layersPanel label', { hasText: 'תבליט · Google' }).locator('input')).toBeChecked();
});

test('zoom stops two levels past the map’s real tiles, with a digital zoom notice', async ({ page }) => {
  await serveTiles(page);
  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel details.layers-more summary').click();
  await page.locator('#layersPanel').getByText('מפת רחובות קלה · Govmap').click();
  await page.keyboard.press('Escape');
  const zoomIn = page.locator('[data-map="zoomIn"]');
  for (let i = 0; i < 12 && !(await zoomIn.isDisabled()); i++) {
    await zoomIn.click();
    await page.waitForTimeout(300);
  }
  await expect(zoomIn).toBeDisabled();
  await expect(page.locator('.map-badge')).toBeVisible();
  await expect(page.locator('.map-badge')).toHaveText('הגדלה דיגיטלית');
});

test('the 1:25,000 map asks to zoom in, and shows a stand-in map until then', async ({ page }) => {
  const requested = [];
  page.on('request', (r) => requested.push(r.url()));
  await serveTiles(page);
  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel').getByText('טופוגרפית 1:25,000 · Govmap').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.map-badge')).toHaveText('טופוגרפית 1:25,000: התקרב כדי לראות');
  await expect.poll(() => requested.some((u) => u.includes('opentopomap.org'))).toBe(true);
  expect(requested.some((u) => u.includes('Topo25k'))).toBe(false);
});

test('map image: frame the points, pick quality, download a JPEG', async ({ page }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439\nתצפית 723400/548100');
  await openMap(page);
  await page.locator('[data-map="snapshot"]').click();
  await page.getByRole('button', { name: 'סביב הנקודות' }).click();

  const sheet = page.locator('#sheet');
  await expect(sheet.getByRole('heading', { name: 'צילום מפה' })).toBeVisible();
  const choices = sheet.locator('input[name="quality"]');
  expect(await choices.count()).toBeGreaterThanOrEqual(2);
  await expect(sheet.locator('.choice-list small').first()).toContainText('MB');
  await sheet.locator('select').selectOption('utm');

  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'הורד תמונה' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Map_\d{8}_\d{4}_[A-Z0-9]+\.jpg$/);
  const bytes = await readFile(await file.path());
  expect(bytes[0]).toBe(0xff);
  expect(bytes[1]).toBe(0xd8);
  await expect(sheet.locator('.snapshot-progress')).toContainText('מוכן');
});

test('map image: an overlay that stops shallower than the image is enlarged, not left out', async ({ page }) => {
  // Tiles seen on the map would be reused from the device; this test watches the requests.
  await page.evaluate(() => localStorage.setItem('tm.settings', JSON.stringify({ tileCache: false })));
  await page.reload();
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439\nתצפית 723400/548100');
  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel').getByText('גבולות ושמות מקומות').click();
  await page.keyboard.press('Escape');
  await page.locator('[data-map="snapshot"]').click();
  await page.getByRole('button', { name: 'סביב הנקודות' }).click();
  const sheet = page.locator('#sheet');
  // The deepest quality drawn on one canvas: deeper than the names layer's tiles (zoom 16).
  await sheet.locator('.choice-list label', { hasText: 'מקסימלית' }).locator('input').check();
  const requested = [];
  page.on('request', (r) => requested.push(r.url()));
  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'הורד תמונה' }).click();
  await download;
  const names = requested.filter((u) => u.includes('Reference/World_Boundaries_and_Places'));
  expect(names.length).toBeGreaterThan(0);
  const zooms = names.map((u) => Number(u.match(/tile\/(\d+)\//)[1]));
  expect(Math.max(...zooms)).toBe(16);
});

test('map image: two taps mark the corners', async ({ page }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439');
  await openMap(page);
  await page.locator('[data-map="snapshot"]').click();
  const box = await mapBox(page);
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await expect(page.locator('#mapReadout')).toContainText('הקש על הפינה השנייה');
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.7);
  await expect(page.locator('#sheet').getByRole('heading', { name: 'צילום מפה' })).toBeVisible();
  // Closing the sheet clears the selection rectangle.
  await page.locator('#sheet [data-action="closeSheet"]').click();
  await expect(page.locator('#map path.leaflet-interactive[stroke-dasharray="6 5"]')).toHaveCount(0);
});

/** Drags one finger along points relative to a box, with real touch events (CDP). */
async function touchDrag(page, box, points) {
  const cdp = await page.context().newCDPSession(page);
  const at = ([x, y]) => [{ x: box.x + x * box.width, y: box.y + y * box.height, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(points[0]) });
  for (const p of points.slice(1)) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(p) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('map image: a finger drag marks the area on a phone', async ({ page }) => {
  test.skip(!isMobile(page), 'touch only');
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439');
  await openMap(page);
  await page.locator('[data-map="snapshot"]').click();
  const path = Array.from({ length: 12 }, (_, i) => [0.2 + i * 0.05, 0.2 + i * 0.05]);
  await touchDrag(page, await mapBox(page), path);
  await expect(page.locator('#sheet').getByRole('heading', { name: 'צילום מפה' })).toBeVisible();
});

/* --------------------------------- routes --------------------------------- */

async function tapMap(page, fractions) {
  const box = await mapBox(page);
  for (const [x, y] of fractions) {
    await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
    await page.waitForTimeout(350); // keep taps apart, or Leaflet reads two as a double-click zoom
  }
}

const readout = (page) => page.locator('#mapReadout');

test('route: tap vertices, undo one, finish, and see its legs in the list', async ({ page }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439');
  await openMap(page);
  await page.locator('[data-map="draw"]').click();
  await expect(page.locator('[data-map="draw"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(readout(page).getByRole('textbox', { name: 'שם הציר' })).toHaveValue('ציר 1');
  await expect(readout(page).getByRole('button', { name: 'סיום' })).toBeDisabled();

  await tapMap(page, [
    [0.3, 0.2],
    [0.6, 0.25],
    [0.6, 0.45],
    [0.2, 0.55],
  ]);
  await expect(readout(page)).toContainText('3 מקטעים');
  await readout(page).getByRole('button', { name: 'בטל אחרון' }).click();
  await expect(readout(page)).toContainText('2 מקטעים');
  await readout(page).getByRole('button', { name: 'סיום' }).click();
  await expect(page.locator('[data-map="draw"]')).toHaveAttribute('aria-pressed', 'false');

  await showList(page);
  const route = page.locator('li.route');
  await expect(route).toHaveCount(1);
  await expect(route.locator('.route-name')).toHaveText('ציר 1');
  await expect(route.locator('.route-meta')).toContainText('2 מקטעים');
  await route.getByRole('button', { name: 'מקטעים' }).click();
  await expect(route.locator('.route-legs li')).toHaveCount(2);
  await expect(route.locator('.route-legs li').first()).toContainText(/\d+°/);

  await route.getByRole('button', { name: 'שנה שם' }).click();
  await route.locator('.route-name-input').fill('ציר צפוני');
  await route.locator('.route-name-input').press('Enter');
  await expect(route.locator('.route-name')).toHaveText('ציר צפוני');

  // Kept across a reload.
  await page.reload();
  await showList(page);
  await expect(page.locator('li.route .route-name')).toHaveText('ציר צפוני');
});

test('route: freehand with a finger on a phone', async ({ page }) => {
  test.skip(!isMobile(page), 'touch only');
  await serveTiles(page);
  await openMap(page);
  await page.locator('[data-map="draw"]').click();
  await readout(page).getByRole('button', { name: 'חופשי' }).click();
  await expect(page.locator('#map')).toHaveClass(/is-drawing/);
  // A wavy stroke: many samples, simplified to a handful of vertices.
  const stroke = Array.from({ length: 40 }, (_, i) => [0.15 + i * 0.018, 0.4 + Math.sin(i / 4) * 0.12]);
  await touchDrag(page, await mapBox(page), stroke);
  await expect(readout(page)).toContainText('מקטעים');
  await readout(page).getByRole('button', { name: 'סיום' }).click();
  await expect(page.locator('#map')).not.toHaveClass(/is-drawing/);
  await showList(page);
  await expect(page.locator('li.route')).toHaveCount(1);
  const legs = Number((await page.locator('li.route .route-meta').textContent()).match(/(\d+) מקטעים/)[1]);
  expect(legs).toBeGreaterThan(2);
  expect(legs).toBeLessThan(39);
});

test('route: freehand with a mouse, then share it in a link', async ({ page, context }) => {
  test.skip(isMobile(page), 'mouse');
  await serveTiles(page);
  await page.locator('[data-map="draw"]').click();
  await readout(page).getByRole('button', { name: 'חופשי' }).click();
  const box = await mapBox(page);
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++)
    await page.mouse.move(box.x + box.width * (0.2 + i * 0.03), box.y + box.height * (0.3 + (i % 5) * 0.02));
  await page.mouse.up();
  await readout(page).getByRole('button', { name: 'סיום' }).click();
  await expect(page.locator('li.route')).toHaveCount(1);
  const meta = await page.locator('li.route .route-meta').textContent();

  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => delete navigator.share);
  await page.locator('#shareBtn').click();
  await page.locator('#sheet').getByRole('button', { name: 'שתף קישור' }).click();
  const shared = await page.evaluate(() => navigator.clipboard.readText());
  const url = shared.match(/https?:\/\/\S+/)[0];
  expect(url).toMatch(/#r=/);

  const other = await context.newPage();
  await other.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await other.goto(url);
  await expect(other.locator('li.route .route-name')).toHaveText('ציר 1');
  await expect(other.locator('li.route .route-meta')).toHaveText(meta);
});

test('route: exported to GPX as a track', async ({ page }) => {
  await page.goto('/#r=' + encodeURIComponent('דרך') + '~' + encodeURIComponent('_p~iF~ps|U_ulLnnqC'));
  await showList(page);
  await expect(page.locator('li.route .route-name')).toHaveText('דרך');
  await page.locator('#exportBtn').click();
  await expect(page.getByRole('button', { name: /CSV/ })).toBeDisabled();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /GPX/ }).click();
  const gpx = await readFile(await (await download).path(), 'utf8');
  expect(gpx).toContain('<trk><name>דרך</name>');
  expect(gpx).toContain('<trkpt lat="40.7000000" lon="-120.9500000"/>');
});

test('route: drawn into the map image', async ({ page }) => {
  await serveTiles(page);
  const route = [
    [31.77, 35.22],
    [31.78, 35.23],
    [31.775, 35.24],
  ];
  const { encodeCoords } = await import('../../js/core/route.js');
  await page.goto('/#r=' + encodeURIComponent('דרך') + '~' + encodeURIComponent(encodeCoords(route)));
  await openMap(page);
  await page.locator('[data-map="snapshot"]').click();
  await page.getByRole('button', { name: 'כל התצוגה' }).click();
  const sheet = page.locator('#sheet');
  await expect(sheet.getByLabel('צירים (1)')).toBeChecked();
  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'הורד תמונה' }).click();
  await download;
  await expect(sheet.locator('.snapshot-progress')).toContainText('מוכן');
});

test('route: panning with two fingers while drawing freehand adds nothing', async ({ page }) => {
  test.skip(!isMobile(page), 'touch only');
  await serveTiles(page);
  await openMap(page);
  await page.locator('[data-map="draw"]').click();
  await readout(page).getByRole('button', { name: 'חופשי' }).click();
  const box = await mapBox(page);
  const cdp = await page.context().newCDPSession(page);
  const at = (x, y, id) => ({ x: box.x + x * box.width, y: box.y + y * box.height, id });
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  // Both fingers land before either moves: the case that used to leave the first finger's stroke behind.
  await send('touchStart', [at(0.4, 0.4, 1), at(0.6, 0.4, 2)]);
  for (let i = 1; i <= 10; i++) {
    await send('touchMove', [at(0.4, 0.4 + i * 0.02, 1), at(0.6, 0.4 + i * 0.02, 2)]);
    await page.waitForTimeout(16);
  }
  await send('touchEnd', []);
  await page.waitForTimeout(200);
  await expect(readout(page).getByRole('button', { name: 'בטל אחרון' })).toBeDisabled();
  await expect(readout(page)).toContainText('צייר באצבע');
});

/* ------------------------------ map-first shell ------------------------------ */

const THREE = 'כינוס 31.7683, 35.2137\nתצפית 31.8123, 35.2234\nמעיין 31.9345, 35.3456';
const names = (page) => points(page).locator('.point-name');

test('the drawer: a tap on its head opens and closes it, the keyboard opens it all the way', async ({ page }) => {
  const drawer = page.locator('#drawer');
  await expect(drawer).toHaveAttribute('data-snap', isMobile(page) ? 'peek' : 'half');
  await page.locator('#drawerGrip').click();
  await expect(drawer).toHaveAttribute('data-snap', isMobile(page) ? 'half' : 'peek');
  await page.locator('#drawerGrip').click();
  await expect(drawer).toHaveAttribute('data-snap', isMobile(page) ? 'peek' : 'half');
  await page.locator('#drawerGrip').focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(drawer).toHaveAttribute('data-snap', 'full');
});

test('the drawer follows a finger drag on its head', async ({ page }) => {
  test.skip(!isMobile(page), 'touch only');
  const head = await page.locator('#drawerHead').boundingBox();
  const vh = page.viewportSize().height;
  // Up from the head to near the top: the drawer opens all the way.
  const up = Array.from({ length: 10 }, (_, i) => [0.5, 0.5 - (i * (head.y - 120)) / 9 / head.height]);
  await touchDrag(page, head, up);
  await expect(page.locator('#drawer')).toHaveAttribute('data-snap', 'full');
  const top = await page.locator('#drawerHead').boundingBox();
  const down = Array.from({ length: 10 }, (_, i) => [0.5, 0.5 + (i * (vh - 60 - top.y)) / 9 / top.height]);
  await touchDrag(page, top, down);
  await expect(page.locator('#drawer')).toHaveAttribute('data-snap', 'peek');
});

test('pin mode: pin the map centre, move the map, pin again', async ({ page }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 31.7683, 35.2137');
  await openMap(page);
  await page.locator('[data-map="pin"]').click();
  await expect(page.locator('#pinCross')).toBeVisible();
  await expect(readout(page)).toContainText(/\d{6}\/\d{6}/);
  const first = await readout(page).locator('.pin-readout .coord').textContent();

  await readout(page).getByRole('button', { name: 'נעץ כאן' }).click();
  await expect(page.locator('#map .pin')).toHaveCount(2);
  await expect(page.locator('#toast')).toContainText('נוספה');

  await page.waitForTimeout(400); // let the map settle from framing the points
  const box = await mapBox(page);
  // Start away from the centre, where the pinned markers sit (pressing one would drag it instead).
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55, { steps: 8 });
  await page.mouse.up();
  await expect(readout(page).locator('.pin-readout .coord')).not.toHaveText(first);
  await readout(page).getByRole('button', { name: 'נעץ כאן' }).click();
  await expect(page.locator('#map .pin')).toHaveCount(3);

  await readout(page).getByRole('button', { name: 'סיום' }).click();
  await expect(page.locator('#pinCross')).toBeHidden();
  await showList(page);
  await expect(names(page)).toHaveText(['כינוס', 'נקודה 2', 'נקודה 3']);
});

/** Drags the handle of item `from` to the middle of item `to`. */
async function dragHandle(page, from, to) {
  const handle = await points(page).nth(from).locator('.point-handle').boundingBox();
  const source = await points(page).nth(from).boundingBox();
  const target = await points(page).nth(to).boundingBox();
  const sx = handle.x + handle.width / 2;
  const sy = handle.y + handle.height / 2;
  // Move the row's middle just past the target row's middle.
  const ty = sy + target.y + target.height / 2 - (source.y + source.height / 2) + (to > from ? 8 : -8);
  if (isMobile(page)) {
    const box = { x: 0, y: 0, width: 1, height: 1 };
    const path = Array.from({ length: 12 }, (_, i) => [sx, sy + ((ty - sy) * i) / 11]);
    await touchDrag(page, box, path);
  } else {
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx, ty, { steps: 12 });
    await page.mouse.up();
  }
}

test('reorder by dragging the handle', async ({ page }) => {
  await enter(page, THREE);
  await page.locator('#drawerGrip').focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#drawer')).toHaveAttribute('data-snap', 'full');
  await page.waitForTimeout(400); // let the drawer finish opening before measuring the rows
  await dragHandle(page, 2, 0);
  await expect(names(page)).toHaveText(['מעיין', 'כינוס', 'תצפית']);
  await dragHandle(page, 0, 1);
  await expect(names(page)).toHaveText(['כינוס', 'מעיין', 'תצפית']);
  // The map numbers follow the list.
  await expect(page.locator('#map .pin')).toHaveText(['1', '2', '3']);
  await expect(points(page).locator('.pin-badge')).toHaveText(['1', '2', '3']);
  await expect(page.locator('#toast')).toContainText('עברה למקום 2');

  // The new order is kept after a reload (the converted message keeps the text's order).
  await page.waitForTimeout(400);
  await page.reload();
  await showList(page);
  await expect(names(page)).toHaveText(['כינוס', 'מעיין', 'תצפית']);
});

test('the full screen button uses the browser’s full screen', async ({ page }) => {
  const button = page.locator('[data-map="fullscreen"]');
  const supported = await page.evaluate(() => document.fullscreenEnabled);
  if (!supported) {
    await expect(button).toBeHidden();
    return;
  }
  await button.click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await button.click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

test('selecting a marker opens the drawer on its point', async ({ page }) => {
  await enter(page, THREE);
  await openMap(page);
  await page.locator('#map .pin', { hasText: '3' }).click();
  await expect(page.locator('#drawer')).not.toHaveAttribute('data-snap', 'peek');
  await expect(points(page).nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(points(page).nth(2).locator('.point-details')).toBeVisible();
});

/* --------------------------- routes: name, colour, direction --------------------------- */

test('route: named, coloured and directed while drawing; reversed from the list', async ({ page }) => {
  await serveTiles(page);
  await openMap(page);
  await page.locator('[data-map="draw"]').click();
  await readout(page).getByRole('textbox', { name: 'שם הציר' }).fill('ציר חילוץ');
  await readout(page).getByRole('radio', { name: 'ירוק' }).click();
  await readout(page).getByLabel('כיווני').check();
  await tapMap(page, [
    [0.25, 0.2],
    [0.7, 0.25],
    [0.6, 0.5],
  ]);
  await expect(page.locator('#map .route-arrow').first()).toBeVisible();
  await expect(page.locator('#map .route-arrow path').first()).toHaveAttribute('fill', '#16a34a');
  await readout(page).getByRole('button', { name: 'סיום' }).click();

  await showList(page);
  const route = page.locator('li.route');
  await expect(route.locator('.route-name')).toHaveText('ציר חילוץ');
  await expect(route.locator('.route-swatch')).toHaveAttribute('style', /#16a34a/);
  const savedRoute = () => page.evaluate(() => JSON.parse(localStorage.getItem('tm.session') || '{}').routes?.[0]);
  await expect.poll(async () => (await savedRoute())?.color).toBe('#16a34a');
  const first = await savedRoute();
  expect(first.directed).toBe(true);

  await route.getByRole('button', { name: 'הפוך כיוון' }).click();
  await expect.poll(async () => (await savedRoute()).coords).toEqual(first.coords.slice().reverse());
  const reversed = await savedRoute();
  expect(reversed.coords).toEqual(first.coords.slice().reverse());

  await route.getByRole('button', { name: 'צבע הציר' }).click();
  await route.getByRole('radio', { name: 'כחול' }).click();
  await expect(route.locator('.route-swatch')).toHaveAttribute('style', /#2563eb/);
  await route.getByRole('button', { name: 'בטל כיוון' }).click();
  await expect(page.locator('#map .route-arrow')).toHaveCount(0);

  // A press outside the colours closes them, and the press still does what it pressed.
  await route.getByRole('button', { name: 'צבע הציר' }).click();
  await expect(route.locator('.color-swatches')).toBeVisible();
  await route.getByRole('button', { name: 'כיווני' }).click();
  await expect(route.locator('.color-swatches')).toHaveCount(0);
  await expect.poll(async () => (await savedRoute()).directed).toBe(true);
});

/* --------------------------------- share a selection -------------------------------- */

test('share: choose points and routes, as a link that opens just them', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(
    '/#p=31.768300,35.213700,%D7%90~32.040975,35.372470,%D7%91&r=' +
      encodeURIComponent('דרך') +
      '~' +
      encodeURIComponent('_p~iF~ps|U_ulLnnqC') +
      '!3d',
  );
  await page.evaluate(() => delete navigator.share);
  await showList(page);
  await page.locator('#shareBtn').click();
  const sheet = page.locator('#sheet');
  await expect(sheet.locator('.share-item')).toHaveCount(3);
  await sheet.locator('.share-item', { hasText: '1. א' }).locator('input').uncheck();
  await expect(sheet.locator('.share-status')).toHaveText('ישותפו נקודה אחת וציר אחד');
  await sheet.getByRole('button', { name: 'שתף קישור' }).click();
  const shared = await page.evaluate(() => navigator.clipboard.readText());
  expect(shared).toContain('724021/547439');
  expect(shared).not.toContain('709643/516887');

  const other = await context.newPage();
  await other.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await other.goto(shared.match(/https?:\/\/\S+/)[0]);
  await other.locator('#drawerGrip').click();
  await expect(other.locator('#pointsView li.point .point-name')).toHaveText(['ב']);
  await expect(other.locator('li.route .route-name')).toHaveText('דרך');
  await expect(other.locator('li.route .route-swatch')).toHaveAttribute('style', /#16a34a/);
});

test('share: as a KML file that loads back with its routes', async ({ page }) => {
  await page.goto('/#r=' + encodeURIComponent('דרך') + '~' + encodeURIComponent('_p~iF~ps|U_ulLnnqC') + '!2d');
  // No file sharing in the test browser: the file is downloaded instead.
  await page.evaluate(() => {
    delete navigator.share;
    delete navigator.canShare;
  });
  await page.locator('#shareBtn').click();
  await page.locator('#sheet input[aria-label="שם המרשם"]').fill('מרשם בוקר');
  const download = page.waitForEvent('download');
  await page.locator('#sheet').getByRole('button', { name: 'קובץ KML' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Map_\d{8}_\d{4}_[A-Z0-9]+\.kml$/);
  const kml = await readFile(await file.path(), 'utf8');
  expect(kml).toContain('<name>מרשם בוקר</name>');

  await page.goto('/');
  await page.locator('[data-action="clearScreen"]:visible').first().click();
  await page.locator('#sheet').getByRole('button', { name: 'נקה הכל' }).click();
  await expect(page.locator('li.route')).toHaveCount(0);
  await page.locator('#fileInput').setInputFiles({
    name: 'shared.kml',
    mimeType: 'application/vnd.google-earth.kml+xml',
    buffer: Buffer.from(kml),
  });
  await showList(page);
  await expect(page.locator('li.route .route-name')).toHaveText('דרך');
  await expect(page.locator('li.route .route-swatch')).toHaveAttribute('style', /#dc2626/);
  await expect(page.locator('li.route').getByRole('button', { name: 'הפוך כיוון' })).toBeVisible();
});

/* ---------------------------- clear, sample, formats, grid ---------------------------- */

test('clear screen asks first, and keeps the message in history', async ({ page }) => {
  await enter(page, THREE);
  await page.locator('#clearScreenBtn').click();
  const sheet = page.locator('#sheet');
  await expect(sheet).toContainText('יימחקו 3 נקודות וההודעה');
  await sheet.getByRole('button', { name: 'ביטול' }).click();
  await expect(points(page)).toHaveCount(3);

  await page.locator('#clearScreenBtn').click();
  await sheet.getByRole('button', { name: 'נקה הכל' }).click();
  await expect(points(page)).toHaveCount(0);
  await expect(page.locator('#map .pin')).toHaveCount(0);
  await expect(page.locator('#clearScreenBtn')).toBeDisabled();
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('tm.history')));
  expect(history[0].text).toBe(THREE);
});

test('the sample message is in the composer', async ({ page }) => {
  await page.locator('#composeBtn').click();
  await page.locator('#sampleBtn').click();
  await expect(page.locator('#input')).toHaveValue(/עין רשאש\n724021\/547439/);
  await expect(page.locator('#sampleBtn')).toBeHidden();
});

test('formats: UTM and Google first, the rest in a list; details fold the rest away', async ({ page }) => {
  await enter(page, 'יעד 220333/630626');
  await expect(page.locator('#formats button')).toHaveText(['UTM', 'Google']);
  await chooseFormat(page, 'MGRS');
  await expect(page.locator('#formats .format-more')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#formats .format-more span')).toHaveText('MGRS');

  await points(page).first().locator('.point-row').click();
  const details = points(page).first();
  // UTM, how it was written (ITM) and the chosen format (MGRS) are shown; the rest are folded.
  await expect(details.locator('.point-details > table.reps th')).toHaveText(['UTM', 'ITM', 'MGRS']);
  await expect(details.locator('.reps-more th').first()).toBeHidden();
  await details.locator('.reps-more summary').click();
  await expect(details.locator('.reps-more th')).toHaveText(['UTM 36N', 'WGS84', 'DMS']);
});

test('coordinate grid: UTM lines with their values, kept for the next visit', async ({ page }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439');
  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel .grid-choice label', { hasText: 'UTM' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#map .grid-label').first()).toBeVisible();
  const labels = await page.locator('#map .grid-label').allTextContents();
  expect(labels.some((l) => /^72\d|^547|^724/.test(l))).toBe(true);
  await page.reload();
  await expect(page.locator('#map .grid-label').first()).toBeVisible();
});

test('the latest aerial photo is the GovMap main map, through the Worker', async ({ page }) => {
  const requested = [];
  page.on('request', (r) => requested.push(r.url()));
  await serveTiles(page);
  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel').getByText('תצלום אוויר עדכני · Govmap').click();
  await expect
    .poll(() => requested.some((u) => /workers\.dev\/govmap\/latest\/\d+\/\d+\/\d+\.jpg$/.test(u)))
    .toBe(true);
});

/* ------------------------------- navigation ------------------------------ */

const BASE = { latitude: 31.3, longitude: 35.3 };
/** A position `north` and `east` meters from BASE. */
const offset = (north, east = 0) => ({
  latitude: BASE.latitude + north / 110540,
  longitude: BASE.longitude + east / (111320 * Math.cos((BASE.latitude * Math.PI) / 180)),
  accuracy: 5,
});
/** Sends compass readings (Android style, absolute alpha) every 100 ms; alpha 270 is east. */
const compassReads = (page, alpha) =>
  page.evaluate((a) => {
    window.__compass = setInterval(() => {
      const e = new Event('deviceorientationabsolute');
      Object.assign(e, { alpha: a, beta: 0, gamma: 0 });
      dispatchEvent(e);
    }, 100);
  }, alpha);
/** Walks north from BASE, `step` meters a fix. */
async function walkNorth(page, context, from, to, step = 10) {
  for (let m = from; m <= to; m += step) {
    await context.setGeolocation(offset(m));
    await page.waitForTimeout(150);
  }
}
const navPanel = (page) => page.locator('#navPanel');

test('navigate to a point: distance, an arrow, and where the heading comes from', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(offset(0));
  await enter(page, 'יעד 31.309000, 35.300000');
  await points(page).first().locator('.point-row').click();
  await points(page).first().getByRole('button', { name: 'נווט' }).click();

  await expect(navPanel(page)).toBeVisible();
  await expect(page.locator('.searchbar')).toBeHidden();
  await expect(navPanel(page).locator('.nav-title')).toHaveText('ניווט אל יעד');
  await expect(navPanel(page).locator('.nav-distance')).toHaveText(/^99\d מ׳$/);
  await expect(navPanel(page).locator('.nav-sub')).toContainText('0°');

  // A compass facing east: the target (north) is to the left.
  await compassReads(page, 270);
  await expect(navPanel(page).locator('.nav-heading')).toHaveText('מצפן');
  const turn = await navPanel(page)
    .locator('.nav-arrow')
    .evaluate((el) => parseFloat(el.style.getPropertyValue('--turn')));
  expect(turn).toBeGreaterThan(-100);
  expect(turn).toBeLessThan(-90);

  await navPanel(page).getByRole('button', { name: 'עצור ניווט' }).click();
  await expect(navPanel(page)).toBeHidden();
  await expect(page.locator('.searchbar')).toBeVisible();
});

test('navigate a route: GPS heading when the compass is wrong, off-route alarm, record the way', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(offset(0));
  // 300 m north, then 300 m east.
  const a = offset(0);
  const b = offset(300);
  const c = offset(300, 300);
  const line = await page.evaluate(
    async (coords) => (await import('/js/core/route.js')).encodeCoords(coords),
    [a, b, c].map((p) => [p.latitude, p.longitude]),
  );
  await page.goto('/#r=' + encodeURIComponent('דרך') + '~' + encodeURIComponent(line) + '!1');
  await showList(page);
  await page.locator('li.route').getByRole('button', { name: 'נווט' }).click();
  await expect(navPanel(page).locator('.nav-title')).toHaveText('ניווט בציר דרך');
  await expect(navPanel(page).locator('.nav-route')).toContainText('לנקודה 1 מתוך 2');
  await navPanel(page).getByRole('button', { name: 'הקלט מסלול' }).click();

  // The compass says east while the walk goes north: flagged, and the GPS course is used instead.
  await compassReads(page, 270);
  await walkNorth(page, context, 10, 200);
  await expect(navPanel(page).locator('.nav-heading')).toHaveText('GPS · המצפן מזייף');
  await expect(navPanel(page).locator('.nav-heading')).toHaveClass(/warn/);

  // 80 m east of the route for a few fixes.
  for (const m of [150, 160, 170, 180]) {
    await context.setGeolocation(offset(m, 80));
    await page.waitForTimeout(150);
  }
  await expect(navPanel(page).locator('.nav-off')).toHaveText('מחוץ לציר: 80 מ׳ ימינה ממנו');
  await expect(page.locator('#toast')).toContainText('סטית מהציר');

  // Recording is apart from navigation: it goes on after navigation stops, and its own stop keeps
  // the recorded way as a directed route.
  await navPanel(page).getByRole('button', { name: 'עצור ניווט' }).click();
  await expect(navPanel(page)).toBeHidden();
  await expect(page.locator('#recChip')).toBeVisible();
  await page.locator('#recChip').getByRole('button', { name: 'עצור הקלטה (נשמר כציר)' }).click();
  await expect(page.locator('#recChip')).toBeHidden();
  await expect(page.locator('#toast')).toContainText('נשמר בצירים');
  await showList(page);
  await expect(page.locator('li.route .route-name')).toHaveText(['דרך', /^מסלול \d\d:\d\d$/]);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tm.session')).routes[1]);
  expect(saved?.directed ?? true).toBe(true);
});

test('a recording left by a closed page is kept as a route on the next visit', async ({ page }) => {
  const coords = [offset(0), offset(100)].map((p) => [p.latitude, p.longitude]);
  await page.evaluate((c) => localStorage.setItem('tm.track', JSON.stringify(c)), coords);
  await page.reload();
  await expect(page.locator('#toast')).toContainText('מסלול שהוקלט קודם נשמר');
  await showList(page);
  await expect(page.locator('li.route .route-name')).toHaveText('מסלול מוקלט (שוחזר)');
  expect(await page.evaluate(() => localStorage.getItem('tm.track'))).toBeNull();
});

test('the heading source can be set by hand, and is kept', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(offset(0));
  await enter(page, 'יעד 31.309000, 35.300000');
  await points(page).first().locator('.point-row').click();
  await points(page).first().getByRole('button', { name: 'נווט' }).click();
  await compassReads(page, 270);
  const modes = navPanel(page).getByRole('group', { name: 'מקור הכיוון' });
  await expect(modes.getByRole('button', { name: 'אוטו' })).toHaveAttribute('aria-pressed', 'true');
  await expect(navPanel(page).locator('.nav-heading')).toHaveText('מצפן');
  await modes.getByRole('button', { name: 'GPS' }).click();
  await expect(modes.getByRole('button', { name: 'GPS' })).toHaveAttribute('aria-pressed', 'true');
  // Standing still: no GPS course yet, even with a compass.
  await expect(navPanel(page).locator('.nav-heading')).toHaveText('GPS · זוז לקבלת כיוון');
  await walkNorth(page, context, 10, 120);
  await expect(navPanel(page).locator('.nav-heading')).toHaveText(/^GPS/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tm.settings')).navHeading)).toBe('gps');
});

test('a route that continues where the first ends is navigated next', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(offset(0));
  const enc = (pts) =>
    page.evaluate(
      async (coords) => (await import('/js/core/route.js')).encodeCoords(coords),
      pts.map((p) => [p.latitude, p.longitude]),
    );
  const first = await enc([offset(0), offset(200)]);
  const second = await enc([offset(210), offset(400)]);
  await page.goto(
    '/#r=' +
      [
        `${encodeURIComponent('אחד')}~${encodeURIComponent(first)}!1d`,
        `${encodeURIComponent('שניים')}~${encodeURIComponent(second)}!2d`,
      ].join('&r='),
  );
  await showList(page);
  await expect(page.locator('li.route')).toHaveCount(2);
  await page.locator('li.route').first().getByRole('button', { name: 'נווט' }).click();
  await expect(page.locator('#toast')).toContainText('2 צירים ברצף');
  await expect(navPanel(page).locator('.nav-route')).toContainText('ציר 1 מתוך 2');
  await walkNorth(page, context, 10, 210, 20);
  await expect(page.locator('#toast')).toContainText('ממשיך לציר "שניים"');
  await expect(navPanel(page).locator('.nav-route')).toContainText('ציר 2 מתוך 2');
  await expect(navPanel(page).locator('.nav-title')).toHaveText('ניווט בציר שניים');
});

test('layers: hide the Bereshit polygons, and go back to the default map', async ({ page }) => {
  await enter(page, THREE);
  await openMap(page);
  await expect(page.locator('#map path.leaflet-interactive').first()).toBeVisible();
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel').getByLabel('פוליגוני בראשית של הנקודות').uncheck();
  await expect(page.locator('#map path.leaflet-interactive')).toHaveCount(0);
  await page.locator('#layersPanel').getByText('מפת רחובות · Govmap').click();
  await page.locator('#layersPanel').getByRole('button', { name: 'חזרה לברירת המחדל' }).click();
  await expect(page.locator('#layersPanel').getByLabel('פוליגוני בראשית של הנקודות')).toBeChecked();
  const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('tm.settings')));
  expect(settings.base).toBe('google');
  expect(settings.bereshit).toBe(true);
});

test('tap a route’s name to rename it; its actions are buttons', async ({ page }) => {
  await page.goto('/#r=' + encodeURIComponent('דרך') + '~' + encodeURIComponent('_p~iF~ps|U_ulLnnqC') + '!2');
  await showList(page);
  // The empty row between the name and the delete button does not start a rename.
  const row = await page.locator('li.route .route-row').boundingBox();
  const name = await page.locator('li.route .route-name').boundingBox();
  expect(name.width).toBeLessThan(row.width / 2);
  await page.mouse.click(name.x - 40, name.y + name.height / 2);
  await expect(page.locator('li.route .route-name-input')).toHaveCount(0);
  await page.locator('li.route .route-name').click();
  const field = page.locator('li.route').getByRole('textbox', { name: 'שם הציר' });
  await field.fill('דרך חדשה');
  await field.press('Enter');
  await expect(page.locator('li.route .route-name')).toHaveText('דרך חדשה');
  await page.locator('li.route').getByRole('button', { name: 'מחק את' }).click();
  await expect(page.locator('li.route')).toHaveCount(0);
  await page.locator('#toast').getByRole('button', { name: 'בטל' }).click();
  await expect(page.locator('li.route .route-name')).toHaveText('דרך חדשה');
});

/* ------------------------------------- English ------------------------------------- */

/** Visible Hebrew text and labels, other than the word for Hebrew in the language choice. */
const visibleHebrew = (page) =>
  page.evaluate(() => {
    const he = /[֐-׿]/;
    const out = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode())
      if (n.parentElement?.offsetParent && he.test(n.nodeValue)) out.add(n.nodeValue.trim());
    for (const el of document.querySelectorAll('[title], [aria-label], [placeholder]'))
      for (const a of ['title', 'aria-label', 'placeholder'])
        if (he.test(el.getAttribute(a) || '')) out.add(`${a}: ${el.getAttribute(a)}`);
    out.delete('עברית');
    return [...out];
  });

test('the menu switches the interface to English, left to right, and back', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="menu"]').first().click();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page).toHaveTitle('Tactical Map');

  await enter(page, '1 - Spring\n724021/547439\n\n2 - Hill\n716912/549590');
  await expect(page.locator('#pointsView .point')).toHaveCount(2);
  await expect(page.locator('#drawer')).toContainText('2 points');
  expect(await visibleHebrew(page)).toEqual([]);

  await page.locator('[data-action="menu"]').first().click();
  await expect(page.locator('#sheet')).toContainText('Supported formats');
  expect(await visibleHebrew(page)).toEqual([]);
  await page.getByRole('button', { name: 'עברית' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('#drawer')).toContainText('2 נקודות');
});

test('in English, the share, export and layer screens have no Hebrew left', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('tm.settings', JSON.stringify({ lang: 'en' })));
  await page.goto('/#r=' + encodeURIComponent('Road') + '~' + encodeURIComponent('_p~iF~ps|U_ulLnnqC') + '!2');
  await page.reload();
  await enter(page, '1 - Spring\n724021/547439');
  await expect(page.locator('li.route')).toContainText('Road');
  await page.locator('.route-swatch-btn').click();
  await page.locator('li.route').getByRole('button', { name: 'Legs' }).click();
  expect(await visibleHebrew(page)).toEqual([]);

  await page.locator('[data-action="share"]').first().click();
  await expect(page.locator('#sheet')).toContainText('Share link');
  await expect(page.locator('#sheet')).not.toContainText('null');
  expect(await visibleHebrew(page)).toEqual([]);
  await page.keyboard.press('Escape');

  await page.locator('[data-action="export"]').first().click();
  await expect(page.locator('#sheet')).toContainText('Export');
  expect(await visibleHebrew(page)).toEqual([]);
  await page.keyboard.press('Escape');

  await openMap(page);
  await page.locator('[data-map="layers"]').click();
  await expect(page.locator('#layersPanel')).toContainText('Base map');
  expect(await visibleHebrew(page)).toEqual([]);
});

test('sharing only a route shows no empty points group', async ({ page }) => {
  await page.goto('/#r=' + encodeURIComponent('דרך') + '~' + encodeURIComponent('_p~iF~ps|U_ulLnnqC') + '!2');
  await expect(page.locator('li.route')).toHaveCount(1);
  await page.locator('[data-action="share"]').first().click();
  await expect(page.locator('#sheet')).toContainText('ישותפו ציר אחד');
  await expect(page.locator('#sheetBody')).not.toContainText('null');
});

test('record a track from the map tools, without navigating', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(offset(0));
  const record = page.locator('[data-map="record"]');
  await record.click();
  await expect(page.locator('#recChip')).toBeVisible();
  await expect(record).toHaveAttribute('aria-pressed', 'true');
  await expect(navPanel(page)).toBeHidden();
  await expect(page.locator('.searchbar')).toBeVisible();
  await walkNorth(page, context, 10, 120);
  await expect(page.locator('#recChip .rec-distance')).toHaveText(/^1[12]\d מ׳$/);
  // Saved as it grows, for a page closed mid-way.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tm.track')).length)).toBeGreaterThan(1);

  // The same button stops it.
  await record.click();
  await expect(page.locator('#recChip')).toBeHidden();
  await expect(record).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#toast')).toContainText('נשמר בצירים');
  await showList(page);
  await expect(page.locator('li.route .route-name')).toHaveText([/^מסלול \d\d:\d\d$/]);
  expect(await page.evaluate(() => localStorage.getItem('tm.track'))).toBeNull();
});

test('reorder routes by dragging the handle', async ({ page }) => {
  const route = (name, line) => encodeURIComponent(name) + '~' + encodeURIComponent(line) + '!2';
  await page.goto(
    '/#r=' +
      [route('א', '_p~iF~ps|U_ulLnnqC'), route('ב', '_p~iF~ps|U_ulLnnqD'), route('ג', '_p~iF~ps|U_ulLnnqE')].join(
        '&r=',
      ),
  );
  await showList(page);
  const routeNames = page.locator('li.route .route-name');
  await expect(routeNames).toHaveText(['א', 'ב', 'ג']);
  await page.locator('#drawerGrip').focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(400);
  const handle = await page.locator('li.route').nth(2).locator('.route-handle').boundingBox();
  const target = await page.locator('li.route').nth(0).boundingBox();
  const sx = handle.x + handle.width / 2;
  const sy = handle.y + handle.height / 2;
  const ty = target.y + 4;
  if (isMobile(page)) {
    const path = Array.from({ length: 12 }, (_, i) => [sx, sy + ((ty - sy) * i) / 11]);
    await touchDrag(page, { x: 0, y: 0, width: 1, height: 1 }, path);
  } else {
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx, ty, { steps: 12 });
    await page.mouse.up();
  }
  await expect(routeNames).toHaveText(['ג', 'א', 'ב']);
  await expect(page.locator('#toast')).toContainText('עבר למקום 1');
});

/* --------------------------------- offline maps -------------------------------- */

/** Opens the offline maps screen from the layers menu. */
async function openOffline(page) {
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel').getByRole('button', { name: 'מפות אופליין' }).click();
  await expect(page.locator('#sheet').getByRole('heading', { name: 'מפות אופליין' })).toBeVisible();
}

/** Downloads the area around the points at the least detail offered. */
async function downloadArea(page, name) {
  await openOffline(page);
  const sheet = page.locator('#sheet');
  await sheet.getByRole('button', { name: 'הורדת אזור' }).click();
  await expect(page.locator('.map-readout')).toContainText('סמן את האזור להורדה');
  await page.getByRole('button', { name: 'סביב הנקודות' }).click();
  await expect(sheet.getByRole('heading', { name: 'הורדת אזור' })).toBeVisible();
  const choices = sheet.locator('input[name="detail"]');
  expect(await choices.count()).toBeGreaterThanOrEqual(3);
  await expect(sheet.locator('.choice-list small').first()).toContainText('אריחים');
  await choices.last().check();
  await sheet.getByRole('textbox', { name: 'שם האזור' }).fill(name);
  await sheet.getByRole('button', { name: 'הורדה', exact: true }).click();
  await expect(page.locator('#toast')).toContainText(`"${name}" זמין בלי חיבור`);
  await expect(page.locator('#dlChip')).toBeHidden();
}

test('offline maps: download an area, and see it without a connection', async ({ page, context }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439\nתצפית 723400/548100');
  await openMap(page);
  await downloadArea(page, 'אזור בדיקה');

  await openOffline(page);
  const sheet = page.locator('#sheet');
  const pack = sheet.locator('.offline-pack');
  await expect(pack).toHaveCount(1);
  await expect(pack).toContainText('אזור בדיקה');
  await expect(pack).toContainText('לוויין · Google');
  await expect(pack.locator('.offline-partial')).toHaveCount(0);

  // No connection: the tile servers fail, and the map shows the kept tiles.
  await page.unroute(TILE_HOSTS);
  const requested = [];
  await page.route(TILE_HOSTS, (route) => {
    requested.push(route.request().url());
    return route.abort();
  });
  await context.setOffline(true);
  await expect(page.locator('#offlineChip')).toBeVisible();
  await pack.locator('.offline-name').click();
  await expect(page.locator('#sheet')).toBeHidden();
  await expect
    .poll(() => page.locator('.leaflet-tile-pane img.leaflet-tile-loaded[src^="blob:"]').count())
    .toBeGreaterThan(0);
  expect(requested).toEqual([]);
  await context.setOffline(false);
  await expect(page.locator('#offlineChip')).toBeHidden();
});

test('offline maps: save an area to a file, delete it, and load it back', async ({ page }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439\nתצפית 723400/548100');
  await openMap(page);
  await downloadArea(page, 'עין גדי');

  await openOffline(page);
  const sheet = page.locator('#sheet');
  const tiles = await page.evaluate(async () => {
    const db = await new Promise((r) => (indexedDB.open('tm-tiles').onsuccess = (e) => r(e.target.result)));
    return new Promise(
      (r) => (db.transaction('packs').objectStore('packs').getAll().onsuccess = (e) => r(e.target.result[0].tiles)),
    );
  });
  expect(tiles).toBeGreaterThan(5);

  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'שמור לקובץ' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Offline_\d{8}_[A-Z0-9]+\.zip$/);
  const path = await file.path();
  const bytes = await readFile(path);
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  expect(bytes.includes(Buffer.from('"format": "tactical-map-offline"'))).toBe(true);

  await sheet.getByRole('button', { name: 'מחק אזור' }).click();
  await sheet.getByRole('button', { name: 'מחק', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('"עין גדי" נמחק');
  await expect(sheet.getByText('עוד לא הורדת אזורים.')).toBeVisible();

  const chooser = page.waitForEvent('filechooser');
  await sheet.getByRole('button', { name: 'טעינה מקובץ' }).click();
  await (await chooser).setFiles(path);
  await expect(page.locator('#toast')).toContainText('"עין גדי" נטען וזמין בלי חיבור');
  await openOffline(page);
  await expect(sheet.locator('.offline-pack')).toHaveCount(1);
  await expect(sheet.locator('.offline-pack')).toContainText('עין גדי');
  await expect(sheet.locator('.offline-partial')).toHaveCount(0);
});

test('offline maps: a file that is not an offline map is refused', async ({ page }) => {
  await page.locator('[data-action="menu"]').first().click();
  await page.locator('#fileInput').setInputFiles({
    name: 'other.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('not a zip at all'),
  });
  await expect(page.locator('#toast')).toContainText('הקובץ אינו מפה אופליין שנשמרה באתר.');
});

test('offline maps: tiles seen on the map are kept, within the size chosen', async ({ page }) => {
  await serveTiles(page);
  await openMap(page);
  await expect.poll(() => page.locator('img.leaflet-tile-loaded').count()).toBeGreaterThan(0);
  await page.waitForTimeout(800); // kept tiles are written together, a moment later

  await openOffline(page);
  const sheet = page.locator('#sheet');
  await expect(sheet.locator('.offline-usage')).toContainText(/שמורים .* \(\d+ אריחים\)/);
  await expect(sheet.getByRole('checkbox', { name: /שמור במכשיר כל מפה שנצפתה/ })).toBeChecked();
  await sheet.getByRole('combobox', { name: 'גודל מרבי' }).selectOption('500');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tm.settings')).tileCacheMB)).toBe(500);

  await sheet.getByRole('button', { name: 'נקה', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('המפות שנצפו נמחקו מהמכשיר');
  await expect(sheet.locator('.offline-usage')).toContainText('(0 אריחים)');

  await sheet.getByRole('checkbox', { name: /שמור במכשיר כל מפה שנצפתה/ }).uncheck();
  await expect(sheet.getByRole('combobox', { name: 'גודל מרבי' })).toBeDisabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tm.settings')).tileCache)).toBe(false);
});

test('offline maps: a stopped download is kept in part and finished later', async ({ page }) => {
  let delay = 200;
  await page.route(TILE_HOSTS, async (route) => {
    await new Promise((r) => setTimeout(r, delay));
    await route
      .fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TILE })
      .catch(() => {});
  });
  await enter(page, 'כינוס 724021/547439\nתצפית 723400/548100');
  await openMap(page);
  await openOffline(page);
  const sheet = page.locator('#sheet');
  await sheet.getByRole('button', { name: 'הורדת אזור' }).click();
  await page.getByRole('button', { name: 'סביב הנקודות' }).click();
  await sheet.locator('input[name="detail"]').nth(1).check();
  await sheet.getByRole('button', { name: 'הורדה', exact: true }).click();
  const chip = page.locator('#dlChip');
  await expect(chip.locator('.dl-percent')).not.toHaveText('0%');
  await chip.getByRole('button', { name: 'עצור' }).click();
  await expect(page.locator('#toast')).toContainText('ההורדה נעצרה');
  await expect(chip).toBeHidden();

  await openOffline(page);
  await expect(sheet.locator('.offline-partial')).toContainText(/חלקי: חסרים \d+ אריחים/);
  delay = 0;
  await sheet.getByRole('button', { name: 'השלם הורדה' }).click();
  await expect(page.locator('#toast')).toContainText('זמין בלי חיבור');
  await openOffline(page);
  await expect(sheet.locator('.offline-pack')).toHaveCount(1);
  await expect(sheet.locator('.offline-partial')).toHaveCount(0);
});
