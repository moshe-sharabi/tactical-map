// Renders the PNG app icons from assets/icon.svg. Usage: node scripts/build-icons.js
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const svg = await readFile(new URL('../assets/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();

async function render(size, file, { maskable = false } = {}) {
  await page.setViewportSize({ width: size, height: size });
  // Maskable icons need a full-bleed background and the mark inside the 80% safe zone.
  const inner = maskable
    ? svg
        .replace('rx="12"', 'rx="0"')
        .replace('<g ', '<g transform="translate(6.4 6.4) scale(0.8)" ')
        .replace('<circle cx="32" cy="32" r="6"', '<circle cx="32" cy="32" r="4.8"')
    : svg;
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${inner}`,
  );
  await page.screenshot({ path: new URL(`../assets/${file}`, import.meta.url).pathname, omitBackground: true });
}

await render(180, 'icon-180.png');
await render(192, 'icon-192.png');
await render(512, 'icon-512.png');
await render(512, 'icon-maskable-512.png', { maskable: true });
await browser.close();
