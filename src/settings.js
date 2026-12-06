'use strict';
// Availability settings you can change on the /admin page (no redeploy needed).
// Stored next to the logins (Upstash Redis on Vercel). Anything not set here
// falls back to the environment variables in src/config.js.
const config = require('./config');
const store = require('./store');

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // index + 1 = ISO weekday

// "How busy should I look?" presets.
const BUSYNESS = {
  busy: { label: 'Very busy', fullyBookedChance: 0.3, slotDropChance: 0.45, maxSlotsPerDay: 4 },
  balanced: { label: 'Somewhat busy', fullyBookedChance: 0.2, slotDropChance: 0.3, maxSlotsPerDay: 6 },
  open: { label: 'Fairly open', fullyBookedChance: 0.05, slotDropChance: 0.15, maxSlotsPerDay: 10 },
};

const RELOAD_MS = 60 * 1000;
let cache = null;
let loadedAt = 0;

async function init() {
  if (cache && Date.now() - loadedAt < RELOAD_MS) return;
  cache = await store.readJson('settings');
  loadedAt = Date.now();
}

function current() {
  const s = cache || {};
  return {
    openDays: s.openDays || (config.availability.allowWeekends ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5]),
    alwaysOpenDays: s.alwaysOpenDays || [],
    busyness: s.busyness || null, // null = use the environment variables
    closedDates: s.closedDates || [],
  };
}

async function save(next) {
  cache = { ...current(), ...next };
  loadedAt = Date.now();
  await store.writeJson('settings', cache);
}

/** Availability options with the admin settings applied. */
function apply(base = config.availability) {
  const s = current();
  const preset = s.busyness && BUSYNESS[s.busyness];
  return {
    ...base,
    ...(preset && { fullyBookedChance: preset.fullyBookedChance, slotDropChance: preset.slotDropChance, maxSlotsPerDay: preset.maxSlotsPerDay }),
    openDays: s.openDays,
    alwaysOpenDays: s.alwaysOpenDays,
    closedDates: s.closedDates,
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-12-24" or "2026-12-24 to 2027-01-01", one per line → [{from, to}]. Throws on bad input. */
function parseClosedDates(text) {
  return String(text || '').split(/[\n,;]+/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const [from, to = from] = line.split(/\s+(?:to|–|—|-)\s+/i).map((x) => x.trim());
    if (!DATE.test(from) || !DATE.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
      throw new Error(`"${line}" isn't a date like 2026-12-24 or a range like 2026-12-24 to 2027-01-01.`);
    }
    return from <= to ? { from, to } : { from: to, to: from };
  });
}

const formatClosedDates = (ranges) => ranges.map((r) => (r.from === r.to ? r.from : `${r.from} to ${r.to}`)).join('\n');

module.exports = { DAY_NAMES, BUSYNESS, init, current, save, apply, parseClosedDates, formatClosedDates };
