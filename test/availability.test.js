'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DateTime } = require('luxon');
const av = require('../src/availability');

const opts = {
  timezone: 'Europe/Stockholm', dayStart: '06:00', dayEnd: '21:30', workStart: '09:00', workEnd: '17:00', workHoursWeight: 0.75, meetingMinutes: 30, slotStepMinutes: 30,
  bufferMinutes: 10, minNoticeHours: 12, horizonDays: 30, allowWeekends: false,
  fullyBookedChance: 0.2, slotDropChance: 0.3, maxSlotsPerDay: 6, seed: 'test-seed',
};

test('same date always yields the same slots (stable across refreshes)', () => {
  assert.deepStrictEqual(av.candidateMinutes('2026-11-10', opts), av.candidateMinutes('2026-11-10', opts));
});

test('different seeds give different patterns', () => {
  let diff = 0;
  for (let d = 1; d <= 20; d++) {
    const date = `2026-12-${String(d).padStart(2, '0')}`;
    if (JSON.stringify(av.candidateMinutes(date, opts)) !== JSON.stringify(av.candidateMinutes(date, { ...opts, seed: 'other' }))) diff++;
  }
  assert.ok(diff > 5);
});

test('slots stay inside 06:00–21:30 host time, never on weekends, capped per day', () => {
  let total = 0, days = 0, empty = 0;
  let d = DateTime.fromISO('2026-01-01', { zone: opts.timezone });
  for (let i = 0; i < 365; i++, d = d.plus({ days: 1 })) {
    const slots = av.candidateSlots(d.toISODate(), opts);
    if (d.weekday >= 6) { assert.strictEqual(slots.length, 0); continue; }
    days++;
    if (!slots.length) empty++;
    total += slots.length;
    assert.ok(slots.length <= opts.maxSlotsPerDay);
    for (const s of slots) {
      const st = DateTime.fromJSDate(s.start, { zone: opts.timezone });
      const en = DateTime.fromJSDate(s.end, { zone: opts.timezone });
      assert.ok(st.hour * 60 + st.minute >= 6 * 60, `start ${st.toISO()}`);
      assert.ok(en.hour * 60 + en.minute <= 21 * 60 + 30 && en.day === st.day, `end ${en.toISO()}`);
    }
  }
  const avg = total / days;
  assert.ok(avg >= 2 && avg <= 6, `avg slots/day ${avg}`);
  assert.ok(empty / days > 0.1 && empty / days < 0.35, `fully booked share ${empty / days}`);
});

test('most slots fall in working hours, but early and late times still appear', () => {
  let inWork = 0, outside = 0;
  let d = DateTime.fromISO('2026-01-01', { zone: opts.timezone });
  for (let i = 0; i < 365; i++, d = d.plus({ days: 1 })) {
    for (const m of av.candidateMinutes(d.toISODate(), opts)) {
      if (m >= 9 * 60 && m + 30 <= 17 * 60) inWork++; else outside++;
    }
  }
  const share = inWork / (inWork + outside);
  assert.ok(share > 0.7, `working-hours share ${share}`);
  assert.ok(outside > 0, 'some slots outside working hours');
});

test('DST change days keep wall-clock times', () => {
  for (const date of ['2026-03-30', '2026-10-26']) {
    for (const s of av.candidateSlots(date, { ...opts, fullyBookedChance: 0 })) {
      const st = DateTime.fromJSDate(s.start, { zone: opts.timezone });
      assert.ok([0, 30].includes(st.minute));
    }
  }
});

test('overlapsBusy respects buffer', () => {
  const slot = { start: new Date('2026-11-10T09:00:00Z'), end: new Date('2026-11-10T09:30:00Z') };
  assert.ok(av.overlapsBusy(slot, [{ start: new Date('2026-11-10T09:35:00Z'), end: new Date('2026-11-10T10:00:00Z') }], 10));
  assert.ok(!av.overlapsBusy(slot, [{ start: new Date('2026-11-10T09:45:00Z'), end: new Date('2026-11-10T10:00:00Z') }], 10));
  assert.ok(av.overlapsBusy(slot, [{ start: new Date('2026-11-10T08:00:00Z'), end: new Date('2026-11-10T12:00:00Z') }], 0));
});

test('candidateRange respects minimum notice and horizon', () => {
  const now = new Date('2026-11-03T10:00:00Z');
  const slots = av.candidateRange(now, opts);
  assert.ok(slots.length > 20);
  for (const s of slots) {
    assert.ok(s.start - now >= 12 * 3600e3);
    assert.ok(s.start - now <= 30 * 86400e3);
  }
});

test('admin settings: open days, closed dates and "always show times" days', () => {
  const dates = [];
  let d = DateTime.fromISO('2027-01-04', { zone: opts.timezone }); // a Monday
  for (let i = 0; i < 140; i++, d = d.plus({ days: 1 })) dates.push(d);

  // Tuesdays and Wednesdays always get times; the other days' patterns are unchanged.
  const always = { ...opts, openDays: [1, 2, 3, 4, 5], alwaysOpenDays: [2, 3] };
  for (const day of dates) {
    const base = av.candidateMinutes(day.toISODate(), opts);
    const withSetting = av.candidateMinutes(day.toISODate(), always);
    if ([2, 3].includes(day.weekday)) assert.ok(withSetting.length > 0, `${day.toISODate()} has times`);
    else assert.deepStrictEqual(withSetting, base);
    if (base.length) assert.deepStrictEqual(withSetting, base, 'days that were open keep the same times');
  }

  // Closed dates and closed weekdays have no times.
  const closed = { ...opts, openDays: [1, 2, 3, 4], fullyBookedChance: 0, closedDates: [{ from: '2027-01-05', to: '2027-01-06' }] };
  assert.deepStrictEqual(av.candidateMinutes('2027-01-05', closed), []);
  assert.deepStrictEqual(av.candidateMinutes('2027-01-06', closed), []);
  assert.deepStrictEqual(av.candidateMinutes('2027-01-08', closed), []); // Friday not open
  assert.ok(av.candidateMinutes('2027-01-07', closed).length > 0);
});

test('closed dates are parsed from simple text', () => {
  const settings = require('../src/settings');
  assert.deepStrictEqual(settings.parseClosedDates('2026-12-24 to 2027-01-01\n2027-04-02'), [
    { from: '2026-12-24', to: '2027-01-01' }, { from: '2027-04-02', to: '2027-04-02' },
  ]);
  assert.deepStrictEqual(settings.parseClosedDates(''), []);
  assert.throws(() => settings.parseClosedDates('24 December'));
});
