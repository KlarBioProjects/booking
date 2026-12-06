'use strict';
// Stores OAuth refresh tokens.
//  - On Vercel: in Upstash Redis (add it from the Vercel dashboard → Storage), because
//    Vercel's disk is read-only. Uses KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_URL/TOKEN.
//  - Elsewhere: in DATA_DIR/tokens.json.
// Env vars (GOOGLE_REFRESH_TOKEN, MS1_REFRESH_TOKEN, ...) seed the store.
const config = require('./config');
const store = require('./store');

const RELOAD_MS = 10 * 60 * 1000;

let cache = null;
let loadedAt = 0;

/** Loads tokens (once per cold start, then every 10 min). Call before using get(). */
async function init() {
  if (cache && Date.now() - loadedAt < RELOAD_MS) return;
  const stored = await store.readJson('tokens');
  cache = {
    google: config.google.refreshToken || undefined,
    ...Object.fromEntries(config.microsoft.accounts.map((a) => [a.key, a.refreshToken || undefined])),
    ...stored, // stored wins: it holds the most recently rotated token
  };
  loadedAt = Date.now();
}

function get(key) {
  return cache ? cache[key] : undefined;
}

function email(key) {
  return cache ? cache[`${key}:email`] : undefined;
}

async function set(key, refreshToken, meta = {}) {
  await init();
  cache[key] = refreshToken;
  if (meta.email) cache[`${key}:email`] = meta.email;
  await store.writeJson('tokens', cache);
}

const storageLabel = () => (store.label() === 'Upstash Redis' ? 'Upstash Redis' : `${store.label()}/tokens.json`);

module.exports = { init, get, set, email, storageLabel };
