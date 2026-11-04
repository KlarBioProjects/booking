'use strict';
// Stores OAuth refresh tokens.
//  - On Vercel: in Upstash Redis (add it from the Vercel dashboard → Storage), because
//    Vercel's disk is read-only. Uses KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_URL/TOKEN.
//  - Elsewhere: in DATA_DIR/tokens.json.
// Env vars (GOOGLE_REFRESH_TOKEN, MS1_REFRESH_TOKEN, ...) seed the store.
const fs = require('fs');
const path = require('path');
const config = require('./config');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const REDIS_KEY = 'klar-booking:tokens';
const file = path.join(config.dataDir, 'tokens.json');
const RELOAD_MS = 10 * 60 * 1000;

let cache = null;
let loadedAt = 0;

async function redis(cmd) {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(`Redis error: ${json.error || res.status}`);
  return json.result;
}

async function readStored() {
  if (REDIS_URL && REDIS_TOKEN) {
    const raw = await redis(['GET', REDIS_KEY]);
    return raw ? JSON.parse(raw) : {};
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return {};
  }
}

/** Loads tokens (once per cold start, then every 10 min). Call before using get(). */
async function init() {
  if (cache && Date.now() - loadedAt < RELOAD_MS) return;
  const stored = await readStored();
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
  const json = JSON.stringify(cache);
  if (REDIS_URL && REDIS_TOKEN) {
    await redis(['SET', REDIS_KEY, json]);
    return;
  }
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, json, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  } catch (e) {
    console.error(`[tokens] could not save to ${file}: ${e.message}. On Vercel, add Upstash Redis storage.`);
  }
}

const storageLabel = () => (REDIS_URL && REDIS_TOKEN ? 'Upstash Redis' : file);

module.exports = { init, get, set, email, storageLabel };
