// Consistency checks between project files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { VERSION } from '../../js/version.js';
import { EXAMPLES } from '../../js/ui/sheets.js';
import { parseText } from '../../js/core/parse.js';

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('version is the same in package.json, js/version.js and the service worker cache name', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(VERSION, pkg.version);
  assert.ok((await read('sw.js')).includes(`'tactical-map-v${pkg.version}'`), 'bump CACHE in sw.js');
});

test('the service worker caches every app file, and only files that exist', async () => {
  const sw = await read('sw.js');
  const shell = [...sw.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]).filter((p) => p !== './');
  for (const path of shell) await access(new URL(path, root));

  const jsFiles = [];
  for (const dir of ['js', 'js/core', 'js/geo', 'js/i18n', 'js/ui']) {
    for (const f of await readdir(new URL(dir, root))) if (f.endsWith('.js')) jsFiles.push(`${dir}/${f}`);
  }
  for (const f of jsFiles) assert.ok(shell.includes(f), `${f} missing from APP_SHELL in sw.js`);
});

test('every example in the help screen is detected', () => {
  for (const [label, sample] of EXAMPLES) {
    if (label === 'עוד') continue;
    const { detections } = parseText(sample);
    assert.equal(detections.length, 1, `${label}: ${sample}`);
    const p = detections[0].interpretations[0];
    assert.ok(Math.abs(p.lat - 31.7683) < 0.001 && Math.abs(p.lon - 35.2137) < 0.001, `${label} -> ${p.lat}, ${p.lon}`);
  }
});
