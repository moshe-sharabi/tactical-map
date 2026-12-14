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

async function enter(page, text) {
  await page.locator('#input').fill(text);
}

async function chooseFormat(page, label) {
  await page.locator('#formats').getByRole('button', { name: label, exact: true }).click();
}

const points = (page) => page.locator('#pointsView li.point');

test('shows the empty state with examples', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'הדבק הודעה, נ.צ. או קישור' })).toBeVisible();
  await expect(page.locator('#pointsView table code')).toHaveCount(8);
  await expect(page.locator('#copyBtn')).toBeDisabled();
});

test('parses the sample message and names the points', async ({ page }) => {
  await page.getByRole('button', { name: 'נסה עם הודעה לדוגמה' }).click();
  await expect(points(page)).toHaveCount(3);
  await expect(page.locator('#status')).toContainText('3 נקודות');
  await expect(page.locator('#status')).toContainText('בראשית');
  await expect(points(page).locator('.point-name')).toHaveText(['נקודת כינוס', 'תצפית', 'מעיין']);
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
  await page.getByRole('tab', { name: /הודעה/ }).click();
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

  const name = details.getByRole('textbox', { name: 'שם הנקודה' });
  await name.fill('מחסום');
  await name.press('Tab');
  await expect(points(page).first().locator('.point-name')).toHaveText('מחסום');

  await points(page).first().getByRole('button', { name: 'הסר' }).click();
  await expect(points(page)).toHaveCount(1);
  await expect(points(page).locator('.point-name')).toHaveText('שני');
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
  await page.getByRole('button', { name: 'נסה עם הודעה לדוגמה' }).click();
  if (isMobile(page)) await page.getByRole('tab', { name: /מפה/ }).click();
  await expect(page.locator('#map .pin')).toHaveCount(3);

  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3, { button: 'right' });
  await expect(page.locator('#map .pin')).toHaveCount(4);
});

test('opens points from a shared link', async ({ page }) => {
  await page.goto('/#p=31.768300,35.213700,%D7%A0%D7%A7%D7%95%D7%93%D7%94~32.040975,35.372470,B');
  if (isMobile(page)) {
    await expect(page.locator('#map .pin')).toHaveCount(2);
    await page.getByRole('tab', { name: /נקודות/ }).click();
  }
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

test('cycles themes and remembers the choice', async ({ page }) => {
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const seen = new Set([await theme()]);
  for (let i = 0; i < 3; i++) {
    await page.locator('#themeBtn').click();
    seen.add(await theme());
  }
  expect([...seen].sort()).toEqual(['dark', 'light', 'night']);
  const current = await theme();
  await page.reload();
  expect(await theme()).toBe(current);
});

test('restores the last session after a reload', async ({ page }) => {
  await enter(page, 'יעד 220333/630626');
  await expect(points(page)).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator('#input')).toHaveValue('יעד 220333/630626');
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

async function openMap(page) {
  if (isMobile(page)) await page.getByRole('tab', { name: /מפה/ }).click();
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
  await expect(panel.locator('input[name="base"]:visible')).toHaveCount(24);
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
  await page.locator('#layersPanel').getByText('מפת רחובות (גרסה ישירה) · Govmap').click();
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

test('map image: two taps mark the corners', async ({ page }) => {
  await serveTiles(page);
  await enter(page, 'כינוס 724021/547439');
  await openMap(page);
  await page.locator('[data-map="snapshot"]').click();
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await expect(page.locator('#mapReadout')).toContainText('הקש על הפינה השנייה');
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.7);
  await expect(page.locator('#sheet').getByRole('heading', { name: 'צילום מפה' })).toBeVisible();
  // Closing the sheet clears the selection rectangle.
  await page.locator('#sheet [data-action="closeSheet"]').click();
  await expect(page.locator('#map path.leaflet-interactive[stroke-dasharray="6 5"]')).toHaveCount(0);
});

/** Drags one finger along points relative to an element, with real touch events (CDP). */
async function touchDrag(page, locator, points) {
  const box = await locator.boundingBox();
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
  await touchDrag(page, page.locator('#map'), path);
  await expect(page.locator('#sheet').getByRole('heading', { name: 'צילום מפה' })).toBeVisible();
});
