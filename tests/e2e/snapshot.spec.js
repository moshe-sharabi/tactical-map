// The map image: turned with the map or aligned to north, and full quality past the canvas limits.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';

/** A PNG tile whose colour tells its address, with a dark cross that isn't in its middle. */
function tile(x, y) {
  const row = (r) => {
    const px = [0];
    for (let c = 0; c < 256; c++)
      px.push(
        ...(Math.abs(r - 60) < 4 || Math.abs(c - 90) < 4 ? [20, 20, 60] : [90 + (x % 4) * 40, 90 + (y % 4) * 40, 120]),
      );
    return px;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.from([0, 0, 1, 0, 0, 0, 1, 0, 8, 2, 0, 0, 0]);
  const rows = Buffer.from(Array.from({ length: 256 }, (_, r) => row(r)).flat());
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const TILES = new Map();
for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) TILES.set(`${x}/${y}`, tile(x, y));

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost)/, (route) => {
    const url = route.request().url();
    const x = Number(url.match(/x=(\d+)/)?.[1] ?? 0);
    const y = Number(url.match(/y=(\d+)/)?.[1] ?? 0);
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: TILES.get(`${x % 4}/${y % 4}`),
    });
  });
  page.errors = [];
  page.on('pageerror', (err) => page.errors.push(err.message));
  await page.goto('/');
});
test.afterEach(async ({ page }) => {
  expect(page.errors, 'no JavaScript errors on the page').toEqual([]);
});

const sheet = (page) => page.locator('#sheet');

/** Opens the image sheet for the frame around the points, on a map turned by `turns` × 15 degrees. */
async function openImage(page, turns, text = 'כינוס 31.7683, 35.2137') {
  await page.locator('#composeBtn').click();
  await page.locator('#input').fill(text);
  await page.locator('#showOnMapBtn').click();
  if (page.viewportSize().width < 960 && (await page.locator('#drawer').getAttribute('data-snap')) !== 'peek')
    await page.locator('#drawerGrip').click();
  await page.waitForTimeout(400);
  if (turns) await page.locator('[data-map="compass"]').focus();
  for (let i = 0; i < turns; i++) await page.keyboard.press('ArrowRight');
  await page.locator('[data-map="snapshot"]').click();
  await page.getByRole('button', { name: 'סביב הנקודות' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'צילום מפה' })).toBeVisible();
}

/** Downloads the image and reads its size and some of its pixels in the browser. */
async function getImage(page, button = 'הורד תמונה', at = []) {
  const wait = page.waitForEvent('download', { timeout: 60000 });
  await sheet(page).getByRole('button', { name: button }).click();
  const file = await wait;
  const bytes = await readFile(await file.path());
  const seen = await page.evaluate(
    async ({ data, points }) => {
      const blob = await (await fetch(`data:image/jpeg;base64,${data}`)).blob();
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(1, 1);
      const ctx = c.getContext('2d');
      return {
        width: bmp.width,
        height: bmp.height,
        colors: points.map(([x, y]) => {
          ctx.drawImage(bmp, -Math.round(x * bmp.width), -Math.round(y));
          return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
        }),
      };
    },
    { data: bytes.toString('base64'), points: at },
  );
  return { ...seen, bytes, name: file.suggestedFilename() };
}

test('on a turned map the image keeps the angle, unless aligned to north', async ({ page }) => {
  await openImage(page, 3);
  const align = sheet(page).getByRole('checkbox', { name: /ליישר לצפון/ });
  await expect(align).not.toBeChecked();
  await expect(sheet(page).locator('.align-north')).toContainText('45° למעלה');
  const size = () => sheet(page).locator('.choice-list small').first().textContent();
  const turned = await size();
  const outline = page.locator('#map path[stroke-dasharray="6 5"]');
  const before = await outline.getAttribute('d');
  const image = await getImage(page);
  expect(turned.replace(/[^\d×]/g, ' ')).toContain(`${image.width}×`);

  await align.check();
  await expect(sheet(page).locator('.align-north')).toContainText('הצפון למעלה');
  expect(await size()).not.toBe(turned);
  await expect(outline).not.toHaveAttribute('d', before);
  const north = await getImage(page);
  expect(north.name).toMatch(/\.jpg$/);
});

test('north-up there is nothing to align', async ({ page }) => {
  await openImage(page, 0);
  await expect(sheet(page).locator('.align-north')).toHaveCount(0);
});

test('full quality: a warning before, and an image past the canvas limits', async ({ page }) => {
  test.setTimeout(90000);
  await openImage(page, 2);
  const warning = sheet(page).locator('.snapshot-warning');
  await expect(warning).toBeHidden();
  const full = sheet(page).locator('.choice-list label').last();
  await expect(full.locator('strong')).toHaveText('מלאה');
  await full.locator('input').check();
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('קובץ כבד');
  await expect(warning).toContainText('MB');
  await expect(warning).toContainText('אריחי מפה');

  // The lone point is in the middle of its frame; the caption strip is under the map, in white.
  const [w, h] = (await full.locator('small').textContent())
    .match(/(\d+)×(\d+)/)
    .slice(1)
    .map(Number);
  expect(w * h).toBeGreaterThan(16_000_000);
  const image = await getImage(page, 'הורד בכל זאת', [
    [0.5, h / 2 - 25],
    [0.5, h + 8],
  ]);
  expect(image.width).toBe(w);
  expect(image.height).toBeGreaterThan(h);
  const [pin, strip] = image.colors;
  expect(pin[0]).toBeGreaterThan(200);
  expect(pin[2]).toBeLessThan(80);
  expect(Math.min(...strip)).toBeGreaterThan(240);
  await expect(sheet(page).locator('.snapshot-progress')).toContainText('מוכן');

  // Back to an ordinary quality: no warning.
  await sheet(page).locator('.choice-list input').first().check();
  await expect(warning).toBeHidden();
  await expect(sheet(page).getByRole('button', { name: 'הורד תמונה' })).toBeVisible();
});

test('full quality is not offered on a volunteer-run map', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('tm.settings', JSON.stringify({ base: 'osm' })));
  await page.reload();
  await openImage(page, 0, 'א 31.7683, 35.2137\nב 31.8123, 35.2634');
  const full = sheet(page).locator('.choice-list label').last();
  await expect(full.locator('input')).toBeDisabled();
  await expect(full).toContainText('לא מאפשרת');
});

for (const bearing of [0, 37])
  test(`strips and canvas draw the same picture, at ${bearing}°`, async ({ page }) => {
    const result = await page.evaluate(async (deg) => {
      const { planSnapshot, frameBounds } = await import('/js/core/snapshot.js');
      const { renderSnapshot, renderLargeSnapshot } = await import('/js/ui/snapshot.js');
      const { getBase, getOverlay } = await import('/js/core/layers.js');
      const frame = { lat: 31.7683, lon: 35.2137, bearing: deg, width: 2300 / 2 ** 18, height: 900 / 2 ** 18 };
      const bounds = frameBounds(frame);
      const area = deg ? frame : bounds;
      const job = {
        source: { ...getBase('google') },
        // One layer deeper than its tiles, enlarged.
        overlays: [
          {
            ...getOverlay('esri-places'),
            url: 'https://tiles.test/?x={x}&y={y}&z={z}',
            maxNativeZoom: 16,
            opacity: 0.4,
          },
        ],
        plan: planSnapshot(area, 18),
        area,
        bounds,
        points: [
          { index: 1, name: 'כינוס', lat: 31.7683, lon: 35.2137 },
          { index: 2, name: 'תצפית', lat: 31.769, lon: 35.217 },
        ],
        polygons: [],
        route: true,
        routes: [],
        grid: 'utm',
        describe: (p) => p.lat.toFixed(4),
        caption: { title: 'מפה', corners: '-', date: '1.1.2026' },
      };
      const { canvas, failed } = await renderSnapshot(job);
      const large = await renderLargeSnapshot(job);
      const bmp = await createImageBitmap(large.blob);
      const same = bmp.width === canvas.width && bmp.height === canvas.height;
      const read = (img) => {
        const c = new OffscreenCanvas(canvas.width, canvas.height);
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height).data;
      };
      const [a, b] = [read(canvas), read(bmp)];
      let far = 0;
      let missing = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90) far++;
        if (a[i] === 217 && a[i + 1] === 220 && a[i + 2] === 223) missing++;
      }
      return { same, failed: failed + large.failed, far: far / (a.length / 4), missing: missing / (a.length / 4) };
    }, bearing);
    expect(result.same).toBe(true);
    expect(result.failed).toBe(0);
    expect(result.far).toBeLessThan(0.005);
    expect(result.missing).toBeLessThan(0.001);
  });

for (const [lang, dir] of [
  ['he', 'rtl'],
  ['en', 'ltr'],
])
  test(`the details under each choice read ${dir} in ${lang}, with no part broken in two`, async ({ page }) => {
    await page.evaluate((l) => localStorage.setItem('tm.settings', JSON.stringify({ lang: l })), lang);
    await page.reload();
    const check = async () => {
      const lines = sheet(page).locator('.choice-list small');
      await expect(lines.first()).toBeVisible();
      const seen = await lines.evaluateAll((all) =>
        all.map((el) => {
          const name = el.previousElementSibling;
          const start = (node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const rects = [...range.getClientRects()];
            return getComputedStyle(el).direction === 'rtl'
              ? Math.max(...rects.map((r) => r.right))
              : Math.min(...rects.map((r) => r.left));
          };
          return {
            dir: getComputedStyle(el).direction,
            apart: Math.abs(start(name) - start(el)),
            broken: [...el.querySelectorAll('bdi')].filter(
              // Mixed directions make several boxes on one line; a second line shows in their tops.
              (b) => new Set([...b.getClientRects()].map((r) => Math.round(r.top))).size > 1,
            ).length,
          };
        }),
      );
      for (const line of seen) {
        expect(line.dir).toBe(dir);
        expect(line.apart).toBeLessThan(3); // starts where the name above it starts
        expect(line.broken).toBe(0);
      }
      expect(await sheet(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    };
    await page.locator('[data-map="snapshot"]').click();
    await page.getByRole('button', { name: lang === 'he' ? 'כל התצוגה' : 'Whole view' }).click();
    await check();
    if (process.env.SHOT)
      await page.screenshot({ path: `${process.env.SHOT}/${lang}-${page.viewportSize().width}.png` });
  });
