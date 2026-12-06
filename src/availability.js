'use strict';
const crypto = require('crypto');
const { DateTime } = require('luxon');
const config = require('./config');
const settings = require('./settings');
const google = require('./providers/google');
const microsoft = require('./providers/microsoft');

// ---------------------------------------------------------------------------
// 1. Realistic availability
//
// A calendar that is wide open looks odd, so the widget offers a believable
// subset of times. Each day gets a deterministic pattern derived from a secret
// seed and the date, so the same day always shows the same openings (refreshing
// the page doesn't reshuffle them). A day gets 1–3 open "windows", most of them
// inside normal working hours (WORK_START–WORK_END) and the rest anywhere between
// DAY_START and DAY_END. Some slots inside those windows are dropped, and some
// days are fully booked. Open weekdays, closed dates and "always show times"
// days come from the /admin page (src/settings.js).
// ---------------------------------------------------------------------------

function seededRandom(seed) {
  let a = crypto.createHash('sha256').update(seed).digest().readUInt32LE(0);
  return function mulberry32() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const randInt = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Candidate slot start times (as minute-of-day offsets) for one host-local date. */
function candidateMinutes(dateISO, opts = settings.apply()) {
  const day = DateTime.fromISO(dateISO, { zone: opts.timezone });
  const openDays = opts.openDays || (opts.allowWeekends ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5]);
  if (!openDays.includes(day.weekday)) return [];
  if ((opts.closedDates || []).some((r) => dateISO >= r.from && dateISO <= r.to)) return [];

  const rng = seededRandom(`${opts.seed}:${dateISO}`);
  const fullyBooked = rng() < opts.fullyBookedChance; // always drawn, so patterns stay stable
  if (fullyBooked && !(opts.alwaysOpenDays || []).includes(day.weekday)) return [];

  const startMin = toMinutes(opts.dayStart);
  const endMin = toMinutes(opts.dayEnd);
  const step = opts.slotStepMinutes;
  const dur = opts.meetingMinutes;

  // Working hours, clamped to the bookable day.
  const workStart = Math.max(startMin, toMinutes(opts.workStart || opts.dayStart));
  const workEnd = Math.min(endMin, toMinutes(opts.workEnd || opts.dayEnd));
  const workWeight = opts.workHoursWeight ?? 0;

  const r = rng();
  const windows = r < 0.3 ? 1 : r < 0.8 ? 2 : 3;
  const open = new Set();
  for (let i = 0; i < windows; i++) {
    const len = Math.max(dur, randInt(rng, Math.ceil(60 / step), Math.ceil(150 / step)) * step);
    // Most windows go inside working hours; the rest anywhere in the day.
    const inWork = rng() < workWeight && workEnd - workStart >= len;
    const lo = inWork ? workStart : startMin;
    const hi = (inWork ? workEnd : endMin) - len;
    if (hi < lo) continue;
    const s = lo + randInt(rng, 0, Math.floor((hi - lo) / step)) * step;
    for (let m = s; m + dur <= s + len; m += step) open.add(m);
  }

  const all = [...open].sort((a, b) => a - b);
  let kept = all.filter(() => rng() >= opts.slotDropChance);
  while (kept.length > opts.maxSlotsPerDay) kept.splice(Math.floor(rng() * kept.length), 1);
  if (kept.length === 0 && all.length) kept = [all[Math.floor(rng() * all.length)]];
  return kept;
}

/** Candidate slots for a host-local date as UTC Date pairs. DST-safe. */
function candidateSlots(dateISO, opts = settings.apply()) {
  const day = DateTime.fromISO(dateISO, { zone: opts.timezone });
  return candidateMinutes(dateISO, opts).map((m) => {
    const start = day.set({ hour: Math.floor(m / 60), minute: m % 60, second: 0, millisecond: 0 });
    return { start: start.toJSDate(), end: start.plus({ minutes: opts.meetingMinutes }).toJSDate() };
  });
}

/** All candidate slots between now+notice and now+horizon. */
function candidateRange(now = new Date(), opts = settings.apply()) {
  const earliest = new Date(now.getTime() + opts.minNoticeHours * 3600e3);
  const latest = new Date(now.getTime() + opts.horizonDays * 86400e3);
  let d = DateTime.fromJSDate(now, { zone: opts.timezone }).startOf('day');
  const last = DateTime.fromJSDate(latest, { zone: opts.timezone }).startOf('day');
  const slots = [];
  while (d <= last) {
    for (const s of candidateSlots(d.toISODate(), opts)) {
      if (s.start >= earliest && s.start <= latest) slots.push(s);
    }
    d = d.plus({ days: 1 });
  }
  return slots;
}

// ---------------------------------------------------------------------------
// 2. Real calendar conflicts (Google + Outlook)
// ---------------------------------------------------------------------------

let busyCache = { at: 0, data: null };
const CACHE_MS = 60 * 1000;

function demoBusy(timeMin, timeMax) {
  // A few fake meetings so the demo shows conflicts being removed.
  const busy = [];
  let d = DateTime.fromJSDate(timeMin, { zone: config.availability.timezone }).startOf('day');
  while (d.toJSDate() < timeMax) {
    const rng = seededRandom(`demo:${d.toISODate()}`);
    for (let i = 0; i < 3; i++) {
      const s = d.set({ hour: randInt(rng, 7, 19), minute: rng() < 0.5 ? 0 : 30 });
      busy.push({ start: s.toJSDate(), end: s.plus({ minutes: 60 }).toJSDate() });
    }
    d = d.plus({ days: 1 });
  }
  return busy;
}

/** Busy intervals across every connected calendar. Throws if any source fails (fail closed). */
async function getBusy(timeMin, timeMax, { fresh = false } = {}) {
  if (config.demoMode) return demoBusy(timeMin, timeMax);

  if (!fresh && busyCache.data && Date.now() - busyCache.at < CACHE_MS
      && busyCache.min <= timeMin && busyCache.max >= timeMax) {
    return busyCache.data;
  }

  const sources = [];
  if (google.isConfigured()) sources.push(google.getBusy(timeMin, timeMax));
  for (const k of microsoft.accountKeys()) {
    if (microsoft.isConfigured(k)) sources.push(microsoft.getBusy(k, timeMin, timeMax));
  }
  if (sources.length === 0) throw new Error('No calendars connected. Visit /admin to connect them.');

  const data = (await Promise.all(sources)).flat();
  busyCache = { at: Date.now(), data, min: timeMin, max: timeMax };
  return data;
}

function invalidateBusyCache() {
  busyCache = { at: 0, data: null };
}

function overlapsBusy(slot, busy, bufferMinutes = config.availability.bufferMinutes) {
  const buf = bufferMinutes * 60e3;
  return busy.some((b) => slot.start.getTime() < b.end.getTime() + buf && slot.end.getTime() > b.start.getTime() - buf);
}

/** Bookable slots right now. */
async function getAvailability(now = new Date()) {
  const candidates = candidateRange(now);
  if (candidates.length === 0) return [];
  const timeMin = new Date(candidates[0].start.getTime() - 86400e3);
  const timeMax = new Date(candidates[candidates.length - 1].end.getTime() + 86400e3);
  const busy = await getBusy(timeMin, timeMax);
  return candidates.filter((s) => !overlapsBusy(s, busy));
}

/** Re-validates a single requested start time against fresh calendar data. */
async function checkSlot(startISO, now = new Date()) {
  const start = new Date(startISO);
  if (Number.isNaN(start.getTime())) return { ok: false, reason: 'invalid' };
  const slot = candidateRange(now).find((s) => s.start.getTime() === start.getTime());
  if (!slot) return { ok: false, reason: 'unavailable' };
  const busy = await getBusy(
    new Date(slot.start.getTime() - 3600e3),
    new Date(slot.end.getTime() + 3600e3),
    { fresh: true },
  );
  if (overlapsBusy(slot, busy)) return { ok: false, reason: 'taken' };
  return { ok: true, slot };
}

module.exports = {
  seededRandom, candidateMinutes, candidateSlots, candidateRange,
  overlapsBusy, getAvailability, checkSlot, invalidateBusyCache,
};
