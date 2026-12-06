'use strict';
// Create, look up, move and cancel bookings.
//
// Every booking gets a random ID. The ID is stored on the Outlook event itself
// (as a hidden extended property), so no database is needed. The booker gets a
// private "manage" link holding the ID plus an HMAC signature, so only someone
// with the link can reschedule or cancel, and IDs can't be guessed.
const crypto = require('crypto');
const config = require('./config');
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

// Demo mode keeps bookings in memory so the whole flow can be tried locally.
const demo = new Map();

async function create({ start, end, name, email, message }) {
  const id = crypto.randomUUID();
  const url = manageUrl(id);
  let joinUrl = null;
  if (config.demoMode) {
    demo.set(id, { start, end, name, email });
    console.log(`[demo] booked ${start.toISOString()} for ${name} <${email}>`);
  } else {
    ({ joinUrl } = await microsoft.createTeamsMeeting({ start, end, name, email, message, bookingId: id, manageUrl: url }));
  }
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
    return;
  }
  await microsoft.moveMeeting(booking.eventId, start, end);
}

async function cancel(booking, reason) {
  if (config.demoMode) {
    demo.delete(booking.eventId);
    console.log(`[demo] cancelled ${booking.eventId}`);
    return;
  }
  await microsoft.cancelMeeting(booking.eventId, reason);
}

module.exports = { manageToken, manageUrl, verifyToken, create, find, reschedule, cancel };
