'use strict';
const crypto = require('crypto');
const config = require('../config');
const tokens = require('../tokens');

const GRAPH = 'https://graph.microsoft.com/v1.0';
// Busy-only accounts need read access; the Teams organiser account needs write.
const scopesFor = (key) => [
  'offline_access', 'openid', 'email', 'User.Read',
  key === config.microsoft.teamsAccount ? 'Calendars.ReadWrite' : 'Calendars.Read',
];
const BLOCKING = new Set(['busy', 'tentative', 'oof', 'unknown']);
const access = {}; // key -> { token, expires }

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
    scope: scopesFor(key).join(' '),
    prompt: 'select_account',
    state,
  });
  return `https://login.microsoftonline.com/${config.microsoft.tenant}/oauth2/v2.0/authorize?${p}`;
}

async function tokenRequest(key, params) {
  const res = await fetch(`https://login.microsoftonline.com/${config.microsoft.tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.microsoft.clientId,
      client_secret: config.microsoft.clientSecret,
      scope: scopesFor(key).join(' '),
      ...params,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Microsoft token error (${key}): ${json.error} ${json.error_description || ''}`);
  // Microsoft rotates refresh tokens — always persist the newest one.
  if (json.refresh_token) await tokens.set(key, json.refresh_token);
  access[key] = { token: json.access_token, expires: Date.now() + (json.expires_in - 60) * 1000 };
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

async function graph(key, pathOrUrl, opts = {}) {
  const token = await accessToken(key);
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

/** Busy intervals from the account's default calendar. */
async function getBusy(key, timeMin, timeMax) {
  const q = new URLSearchParams({
    startDateTime: timeMin.toISOString(),
    endDateTime: timeMax.toISOString(),
    $select: 'start,end,showAs,isCancelled',
    $top: '250',
  });
  const busy = [];
  let next = `/me/calendarView?${q}`;
  while (next) {
    const page = await graph(key, next);
    for (const ev of page.value || []) {
      if (ev.isCancelled || !BLOCKING.has(ev.showAs)) continue;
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
async function createTeamsMeeting({ start, end, name, email, message }) {
  const key = config.microsoft.teamsAccount;
  const bodyHtml = [
    `<p>Hi ${esc(name)},</p>`,
    `<p>Thanks for booking a ${esc(config.host.meetingTitle.toLowerCase())} with ${esc(config.host.name)}. `,
    'Please <b>accept this invitation</b> to confirm. The Microsoft Teams join link is below.</p>',
    message ? `<p><b>Your message:</b><br>${esc(message).replace(/\n/g, '<br>')}</p>` : '',
  ].join('');
  const ev = await graph(key, '/me/events', {
    method: 'POST',
    body: JSON.stringify({
      subject: `${config.host.meetingTitle}: ${name} & ${config.host.name}`,
      body: { contentType: 'HTML', content: bodyHtml },
      start: { dateTime: start.toISOString().replace('Z', ''), timeZone: 'UTC' },
      end: { dateTime: end.toISOString().replace('Z', ''), timeZone: 'UTC' },
      attendees: [{ emailAddress: { address: email, name }, type: 'required' }],
      isOnlineMeeting: true,
      onlineMeetingProvider: 'teamsForBusiness',
      responseRequested: true,
      allowNewTimeProposals: false,
      showAs: 'busy',
      isReminderOn: true,
      reminderMinutesBeforeStart: 15,
      transactionId: crypto.randomUUID(),
    }),
  });
  return { id: ev.id, joinUrl: ev.onlineMeeting && ev.onlineMeeting.joinUrl, webLink: ev.webLink };
}

module.exports = { accountKeys, isConfigured, authUrl, exchangeCode, getBusy, createTeamsMeeting };
