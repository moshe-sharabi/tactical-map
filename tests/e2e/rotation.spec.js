// The turned map: every map feature must work where the finger is, whichever way is up.
import { test, expect } from '@playwright/test';

const TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost)/, (route) =>
    /elevation/.test(route.request().url())
      ? route.abort()
      : route.fulfill({
          status: 200,
          contentType: 'image/png',
          headers: { 'access-control-allow-origin': '*' },
          body: TILE,
        }),
  );
  page.errors = [];
  page.on('pageerror', (err) => page.errors.push(err.message));
  await page.goto('/');
});
test.afterEach(async ({ page }) => {
  expect(page.errors, 'no JavaScript errors on the page').toEqual([]);
});

const isMobile = (page) => page.viewportSize().width < 960;
const compass = (page) => page.locator('[data-map="compass"]');
const pins = (page) => page.locator('#map .pin');
const readout = (page) => page.locator('#mapReadout');

const bearingOf = (page) =>
  page.locator('.map-canvas').evaluate((el) => parseFloat(el.style.getPropertyValue('--map-bearing')) || 0);

/** Waits until the map is still: no pan, zoom or resize under way. */
async function still(page) {
  await page.locator('.map-canvas').evaluate(async (el) => {
    const state = () =>
      el.style.cssText + [...el.querySelectorAll('.leaflet-map-pane, .leaflet-proxy')].map((p) => p.style.transform);
    let last = state();
    for (let same = 0; same < 6;) {
      await new Promise((r) => setTimeout(r, 50));
      const now = state();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  });
}

/** Turns the map with the arrow keys on the compass, 15 degrees each. */
async function turn(page, bearing) {
  await compass(page).focus();
  for (let i = 0; i < bearing / 15; i++) await page.keyboard.press('ArrowRight');
  expect(await bearingOf(page)).toBe(bearing);
  await still(page);
}

async function start(page, text, bearing = 0) {
  await page.locator('#composeBtn').click();
  await page.locator('#input').fill(text);
  await page.locator('#showOnMapBtn').click();
  if (isMobile(page) && (await page.locator('#drawer').getAttribute('data-snap')) !== 'peek')
    await page.locator('#drawerGrip').click();
  await expect(pins(page).first()).toBeVisible();
  await still(page);
  if (bearing) await turn(page, bearing);
}

const middleOf = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

function expectNear(a, b, px = 2) {
  expect(Math.hypot(a.x - b.x, a.y - b.y), `${JSON.stringify(a)} near ${JSON.stringify(b)}`).toBeLessThanOrEqual(px);
}

/** The part of the map that nothing covers, in page pixels. */
async function freeBox(page) {
  return page.evaluate(() => {
    const st = getComputedStyle(document.getElementById('app'));
    const v = (k) => parseFloat(st.getPropertyValue(`--inset-${k}`)) || 0;
    const m = document.getElementById('map').getBoundingClientRect();
    return {
      x: m.x + v('left'),
      y: m.y + v('top'),
      width: m.width - v('left') - v('right'),
      height: m.height - v('top') - v('bottom'),
    };
  });
}
const at = (box, fx, fy) => ({ x: box.x + fx * box.width, y: box.y + fy * box.height });

const NORTH_SOUTH = 'דרום 31.7683, 35.2137\nצפון 31.7783, 35.2137';

test('turning: east at the top puts north on the left, numbers stay upright, a tap returns to north', async ({
  page,
}) => {
  await start(page, NORTH_SOUTH);
  await turn(page, 90);
  const [south, north] = [await middleOf(pins(page).nth(0)), await middleOf(pins(page).nth(1))];
  expect(north.x).toBeLessThan(south.x - 50);
  expect(Math.abs(north.y - south.y)).toBeLessThan(3);
  // Upright: the canvas turns one way and the number the other way.
  expect(
    await pins(page)
      .first()
      .evaluate((el) => getComputedStyle(el).rotate),
  ).toBe('90deg');
  await expect(compass(page)).toContainText('90°');
  // The credits don't turn, and nothing sticks out of the page.
  const credits = await page.locator('.leaflet-control-attribution').boundingBox();
  expect(credits.width).toBeGreaterThan(credits.height);

  await compass(page).click();
  await expect.poll(() => bearingOf(page)).toBe(0);
  await still(page);
  // North-up and at rest, the canvas is the map area again.
  const [map, canvas] = [page.locator('#map'), page.locator('.map-canvas')];
  await expect.poll(async () => (await canvas.boundingBox()).width).toBe((await map.boundingBox()).width);
  expect((await middleOf(pins(page).nth(1))).y).toBeLessThan((await middleOf(pins(page).nth(0))).y);
});

test('turning there and back leaves the map where it was', async ({ page }) => {
  await start(page, NORTH_SOUTH);
  const before = await middleOf(pins(page).nth(0));
  await compass(page).focus();
  for (let i = 0; i < 24; i++) await page.keyboard.press('ArrowLeft');
  await still(page);
  expectNear(await middleOf(pins(page).nth(0)), before);
});

test('a press on the compass while north-up explains how to turn', async ({ page }) => {
  await compass(page).click();
  await expect(page.locator('#toast')).toContainText('שתי אצבעות');
});

test('dragging around the compass turns the map', async ({ page }) => {
  const c = await middleOf(compass(page));
  await page.mouse.move(c.x, c.y - 15);
  await page.mouse.down();
  // A quarter turn clockwise: the ground turns clockwise, west comes to the top.
  for (let a = -90; a <= 0; a += 10)
    await page.mouse.move(c.x + 80 * Math.cos((a * Math.PI) / 180), c.y + 80 * Math.sin((a * Math.PI) / 180));
  await page.mouse.up();
  const bearing = await bearingOf(page);
  expect(bearing).toBeGreaterThan(260);
  expect(bearing).toBeLessThan(290);
});

for (const bearing of [45, 135]) {
  test(`at ${bearing}°: dragging the map and a point follow the pointer`, async ({ page }) => {
    await start(page, 'כינוס 31.7683, 35.2137', bearing);
    const box = await freeBox(page);
    const from = at(box, 0.3, 0.3);
    const before = await middleOf(pins(page));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 30, { steps: 5 });
    await page.waitForTimeout(250); // no throw
    await page.mouse.up();
    await still(page);
    expectNear(await middleOf(pins(page)), { x: before.x + 40, y: before.y + 30 });

    const pin = await middleOf(pins(page));
    const to = { x: pin.x - 60, y: pin.y + 45 };
    await page.mouse.move(pin.x, pin.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('#toast')).toContainText('המיקום עודכן');
    expectNear(await middleOf(pins(page)), to);
  });

  test(`at ${bearing}°: a long press, the crosshair and drawing land under the pointer`, async ({ page }) => {
    await start(page, 'כינוס 31.7683, 35.2137', bearing);
    const box = await freeBox(page);
    const press = at(box, 0.25, 0.3);
    await page.mouse.click(press.x, press.y, { button: 'right' });
    await expect(pins(page)).toHaveCount(2);
    // Adding a point frames them all: one level deeper around the first, which was in the middle, so
    // the new one is back where it was pressed.
    await still(page);
    expectNear(await middleOf(pins(page).nth(1)), press);

    await page.locator('[data-map="pin"]').click();
    const cross = await middleOf(page.locator('#pinCross'));
    await readout(page).getByRole('button', { name: 'נעץ כאן' }).click();
    await expect(pins(page)).toHaveCount(3);
    expectNear(await middleOf(pins(page).nth(2)), cross);
    await readout(page).getByRole('button', { name: 'סיום' }).click();

    await page.locator('[data-map="draw"]').click();
    await readout(page).getByRole('button', { name: 'נקודות', exact: true }).click();
    const taps = [at(box, 0.2, 0.15), at(box, 0.7, 0.2)];
    for (const p of taps) {
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(350);
    }
    const dots = page.locator('#map path[stroke-width="2"][fill-opacity="1"]');
    await expect(dots).toHaveCount(2);
    for (const [i, p] of taps.entries()) expectNear(await middleOf(dots.nth(i)), p);
    await readout(page).getByRole('button', { name: 'סיום' }).click();
    await expect(page.locator('#toast')).toContainText('נשמר');
  });
}

test('measuring on a turned map: the points are under the taps, the bearing is the true one', async ({ page }) => {
  await start(page, NORTH_SOUTH, 90);
  await page.locator('[data-map="fit"]').click();
  await page.waitForTimeout(400);
  await still(page);
  const [south, north] = [await middleOf(pins(page).nth(0)), await middleOf(pins(page).nth(1))];
  await page.locator('[data-map="measure"]').click();
  // Beside the pins, by the same offset: due north, 1.1 km.
  for (const p of [south, north]) {
    await page.mouse.click(p.x, p.y + 40);
    await page.waitForTimeout(350);
  }
  await expect(readout(page)).toContainText(/1\.1\d? ק״מ/);
  await expect(readout(page)).toContainText(/כיוון (0|1|359|360)°/);
});

test('the wheel zooms around the pointer on a turned map', async ({ page }) => {
  await start(page, 'כינוס 31.7683, 35.2137', 60);
  const before = await middleOf(pins(page));
  await page.mouse.move(before.x, before.y);
  // Move the map off centre first, so that the pointer isn't at the middle.
  await page.keyboard.press('Escape');
  await page.mouse.move(before.x - 60, before.y - 60);
  await page.mouse.down();
  await page.mouse.move(before.x - 10, before.y - 110, { steps: 5 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  await still(page);
  const pin = await middleOf(pins(page));
  await page.mouse.move(pin.x, pin.y);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(400);
  await still(page);
  expectNear(await middleOf(pins(page)), pin, 3);
});

test('"show all points" frames them in the free part of a turned map', async ({ page }) => {
  await start(page, 'א 31.7683, 35.2137\nב 31.8123, 35.2234\nג 31.9345, 35.3456', 45);
  await page.locator('[data-map="fit"]').click();
  await page.waitForTimeout(400);
  await still(page);
  const box = await freeBox(page);
  for (let i = 0; i < 3; i++) {
    const p = await middleOf(pins(page).nth(i));
    expect(p.x).toBeGreaterThan(box.x + 30);
    expect(p.x).toBeLessThan(box.x + box.width - 30);
    expect(p.y).toBeGreaterThan(box.y + 30);
    expect(p.y).toBeLessThan(box.y + box.height - 30);
  }
});

test('the coordinate grid keeps its values on screen, whichever way the map is turned', async ({ page }) => {
  await start(page, 'כינוס 724021/547439');
  await page.locator('[data-map="layers"]').click();
  await page.locator('#layersPanel .grid-choice label', { hasText: 'UTM' }).click();
  await page.keyboard.press('Escape');
  const box = await page.locator('#map').boundingBox();
  for (const bearing of [45, 90]) {
    await compass(page).focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    expect(await bearingOf(page)).toBe(bearing);
    await still(page);
    await page.waitForTimeout(200);
    const labels = page.locator('#map .grid-label');
    const shown = [];
    for (let i = 0; i < (await labels.count()); i++) {
      const p = await middleOf(labels.nth(i));
      if (p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height)
        shown.push(await labels.nth(i).textContent());
    }
    expect(shown.length).toBeGreaterThanOrEqual(4);
  }
});

test('marking an area on a turned map covers everything marked, down to a map image', async ({ page }) => {
  await start(page, 'כינוס 31.7683, 35.2137', 45);
  await page.locator('[data-map="snapshot"]').click();
  const box = await freeBox(page);
  const [a, b] = [at(box, 0.2, 0.3), at(box, 0.7, 0.6)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  const sheet = page.locator('#sheet');
  await expect(sheet.getByRole('heading', { name: 'צילום מפה' })).toBeVisible();
  const outline = await page.locator('#map path[stroke-dasharray="6 5"]').boundingBox();
  expect(outline.x).toBeLessThanOrEqual(a.x + 2);
  expect(outline.y).toBeLessThanOrEqual(a.y + 2);
  expect(outline.x + outline.width).toBeGreaterThanOrEqual(b.x - 2);
  expect(outline.y + outline.height).toBeGreaterThanOrEqual(b.y - 2);
  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'הורד תמונה' }).click();
  await download;
});

test('tiles cover the whole screen of a turned map', async ({ page }) => {
  await start(page, 'כינוס 31.7683, 35.2137', 30);
  await page.waitForTimeout(500);
  const bare = await page.evaluate(() => {
    const m = document.getElementById('map').getBoundingClientRect();
    const missing = [];
    for (let i = 0; i <= 10; i++)
      for (let j = 0; j <= 10; j++) {
        const x = m.x + 1 + ((m.width - 2) * i) / 10;
        const y = m.y + 1 + ((m.height - 2) * j) / 10;
        // Tiles take no pointer events, so ask each one whether the point is inside it.
        const hit = [...document.querySelectorAll('.leaflet-tile-loaded')].some((t) => {
          const r = t.getBoundingClientRect();
          const a = Math.PI / 6;
          const [dx, dy] = [x - (r.x + r.width / 2), y - (r.y + r.height / 2)];
          const u = dx * Math.cos(a) - dy * Math.sin(a);
          const v = dx * Math.sin(a) + dy * Math.cos(a);
          return Math.abs(u) <= 129 && Math.abs(v) <= 129;
        });
        if (!hit) missing.push([Math.round(x), Math.round(y)]);
      }
    return missing;
  });
  expect(bare).toEqual([]);
});

test('desktop: Alt and a drag turn the map, and add nothing while measuring', async ({ page }) => {
  test.skip(isMobile(page), 'mouse only');
  await start(page, 'כינוס 31.7683, 35.2137');
  await page.locator('[data-map="measure"]').click();
  const box = await freeBox(page);
  const [a, b] = [at(box, 0.5, 0.2), at(box, 0.8, 0.5)];
  await page.keyboard.down('Alt');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  expect(await bearingOf(page)).toBeGreaterThan(200);
  await expect(readout(page)).toContainText('הקש על המפה כדי למדוד');
});

test('desktop: Shift and a drag zoom to what was marked on a turned map', async ({ page }) => {
  test.skip(isMobile(page), 'mouse only');
  await start(page, 'כינוס 31.7683, 35.2137', 45);
  const pin = await middleOf(pins(page));
  await page.keyboard.down('Shift');
  await page.mouse.move(pin.x - 60, pin.y - 60);
  await page.mouse.down();
  await page.mouse.move(pin.x + 60, pin.y + 60, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.waitForTimeout(500);
  await still(page);
  const map = await middleOf(page.locator('#map'));
  // Leaflet marks in whole pixels, and the zoom enlarges the rounding.
  expectNear(await middleOf(pins(page)), map, 10);
});

/** Two fingers around a centre, from one angle to another, with real touch events. */
async function twist(page, centre, radius, fromDeg, toDeg, spread = 1) {
  const cdp = await page.context().newCDPSession(page);
  const fingers = (deg, r) =>
    [0, 180].map((side, id) => {
      const a = ((deg + side) * Math.PI) / 180;
      return { x: centre.x + r * Math.cos(a), y: centre.y + r * Math.sin(a), id };
    });
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const [first, second] = fingers(fromDeg, radius);
  await send('touchStart', [first]);
  await send('touchStart', [first, second]);
  const steps = 15;
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await send('touchMove', fingers(fromDeg + (toDeg - fromDeg) * k, radius * (1 + (spread - 1) * k)));
    await page.waitForTimeout(16);
  }
  await send('touchEnd', []);
  await page.waitForTimeout(400);
  await still(page);
}

test('phone: twisting two fingers turns the map around them; a small twist does not', async ({ page }) => {
  test.skip(!isMobile(page), 'touch only');
  await start(page, 'כינוס 31.7683, 35.2137');
  const pin = await middleOf(pins(page));
  await twist(page, pin, 70, 0, 7);
  expect(await bearingOf(page)).toBe(0);
  expectNear(await middleOf(pins(page)), pin, 3);

  await twist(page, pin, 70, 0, -70);
  const bearing = await bearingOf(page);
  expect(bearing).toBeGreaterThan(50);
  expect(bearing).toBeLessThan(65);
  // The ground between the fingers stayed there.
  expectNear(await middleOf(pins(page)), pin, 4);

  // Off the middle of the map, zooming in at the same time.
  const aside = { x: pin.x - 40, y: pin.y + 90 };
  await page.mouse.click(aside.x, aside.y, { button: 'right' });
  await expect(pins(page)).toHaveCount(2);
  await still(page); // adding a point frames them all
  const second = await middleOf(pins(page).nth(1));
  await twist(page, second, 50, 0, 40, 2);
  expect(await bearingOf(page)).toBeLessThan(40);
  expectNear(await middleOf(pins(page).nth(1)), second, 5);
});

test('phone: freehand drawing on a turned map follows the finger', async ({ page }) => {
  test.skip(!isMobile(page), 'touch only');
  await start(page, 'כינוס 31.7683, 35.2137', 75);
  await page.locator('[data-map="draw"]').click();
  await readout(page).getByRole('button', { name: 'חופשי' }).click();
  const box = await freeBox(page);
  const cdp = await page.context().newCDPSession(page);
  const path = Array.from({ length: 20 }, (_, i) => at(box, 0.15 + i * 0.03, 0.15 + i * 0.01));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [path[0]] });
  for (const p of path.slice(1)) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const dots = page.locator('#map path[stroke-width="2"][fill-opacity="1"]');
  await expect(dots.first()).toBeVisible();
  expectNear(await middleOf(dots.first()), path[0], 3);
  expectNear(await middleOf(dots.last()), path.at(-1), 4);
});

test('navigation: the map turns with the heading, until the user turns it', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 31.3, longitude: 35.3, accuracy: 5 });
  await start(page, 'יעד 31.309000, 35.300000');
  if ((await page.locator('#drawer').getAttribute('data-snap')) === 'peek') await page.locator('#drawerGrip').click();
  const point = page.locator('#pointsView li.point').first();
  await point.locator('.point-row').click();
  await point.getByRole('button', { name: 'נווט' }).click();
  // A compass facing east.
  await page.evaluate(() => {
    setInterval(() => {
      const e = new Event('deviceorientationabsolute');
      Object.assign(e, { alpha: 270, beta: 0, gamma: 0 });
      dispatchEvent(e);
    }, 100);
  });
  const panel = page.locator('#navPanel');
  await expect(panel.locator('.nav-heading')).toHaveText('מצפן');
  expect(await bearingOf(page)).toBe(0);

  const button = panel.getByRole('button', { name: 'כיוון ההתקדמות למעלה' });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => bearingOf(page)).toBeGreaterThan(90);
  expect(await bearingOf(page)).toBeLessThan(100);
  await context.setGeolocation({ latitude: 31.3005, longitude: 35.3, accuracy: 5 });
  await page.waitForTimeout(400);
  // The position is in the middle of the free part of the map.
  const box = await freeBox(page);
  expectNear(await middleOf(page.locator('.nav-me')), at(box, 0.5, 0.5), 3);

  await compass(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  const turned = await bearingOf(page);
  await page.waitForTimeout(400);
  expect(await bearingOf(page)).toBe(turned);

  // The choice is kept for the next navigation; turning it off goes back to north.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tm.settings')).navHeadingUp)).toBe(true);
  await button.click();
  await expect.poll(() => bearingOf(page)).toBeGreaterThan(90);
  await button.click();
  await expect.poll(() => bearingOf(page)).toBe(0);
});
