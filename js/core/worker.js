/**
 * The site's Cloudflare Worker (source in worker/): opens short map links and relays GovMap tiles.
 */
import { parseMapLink } from './links.js';

export const WORKER_URL = 'https://tactical-map.tactical-map.workers.dev';

/**
 * Follows a short link (maps.app.goo.gl and the like) to the full map link behind it.
 * @param {string} link
 * @param {typeof fetch} [fetcher]
 * @returns {Promise<string|null>} the full link, or null when it can't be read or holds no location
 */
export async function resolveShortLink(link, fetcher = fetch) {
  try {
    const res = await fetcher(`${WORKER_URL}/resolve?url=${encodeURIComponent(link)}`);
    if (!res.ok) return null;
    const { url } = await res.json();
    if (typeof url !== 'string') return null;
    const parsed = parseMapLink(url);
    return parsed && !parsed.unresolved && parsed.points.length ? url : null;
  } catch {
    return null;
  }
}
