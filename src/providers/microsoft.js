'use strict';
const crypto = require('crypto');
const config = require('../config');
const tokens = require('../tokens');

const GRAPH = 'https://graph.microsoft.com/v1.0';
// Read busy times, and create / move / cancel the Teams meetings.
const scopesFor = () => ['offline_access', 'openid', 'email', 'User.Read', 'Calendars.ReadWrite'];
// E-mail the host about new / moved / cancelled bookings. Asked for at sign-in, but fetched
// separately, so calendar access keeps working on accounts connected before it was added.
const MAIL_SCOPES = ['offline_access', 'Mail.Send'];
const BLOCKING = new Set(['busy', 'tentative', 'oof', 'unknown']);
const access = {}; // key -> { token, expires }
const mailAccess = {}; // key -> { token, expires }
// Hidden property on each booked event holding its booking ID (see src/bookings.js).
const BOOKING_PROP = 'String {1f496fcc-f5f3-4777-a852-aace75801cac} Name KlarBookingId';

const accountKeys = () => config.microsoft.accounts.map((a) => a.key);

function isConfigured(key) {
  return Boolean(config.microsoft.clientId && config.microsoft.clientSecret && tokens.get(key));
}

function authUrl(key, state) {
  const p = new URLSearchParams({
    client_id: config.microsoft.clientId,
    response_type: 'code',
    redirect_uri: `${config.publicUrl}/admin/callback/microsoft`,
    response_mode: 'query',
    scope: [...scopesFor(key), 'Mail.Send'].join(' '),
    prompt: 'select_account',
    state,
  });
  return `https://login.microsoftonline.com/${config.microsoft.tenant}/oauth2/v2.0/authorize?${p}`;
}

async function tokenRequest(key, params, scopes = scopesFor(key), cache = access) {
  const res = await fetch(`https://login.microsoftonline.com/${config.microsoft.tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.microsoft.clientId,
      client_secret: config.microsoft.clientSecret,
      scope: scopes.join(' '),
      ...params,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Microsoft token error (${key}): ${json.error} ${json.error_description || ''}`);
  // Microsoft rotates refresh tokens — always persist the newest one.
  if (json.refresh_token) await tokens.set(key, json.refresh_token);
  cache[key] = { token: json.access_token, expires: Date.now() + (json.expires_in - 60) * 1000 };
  return json;
}

async function exchangeCode(key, code) {
  const json = await tokenRequest(key, {
    code,
    grant_type: 'authorization_code',
    redirect_uri: `${config.publicUrl}/admin/callback/microsoft`,
  });
  const me = await graph(key, '/me?$select=mail,userPrincipalName,displayName');
  const email = me.mail || me.userPrincipalName;
  await tokens.set(key, json.refresh_token, { email });
  return { email };
}

async function accessToken(key) {
  const a = access[key];
  if (a && Date.now() < a.expires) return a.token;
  const json = await tokenRequest(key, { grant_type: 'refresh_token', refresh_token: tokens.get(key) });
  return json.access_token;
}

async function mailToken(key) {
  const a = mailAccess[key];
  if (a && Date.now() < a.expires) return a.token;
  const json = await tokenRequest(key, { grant_type: 'refresh_token', refresh_token: tokens.get(key) }, MAIL_SCOPES, mailAccess);
  return json.access_token;
}

async function graph(key, pathOrUrl, opts = {}) {
  const token = opts.token || await accessToken(key);
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : GRAPH + pathOrUrl;
  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'outlook.timezone="UTC"',
      ...(opts.headers || {}),
    },
  });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Graph ${opts.method || 'GET'} ${url} (${key}): ${res.status} ${JSON.stringify(json.error || json)}`);
  return json;
}

const utc = (s) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);

/** True if this is a meeting booked through the widget and the guest declined it in their calendar. */
const declinedBooking = (ev) => (ev.singleValueExtendedProperties || []).length > 0
  && (ev.attendees || []).length > 0
  && ev.attendees.every((a) => a.status && a.status.response === 'declined');

/** Busy intervals from the account's default calendar. */
async function getBusy(key, timeMin, timeMax) {
  const q = new URLSearchParams({
    startDateTime: timeMin.toISOString(),
    endDateTime: timeMax.toISOString(),
    $select: 'start,end,showAs,isCancelled,attendees',
    $expand: `singleValueExtendedProperties($filter=id eq '${BOOKING_PROP}')`,
    $top: '250',
  });
  const busy = [];
  let next = `/me/calendarView?${q}`;
  while (next) {
    const page = await graph(key, next);
    for (const ev of page.value || []) {
      // A booking the guest declined (e.g. with "Decline" in Outlook) frees the slot again.
      if (ev.isCancelled || !BLOCKING.has(ev.showAs) || declinedBooking(ev)) continue;
      busy.push({ start: utc(ev.start.dateTime), end: utc(ev.end.dateTime) });
    }
    next = page['@odata.nextLink'];
  }
  return busy;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Creates a Teams meeting on the organiser's calendar and invites the booker.
 * Microsoft sends the invitation e-mail (with Join link + Accept/Decline) automatically.
 */
async function createTeamsMeeting({ start, end, name, email, message, bookingId, manageUrl, company, rows = [] }) {
  const key = config.microsoft.teamsAccount;
  const bodyHtml = [
    `<p>Hi ${esc(name)},</p>`,
    `<p>Thanks for booking a ${esc(config.host.meetingTitle.toLowerCase())} with ${esc(config.host.name)}. `,
    'Please <b>accept this invitation</b> to confirm. The Microsoft Teams join link is below.</p>',
    rows.length ? `<p>${rows.map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join('<br>')}</p>` : '',
    message ? `<p><b>Your message:</b><br>${esc(message).replace(/\n/g, '<br>')}</p>` : '',
    manageUrl ? `<p>Need a different time? <a href="${esc(manageUrl)}">Reschedule or cancel</a>.</p>` : '',
  ].join('');
  const ev = await graph(key, '/me/events', {
    method: 'POST',
    body: JSON.stringify({
      subject: `${config.host.meetingTitle}: ${name}${company ? ` (${company})` : ''} & ${config.host.name}`,
      body: { contentType: 'HTML', content: bodyHtml },
      start: { dateTime: start.toISOString().replace('Z', ''), timeZone: 'UTC' },
      end: { dateTime: end.toISOString().replace('Z', ''), timeZone: 'UTC' },
      attendees: [{ emailAddress: { address: email, name }, type: 'required' }],
      isOnlineMeeting: true,
      onlineMeetingProvider: 'teamsForBusiness',
      responseRequested: true,
      allowNewTimeProposals: true, // guests can use "Propose new time" in Outlook
      showAs: 'busy',
      isReminderOn: true,
      reminderMinutesBeforeStart: 15,
      transactionId: bookingId || crypto.randomUUID(),
      ...(bookingId && { singleValueExtendedProperties: [{ id: BOOKING_PROP, value: bookingId }] }),
    }),
  });
  return { id: ev.id, joinUrl: ev.onlineMeeting && ev.onlineMeeting.joinUrl, webLink: ev.webLink };
}

/** Finds a booked event by its booking ID. Null if it doesn't exist (e.g. it was cancelled). */
async function findBooking(bookingId) {
  const key = config.microsoft.teamsAccount;
  const q = new URLSearchParams({
    $filter: `singleValueExtendedProperties/Any(ep: ep/id eq '${BOOKING_PROP}' and ep/value eq '${bookingId}')`,
    $select: 'id,start,end,attendees,isCancelled',
    $top: '1',
  });
  const page = await graph(key, `/me/events?${q}`);
  const ev = (page.value || [])[0];
  if (!ev || ev.isCancelled || declinedBooking(ev)) return null;
  const guest = ((ev.attendees || [])[0] || {}).emailAddress || {};
  return { eventId: ev.id, start: utc(ev.start.dateTime), end: utc(ev.end.dateTime), name: guest.name || '', email: guest.address || '' };
}

/** Moves a meeting. Microsoft e-mails the attendee the updated invitation. */
async function moveMeeting(eventId, start, end) {
  await graph(config.microsoft.teamsAccount, `/me/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      start: { dateTime: start.toISOString().replace('Z', ''), timeZone: 'UTC' },
      end: { dateTime: end.toISOString().replace('Z', ''), timeZone: 'UTC' },
    }),
  });
}

/** Cancels a meeting. Microsoft e-mails the attendee a cancellation and removes it from both calendars. */
async function cancelMeeting(eventId, reason) {
  await graph(config.microsoft.teamsAccount, `/me/events/${encodeURIComponent(eventId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ comment: reason || 'The booker cancelled this meeting.' }),
  });
}

/** Sends an e-mail from the organiser's mailbox. Needs the Mail.Send permission. */
async function sendMail({ to, subject, html, replyTo }) {
  const key = config.microsoft.teamsAccount;
  await graph(key, '/me/sendMail', {
    method: 'POST',
    token: await mailToken(key),
    body: JSON.stringify({
      message: {
        subject,
        body: { contentType: 'HTML', content: html },
        toRecipients: [{ emailAddress: { address: to } }],
        ...(replyTo && { replyTo: [{ emailAddress: replyTo }] }),
      },
      saveToSentItems: false,
    }),
  });
}

module.exports = {
  accountKeys, isConfigured, authUrl, exchangeCode, getBusy,
  createTeamsMeeting, findBooking, moveMeeting, cancelMeeting, sendMail,
};
