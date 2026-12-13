import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

test.beforeEach(async ({ page }) => {
  // Map tiles come from third-party servers; keep tests offline and deterministic.
  await page.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());

  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => msg.type() === 'error' && !/net::ERR_FAILED/.test(msg.text()) && errors.push(msg.text()));
  page.errors = errors;

  await page.goto('/');
});

test.afterEach(async ({ page }) => {
  expect(page.errors, 'no JavaScript errors on the page').toEqual([]);
});

async function convertDemo(page) {
  await page.getByRole('button', { name: /הדגמה/ }).click();
  await page.getByRole('button', { name: /המר/ }).click();
}

test('shows the version from package.json', async ({ page }) => {
  await expect(page.locator('#appVersion')).toHaveText(`v${pkg.version}`);
});

test('converts the demo message', async ({ page }) => {
  await convertDemo(page);

  await expect(page.locator('#status')).toHaveText('זוהו 3 נקודות.');
  await expect(page.locator('#outputText a')).toHaveCount(3);
  await expect(page.locator('#outputText a').first()).toHaveAttribute(
    'href',
    'https://www.google.com/maps?q=32.0409755,35.3724699',
  );
  await expect(page.locator('#polygonSummary')).toHaveText('מפת בראשית: 214, 222');
  await expect(page.locator('#inputText')).toBeHidden();
});

test('pasted HTML is shown as text, never executed', async ({ page }) => {
  let dialogOpened = false;
  page.on('dialog', (dialog) => {
    dialogOpened = true;
    return dialog.dismiss();
  });

  await page.locator('#inputText').fill('<img src=x onerror="alert(1)"> 724021/547439');
  await page.getByRole('button', { name: /המר/ }).click();

  await expect(page.locator('#outputText')).toContainText('<img src=x onerror="alert(1)">');
  await expect(page.locator('#outputText img')).toHaveCount(0);
  expect(dialogOpened).toBe(false);
});

test('shows points and Bereshit polygons on the map', async ({ page }) => {
  await convertDemo(page);
  await page.getByRole('button', { name: /הצג מפה/ }).click();

  await expect(page.locator('#map')).toBeVisible();
  await expect(page.locator('.leaflet-marker-icon')).toHaveCount(3);
  await expect(page.locator('path.leaflet-interactive')).toHaveCount(2);

  await page.locator('.leaflet-marker-icon').first().click();
  await expect(page.locator('.leaflet-popup-content')).toContainText('724021/547439');

  await page.getByRole('button', { name: /סגור מפה/ }).click();
  await expect(page.locator('#map')).toBeHidden();
  await expect(page.getByRole('button', { name: /הצג מפה/ })).toBeVisible();
});

test('full-screen map toggles', async ({ page }) => {
  await convertDemo(page);
  await page.getByRole('button', { name: /הצג מפה/ }).click();
  await page.getByRole('button', { name: /מסך מלא/ }).click();
  await expect(page.locator('#map-container')).toHaveClass(/map-fullscreen/);
  await page.getByRole('button', { name: /סגור מסך מלא/ }).click();
  await expect(page.locator('#map-container')).not.toHaveClass(/map-fullscreen/);
});

test('downloads a KML file', async ({ page }) => {
  await convertDemo(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /KML/ }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/^Map_\d{8}_\d{4}_\w+\.kml$/);
  const kml = await readFile(await download.path(), 'utf8');
  expect(kml.match(/<Placemark>/g)).toHaveLength(3);
  expect(kml).toContain('<name>1 - עין רשאש</name>');
});

test('downloads a prescription (.pr) file', async ({ page }) => {
  await convertDemo(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /קובץ מרשם/ }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/\.pr$/);
  const pr = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(pr.sketches).toHaveLength(3);
  expect(pr.sketches[2].options.text).toBe('3 - עין בובין');
});

test('back to edit keeps the original text', async ({ page }) => {
  await convertDemo(page);
  await page.getByRole('button', { name: /חזור לעריכה/ }).click();

  await expect(page.locator('#inputText')).toBeVisible();
  await expect(page.locator('#inputText')).toHaveValue(/עין רשאש/);
  await expect(page.locator('#outputControls')).toBeHidden();
});

test('message without coordinates shows an error and no map button', async ({ page }) => {
  await page.locator('#inputText').fill('הודעה בלי נקודות');
  await page.getByRole('button', { name: /המר/ }).click();

  await expect(page.locator('#status')).toHaveText('לא נמצאו נ.צ תקינים.');
  await expect(page.getByRole('button', { name: /הצג מפה/ })).toBeHidden();
});

test('empty input asks for text', async ({ page }) => {
  await page.getByRole('button', { name: /המר/ }).click();
  await expect(page.locator('#status')).toHaveText('אנא הזן טקסט');
  await expect(page.locator('#inputText')).toBeVisible();
});

test('Ctrl+Enter converts', async ({ page }) => {
  await page.locator('#inputText').fill('724021/547439');
  await page.locator('#inputText').press('Control+Enter');
  await expect(page.locator('#status')).toHaveText('זוהו 1 נקודות.');
});

test('export info dialog opens and closes', async ({ page }) => {
  await convertDemo(page);
  await page.getByRole('button', { name: /מידע על קבצי ייצוא/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.getByRole('button', { name: /מידע על קבצי ייצוא/ }).click();
  await page.getByRole('button', { name: 'סגור', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});
