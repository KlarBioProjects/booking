'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('./src/config');
const availability = require('./src/availability');
const microsoft = require('./src/providers/microsoft');
const admin = require('./src/admin');
const tokens = require('./src/tokens');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  next();
});

// --- tiny in-memory rate limiter -------------------------------------------
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => {
    const n = (hits.get(req.ip) || 0) + 1;
    hits.set(req.ip, n);
    if (n > max) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    next();
  };
}

// --- widget + embed script ---------------------------------------------------
const publicDir = path.join(__dirname, 'public');
const widgetTemplate = fs.readFileSync(path.join(__dirname, 'views', 'widget.html'), 'utf8');
const t = config.theme;
const themeCss = `:root{--brand:${t.primary};--brand-hover:${t.primaryHover};--brand-text:${t.primaryText};--accent:${t.accent};`
  + `--bg:${t.background};--surface:${t.surface};--text:${t.text};--muted:${t.muted};--border:${t.border};`
  + `--font:${t.font};--font-heading:${t.fontHeading};--font-label:${t.fontLabel};--radius:${t.radius};--btn-radius:${t.buttonRadius};}`;

// The booking page itself: shown at / (standalone) and /widget (inside the embed iframe).
app.get(['/', '/widget'], (req, res) => {
  const ancestors = config.embedAllowedOrigins.includes('*') ? '*' : config.embedAllowedOrigins.join(' ');
  res.set('Content-Security-Policy', `frame-ancestors 'self' ${ancestors}`);
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(widgetTemplate.replace('/*THEME*/', themeCss));
});

app.get('/embed.js', (req, res) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' });
  res.sendFile(path.join(publicDir, 'embed.js'));
});

// On Vercel these files are served straight from public/ by the CDN; locally Express serves them.
app.use(express.static(publicDir, { maxAge: '5m', index: false }));
app.get('/health', (req, res) => res.json({ ok: true, demo: config.demoMode }));

// --- API ---------------------------------------------------------------------
app.use('/api', async (req, res, next) => {
  try { await tokens.init(); next(); } catch (e) { console.error('[tokens]', e.message); res.status(503).json({ error: 'Storage unavailable.' }); }
});

app.get('/api/config', (req, res) => {
  const a = config.availability;
  res.json({
    hostName: config.host.name,
    meetingTitle: config.host.meetingTitle,
    description: config.host.description,
    avatarUrl: config.host.avatarUrl,
    meetingMinutes: a.meetingMinutes,
    hostTimezone: a.timezone,
    hostTimezoneLabel: a.timezoneLabel,
    demo: config.demoMode,
  });
});

app.get('/api/availability', rateLimit({ windowMs: 10 * 60e3, max: 120 }), async (req, res) => {
  try {
    const slots = await availability.getAvailability();
    res.set('Cache-Control', 'no-store');
    res.json({ slots: slots.map((s) => ({ start: s.start.toISOString(), end: s.end.toISOString() })) });
  } catch (e) {
    console.error('[availability]', e.message);
    res.status(503).json({ error: 'Availability is temporarily unavailable. Please try again shortly.' });
  }
});

// Serialise bookings so two people can't grab the same slot at once.
let bookingQueue = Promise.resolve();
const withLock = (fn) => {
  const run = bookingQueue.then(fn, fn);
  bookingQueue = run.catch(() => {});
  return run;
};

const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}$/;

app.post('/api/book', rateLimit({ windowMs: 60 * 60e3, max: 8 }), async (req, res) => {
  const body = req.body || {};
  const name = String(body.name || '').trim().replace(/\s+/g, ' ');
  const email = String(body.email || '').trim().toLowerCase();
  const message = String(body.message || '').trim();
  const start = String(body.start || '');

  // Honeypot: real users never see or fill this field.
  if (body.website) return res.json({ ok: true });

  if (!name || name.length > 100) return res.status(400).json({ error: 'Please enter your name.' });
  if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'Please enter a valid e-mail address.' });
  if (message.length > 2000) return res.status(400).json({ error: 'Message is too long (max 2000 characters).' });

  try {
    const result = await withLock(async () => {
      const check = await availability.checkSlot(start);
      if (!check.ok) return { status: 409, json: { error: 'Sorry, that time was just taken. Please pick another slot.' } };
      const { slot } = check;
      let meeting = { joinUrl: null };
      if (config.demoMode) {
        console.log(`[demo] would book ${slot.start.toISOString()} for ${name} <${email}>`);
      } else {
        meeting = await microsoft.createTeamsMeeting({ start: slot.start, end: slot.end, name, email, message });
      }
      availability.invalidateBusyCache();
      return { status: 200, json: { ok: true, start: slot.start.toISOString(), end: slot.end.toISOString(), joinUrl: meeting.joinUrl || null, demo: config.demoMode } };
    });
    res.status(result.status).json(result.json);
  } catch (e) {
    console.error('[book]', e.message);
    res.status(502).json({ error: 'We could not create the meeting right now. Please try again in a minute.' });
  }
});

app.use('/admin', (req, res, next) => { res.set('X-Frame-Options', 'DENY'); next(); }, admin);

if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`Booking widget running on ${config.publicUrl} ${config.demoMode ? '(DEMO MODE)' : ''}`);
  });
}

module.exports = app;
