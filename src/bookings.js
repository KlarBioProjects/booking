'use strict';
// Create, look up, move and cancel bookings.
//
// Every booking gets a random ID. The ID is stored on the Outlook event itself
// (as a hidden extended property), so no database is needed. The booker gets a
// private "manage" link holding the ID plus an HMAC signature, so only someone
// with the link can reschedule or cancel, and IDs can't be guessed.
const crypto = require('crypto');
const { DateTime } = require('luxon');
const config = require('./config');
const tokens = require('./tokens');
const microsoft = require('./providers/microsoft');

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sign = (id) => crypto.createHmac('sha256', config.appSecret).update(`booking:${id}`).digest('base64url').slice(0, 32);

const manageToken = (id) => `${id}.${sign(id)}`;
const manageUrl = (id) => `${config.publicUrl}/?manage=${manageToken(id)}`;

/** Returns the booking ID if the token is genuine, otherwise null. */
function verifyToken(token) {
  const [id, sig] = String(token || '').split('.');
  if (!ID_RE.test(id || '') || !sig) return null;
  const expected = Buffer.from(sign(id));
  const given = Buffer.from(sig);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? id : null;
}

// ---------------------------------------------------------------------------
// E-mails to the host. Microsoft already e-mails the guest; this tells *you*.
// A failed notification is logged but never fails the booking itself.
// ---------------------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Labels for the /contact form's extra fields, in display order.
const DETAIL_LABELS = { company: 'Company', role: 'Role', companyType: 'Company type', phone: 'Phone', source: 'Heard about us via' };
const detailRows = (details) => Object.entries(DETAIL_LABELS)
  .filter(([k]) => details && details[k]).map(([k, label]) => [label, details[k]]);

function when(start, end) {
  const z = config.availability.timezone;
  const s = DateTime.fromJSDate(start, { zone: z });
  const e = DateTime.fromJSDate(end, { zone: z });
  return `${s.toFormat('cccc d LLLL, HH:mm')}–${e.toFormat('HH:mm')} (${config.availability.timezoneLabel})`;
}

async function notifyHost(kind, b) {
  const to = config.host.notifyEmail || tokens.email(config.microsoft.teamsAccount);
  const titles = { booked: 'New booking', moved: 'Booking moved', cancelled: 'Booking cancelled' };
  const who = b.details && b.details.company ? `${b.name} (${b.details.company})` : b.name;
  const subject = `${titles[kind]}: ${who} · ${when(b.start, b.end)}`;
  const rows = [
    ['Who', `${esc(b.name)} &lt;<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>&gt;`],
    [kind === 'moved' ? 'New time' : 'When', esc(when(b.start, b.end))],
    kind === 'moved' && b.previous && ['Was', esc(when(b.previous.start, b.previous.end))],
    ...detailRows(b.details).map(([k, v]) => [k, esc(v)]),
    b.message && ['Message', esc(b.message).replace(/\n/g, '<br>')],
    b.details && ['Consent', `Agreed to be contacted by ${esc(config.host.name)} (${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC)`],
    b.reason && ['Reason', esc(b.reason).replace(/\n/g, '<br>')],
    b.joinUrl && ['Teams', `<a href="${esc(b.joinUrl)}">Join link</a>`],
  ].filter(Boolean);
  const html = `<p><b>${titles[kind]}</b> for your ${esc(config.host.meetingTitle.toLowerCase())}.</p>`
    + `<table cellpadding="4" style="border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="color:#575955;vertical-align:top">${k}</td><td>${v}</td></tr>`).join('')}</table>`
    + `<p style="color:#575955">Reply to this e-mail to write to ${esc(b.name)}.</p>`;
  if (config.demoMode) return console.log(`[demo] would e-mail host: ${subject}`);
  if (!to) return console.warn('[notify] no host e-mail address known; skipping');
  try {
    await microsoft.sendMail({ to, subject, html, replyTo: { address: b.email, name: b.name } });
  } catch (e) {
    console.error('[notify] could not e-mail the host (reconnect Outlook in /admin to allow sending mail):', e.message);
  }
}

// Demo mode keeps bookings in memory so the whole flow can be tried locally.
const demo = new Map();

async function create({ start, end, name, email, message, details = null }) {
  const id = crypto.randomUUID();
  const url = manageUrl(id);
  let joinUrl = null;
  if (config.demoMode) {
    demo.set(id, { start, end, name, email });
    console.log(`[demo] booked ${start.toISOString()} for ${name} <${email}>`);
  } else {
    ({ joinUrl } = await microsoft.createTeamsMeeting({
      start, end, name, email, message, bookingId: id, manageUrl: url, company: details && details.company, rows: detailRows(details),
    }));
  }
  await notifyHost('booked', { start, end, name, email, message, details, joinUrl });
  return { id, joinUrl, manageUrl: url };
}

/** { eventId, start, end, name, email } or null if not found / cancelled. */
async function find(id) {
  if (config.demoMode) {
    const b = demo.get(id);
    return b ? { eventId: id, ...b } : null;
  }
  return microsoft.findBooking(id);
}

async function reschedule(booking, start, end) {
  if (config.demoMode) {
    demo.set(booking.eventId, { ...demo.get(booking.eventId), start, end });
    console.log(`[demo] moved ${booking.eventId} to ${start.toISOString()}`);
  } else {
    await microsoft.moveMeeting(booking.eventId, start, end);
  }
  await notifyHost('moved', { ...booking, start, end, previous: booking });
}

async function cancel(booking, reason) {
  if (config.demoMode) {
    demo.delete(booking.eventId);
    console.log(`[demo] cancelled ${booking.eventId}`);
  } else {
    await microsoft.cancelMeeting(booking.eventId, reason);
  }
  await notifyHost('cancelled', { ...booking, reason });
}

module.exports = { manageToken, manageUrl, verifyToken, create, find, reschedule, cancel };
