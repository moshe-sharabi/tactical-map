/**
 * Deploys worker/ to Cloudflare Workers through the Cloudflare API (no wrangler needed).
 *
 *   CLOUDFLARE_API_TOKEN=... npm run deploy:worker
 *
 * The token needs the "Edit Cloudflare Workers" permissions. CLOUDFLARE_ACCOUNT_ID is optional when
 * the token sees a single account. The Worker is served at https://<name>.<subdomain>.workers.dev.
 */
import { readFile } from 'node:fs/promises';

const NAME = 'tactical-map';
const MODULES = ['index.js', 'lib.js'];
const COMPATIBILITY_DATE = '2026-12-01';
const API = 'https://api.cloudflare.com/client/v4';
const token = process.env.CLOUDFLARE_API_TOKEN;

if (!token) {
  console.error('Set CLOUDFLARE_API_TOKEN');
  process.exit(1);
}

async function api(path, init = {}) {
  const res = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } });
  const body = await res.json();
  if (!body.success) throw new Error(`${path}: ${JSON.stringify(body.errors)}`);
  return body.result;
}

async function accountId() {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return process.env.CLOUDFLARE_ACCOUNT_ID;
  const accounts = await api('/accounts');
  if (accounts.length !== 1) throw new Error('Set CLOUDFLARE_ACCOUNT_ID: the token sees several accounts');
  return accounts[0].id;
}

const account = await accountId();
const form = new FormData();
form.append(
  'metadata',
  new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: COMPATIBILITY_DATE })], {
    type: 'application/json',
  }),
);
for (const file of MODULES) {
  const code = await readFile(new URL(`../worker/${file}`, import.meta.url));
  form.append(file, new Blob([code], { type: 'application/javascript+module' }), file);
}

await api(`/accounts/${account}/workers/scripts/${NAME}`, { method: 'PUT', body: form });
await api(`/accounts/${account}/workers/scripts/${NAME}/subdomain`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ enabled: true, previews_enabled: false }),
});
const { subdomain } = await api(`/accounts/${account}/workers/subdomain`);
console.log(`Deployed https://${NAME}.${subdomain}.workers.dev`);
