/**
 * Offline maps: downloading an area's tiles, and saving an area to a file and loading it back.
 * One job runs at a time; a chip on the map shows its progress and stops it.
 */
import { BASE_SOURCES, getBase, getOverlay } from '../core/layers.js';
import {
  FILE_FORMAT,
  MIN_PACK_ZOOM,
  buildZip,
  countTiles,
  offlineFileName,
  packRanges,
  rangeTiles,
  readZipEntries,
  readZipEntry,
  tileExtension,
  tilePath,
} from '../core/offline.js';
import { t } from '../i18n/i18n.js';
import { h, icon } from './dom.js';
import { download } from './feedback.js';
import { fetchTileBlob } from './tiles.js';
import { claimTiles, packTiles, persist, putPackTiles, savePack } from './tile-store.js';

const BATCH = 48;
const CONCURRENCY = 6;

const knownSource = (id) => BASE_SOURCES.some((s) => s.id === id) || !!getOverlay(id);

/**
 * @param {object} o
 * @param {HTMLElement} o.chip
 * @param {(message: string) => void} o.notify
 * @param {() => void} o.onChange  a job started, moved on or ended (refresh what shows the areas)
 */
export function createOffline(o) {
  /** @type {{ controller: AbortController, label: string, lock?: any } | null} */
  let job = null;

  /** Moves the chip's percentage and bar on (built once per job, so its stop button stays put). */
  function showChip(_label, fraction) {
    const percent = o.chip.querySelector('.dl-percent');
    if (percent) percent.textContent = `${Math.floor(fraction * 100)}%`;
    o.chip.style.setProperty('--progress', String(Math.min(1, fraction)));
  }

  async function begin(label) {
    if (job) throw new Error('busy');
    job = { controller: new AbortController(), label };
    o.chip.replaceChildren(
      icon('cloud-download', 'icon-sm'),
      h('span', { text: label }),
      h('span.dl-percent', { text: '0%' }),
      h(
        'button.btn.btn-quiet.btn-icon',
        { type: 'button', title: 'עצור', 'aria-label': 'עצור', onclick: () => job?.controller.abort() },
        icon('x', 'icon-sm'),
      ),
    );
    showChip(label, 0);
    o.chip.hidden = false;
    try {
      job.lock = await /** @type {any} */ (navigator).wakeLock?.request('screen');
    } catch {
      // The screen may turn off; the download goes on while the page is open.
    }
    o.onChange();
    return job.controller.signal;
  }

  function end() {
    job?.lock?.release?.().catch(() => {});
    job = null;
    o.chip.hidden = true;
    o.chip.replaceChildren();
    o.onChange();
  }

  /**
   * Downloads an area, or the rest of one (`pack` given), or all of one again (`refresh`).
   * Tiles already kept, from another area or from browsing, are taken as they are.
   * @param {{ name?: string, bounds?: object, base?: object, overlays?: object[], maxZoom?: number,
   *   pack?: import('./tile-store.js').Pack, refresh?: boolean }} spec
   */
  async function downloadArea(spec) {
    const pack = spec.pack
      ? { ...spec.pack }
      : {
          id: `a${Date.now().toString(36)}`,
          name: spec.name,
          bounds: spec.bounds,
          base: spec.base.id,
          overlays: spec.overlays.map((s) => s.id),
          sources: [],
          minZoom: MIN_PACK_ZOOM,
          maxZoom: spec.maxZoom,
          tiles: 0,
          bytes: 0,
          expected: 0,
          failed: 0,
          created: Date.now(),
          updated: Date.now(),
          state: 'downloading',
        };
    const base = getBase(pack.base);
    const overlays = (pack.overlays || []).map(getOverlay).filter(Boolean);
    const ranges = packRanges(pack.bounds, base, overlays, pack.maxZoom);
    pack.sources = [...new Set(ranges.map((r) => r.source.id))];
    pack.expected = countTiles(ranges);
    pack.state = 'downloading';
    const signal = await begin(t('מוריד "{name}"', { name: pack.name }));
    void persist();

    let done = 0;
    let tiles = 0;
    let bytes = 0;
    let failed = 0;
    let lastSave = Date.now();
    let outOfSpace = false;
    try {
      await savePack(pack);
      const all = rangeTiles(ranges);
      for (;;) {
        const batch = [];
        for (let n = 0; n < BATCH; n++) {
          const next = all.next();
          if (next.done) break;
          batch.push(next.value);
        }
        if (!batch.length) break;
        if (signal.aborted) break;
        const kept = spec.refresh
          ? new Map()
          : await claimTiles(
              pack.id,
              batch.map((b) => b.key),
            );
        for (const size of kept.values()) bytes += size;
        tiles += kept.size;
        let shown = 0;
        const progress = (n) => {
          shown += n;
          showChip(job.label, (done + shown) / pack.expected);
        };
        progress(kept.size);
        const missing = batch.filter((b) => !kept.has(b.key));
        const items = [];
        let i = 0;
        const worker = async () => {
          while (i < missing.length && !signal.aborted) {
            const tile = missing[i++];
            const blob = await fetchTileBlob(tile.source, tile.x, tile.y, tile.z, signal).catch(() => null);
            if (blob) items.push([tile.key, blob]);
            else if (!signal.aborted) failed++;
            progress(1);
          }
        };
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
        if (items.length) {
          await putPackTiles(pack.id, items);
          tiles += items.length;
          for (const [, blob] of items) bytes += blob.size;
        }
        done += batch.length;
        if (Date.now() - lastSave > 3000) {
          lastSave = Date.now();
          await savePack({ ...pack, tiles, bytes, failed, updated: Date.now() });
          o.onChange();
        }
      }
    } catch (err) {
      outOfSpace = err?.name === 'QuotaExceededError' || /quota/i.test(String(err?.message));
      if (!outOfSpace) console.warn('offline download', err);
    }
    const complete = !signal.aborted && !outOfSpace && done === pack.expected && !failed;
    Object.assign(pack, {
      tiles,
      bytes,
      failed: pack.expected - tiles,
      updated: Date.now(),
      state: complete ? 'done' : 'partial',
    });
    await savePack(pack).catch(() => {});
    end();
    const size = `${(bytes / 1e6).toFixed(1)} MB`;
    if (outOfSpace) o.notify('אין מספיק מקום במכשיר. ההורדה נעצרה; פנה מקום או בחר פירוט נמוך יותר.');
    else if (signal.aborted) o.notify('ההורדה נעצרה. אפשר להשלים אותה במסך מפות אופליין.');
    else if (!complete)
      o.notify(t('"{name}" נשמר בחלקו: {n} אריחים לא ירדו. אפשר להשלים אחר כך.', { name: pack.name, n: pack.failed }));
    else o.notify(t('"{name}" זמין בלי חיבור ({size})', { name: pack.name, size }));
    return pack;
  }

  /** Saves an area to a ZIP file (see core/offline.js for the layout). */
  async function exportArea(pack) {
    const signal = await begin(t('מכין קובץ "{name}"', { name: pack.name }));
    try {
      const tiles = await packTiles(pack.id);
      const entries = [
        {
          name: 'metadata.json',
          data: new TextEncoder().encode(
            JSON.stringify(
              {
                format: FILE_FORMAT,
                version: 1,
                name: pack.name,
                bounds: pack.bounds,
                base: pack.base,
                overlays: pack.overlays || [],
                sources: pack.sources,
                minZoom: pack.minZoom,
                maxZoom: pack.maxZoom,
                tiles: tiles.length,
                created: new Date(pack.created).toISOString(),
              },
              null,
              2,
            ),
          ),
        },
        ...tiles.map(([key, blob]) => ({ name: `tiles/${key}.${tileExtension(blob.type)}`, data: blob })),
      ];
      const zip = await buildZip(entries, new Date(), (n, total) => {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (n % 200 === 0) showChip(job.label, n / total);
      });
      const file = offlineFileName(pack);
      download(file, zip, 'application/zip');
      o.notify(t('נשמר הקובץ {file}', { file }));
    } catch (err) {
      if (err?.name !== 'AbortError') o.notify('שמירת הקובץ נכשלה.');
    } finally {
      end();
    }
  }

  /** Loads an area saved to a file by exportArea. */
  async function importArea(file) {
    const signal = await begin(t('טוען "{name}"', { name: file.name }));
    try {
      const entries = await readZipEntries(file);
      const metaEntry = entries.find((e) => e.name === 'metadata.json');
      const meta = metaEntry ? JSON.parse(await (await readZipEntry(file, metaEntry)).text()) : null;
      if (meta?.format !== FILE_FORMAT) throw new Error('format');
      const tiles = entries
        .map((e) => ({ entry: e, path: tilePath(e.name) }))
        .filter((e) => e.path && knownSource(e.path.id));
      if (!tiles.length) throw new Error('empty');
      const pack = {
        id: `a${Date.now().toString(36)}`,
        name: String(meta.name || file.name.replace(/\.zip$/i, '')),
        bounds: meta.bounds,
        base: knownSource(meta.base) ? meta.base : tiles[0].path.id,
        overlays: (meta.overlays || []).filter((id) => getOverlay(id)),
        sources: [...new Set(tiles.map((e) => e.path.id))],
        minZoom: meta.minZoom ?? MIN_PACK_ZOOM,
        maxZoom: meta.maxZoom,
        tiles: 0,
        bytes: 0,
        expected: tiles.length,
        failed: 0,
        created: Date.now(),
        updated: Date.now(),
        state: 'downloading',
      };
      void persist();
      await savePack(pack);
      for (let i = 0; i < tiles.length && !signal.aborted; i += 100) {
        const items = [];
        for (const { entry, path } of tiles.slice(i, i + 100))
          items.push([path.key, await readZipEntry(file, entry, path.type)]);
        await putPackTiles(pack.id, items);
        pack.tiles += items.length;
        for (const [, blob] of items) pack.bytes += blob.size;
        showChip(job.label, pack.tiles / tiles.length);
      }
      pack.state = pack.tiles === tiles.length ? 'done' : 'partial';
      pack.failed = tiles.length - pack.tiles;
      await savePack(pack);
      o.notify(
        pack.state === 'done'
          ? t('"{name}" נטען וזמין בלי חיבור', { name: pack.name })
          : 'הטעינה נעצרה. האזור נשמר בחלקו.',
      );
      return pack;
    } catch (err) {
      const reason = String(err?.message);
      o.notify(
        reason === 'format' || reason === 'not a zip' || reason === 'empty'
          ? 'הקובץ אינו מפה אופליין שנשמרה באתר.'
          : 'טעינת הקובץ נכשלה.',
      );
      return null;
    } finally {
      end();
    }
  }

  return {
    downloadArea,
    exportArea,
    importArea,
    get busy() {
      return !!job;
    },
  };
}
