'use strict';
// Runs the whole book → reschedule → cancel flow against the real Express app in demo mode.
process.env.DEMO_MODE = 'true';
process.env.APP_SECRET = 'test-secret';
process.env.MIN_NOTICE_HOURS = '0';

const test = require('node:test');
const assert = require('node:assert');
const bookings = require('../src/bookings');
const app = require('../server');

test('manage links are signed: genuine ones verify, edited ones do not', () => {
  const id = '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b';
  const token = bookings.manageToken(id);
  assert.strictEqual(bookings.verifyToken(token), id);
  assert.strictEqual(bookings.verifyToken(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')), null);
  assert.strictEqual(bookings.verifyToken(`3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0c.${token.split('.')[1]}`), null);
  assert.strictEqual(bookings.verifyToken('nonsense'), null);
  assert.strictEqual(bookings.verifyToken(''), null);
});

test('book, look up, reschedule and cancel a meeting', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  const { slots } = await (await fetch(`${base}/api/availability`)).json();
  assert.ok(slots.length >= 2, 'demo availability has slots');

  const booked = await (await post('/api/book', { start: slots[0].start, name: 'Ada', email: 'ada@example.com' })).json();
  assert.ok(booked.ok);
  const token = new URL(booked.manageUrl).searchParams.get('manage');
  assert.ok(token);

  const found = await (await fetch(`${base}/api/booking?token=${encodeURIComponent(token)}`)).json();
  assert.strictEqual(found.start, slots[0].start);
  assert.strictEqual(found.name, 'Ada');

  const moved = await (await post('/api/reschedule', { token, start: slots[1].start })).json();
  assert.ok(moved.ok);
  assert.strictEqual(moved.start, slots[1].start);

  const taken = await post('/api/reschedule', { token, start: '2001-01-01T09:00:00.000Z' });
  assert.strictEqual(taken.status, 409);

  assert.ok((await (await post('/api/cancel', { token, reason: 'Clash' })).json()).ok);
  assert.strictEqual((await fetch(`${base}/api/booking?token=${encodeURIComponent(token)}`)).status, 404);
  assert.strictEqual((await post('/api/cancel', { token })).status, 404);
  assert.strictEqual((await post('/api/reschedule', { token: 'forged.token', start: slots[1].start })).status, 404);
});

test('the /contact flow requires company, company type, topic and consent', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => fetch(`${base}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const page = await (await fetch(`${base}/contact`)).text();
  assert.ok(page.includes('data-flow="contact"') && page.includes('id="contactForm"'));
  assert.ok((await (await fetch(`${base}/`)).text()).includes('data-flow="basic"'), 'main page unchanged');

  const { slots } = await (await fetch(`${base}/api/availability`)).json();
  const full = {
    flow: 'contact', start: slots[2].start, name: 'Grace Hopper', email: 'grace@example.com',
    company: 'Example Bio', companyType: 'Biotech or pharma', message: 'Go-to-market for our assay', consent: true,
  };
  for (const missing of ['company', 'companyType', 'message', 'consent']) {
    const res = await post({ ...full, [missing]: missing === 'consent' ? false : '' });
    assert.strictEqual(res.status, 400, `rejects missing ${missing}`);
  }
  const ok = await (await post(full)).json();
  assert.ok(ok.ok && ok.manageUrl);
});
