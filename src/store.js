'use strict';
// Tiny JSON storage.
//  - On Vercel: Upstash Redis (add it from the Vercel dashboard → Storage), because
//    Vercel's disk is read-only. Uses KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_URL/TOKEN.
//  - Elsewhere: DATA_DIR/<name>.json.
const fs = require('fs');
const path = require('path');
const config = require('./config');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const useRedis = Boolean(REDIS_URL && REDIS_TOKEN);
const fileFor = (name) => path.join(config.dataDir, `${name}.json`);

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

async function readJson(name) {
  if (useRedis) {
    const raw = await redis(['GET', `klar-booking:${name}`]);
    return raw ? JSON.parse(raw) : {};
  }
  try {
    return JSON.parse(fs.readFileSync(fileFor(name), 'utf8'));
  } catch (_) {
    return {};
  }
}

async function writeJson(name, value) {
  const json = JSON.stringify(value);
  if (useRedis) {
    await redis(['SET', `klar-booking:${name}`, json]);
    return;
  }
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(`${fileFor(name)}.tmp`, json, { mode: 0o600 });
    fs.renameSync(`${fileFor(name)}.tmp`, fileFor(name));
  } catch (e) {
    console.error(`[store] could not save ${fileFor(name)}: ${e.message}. On Vercel, add Upstash Redis storage.`);
  }
}

const label = () => (useRedis ? 'Upstash Redis' : config.dataDir);

module.exports = { readJson, writeJson, label };
