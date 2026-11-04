'use strict';
const config = require('../config');
const tokens = require('../tokens');

const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.freebusy'];
let access = { token: null, expires: 0 };

function isConfigured() {
  return Boolean(config.google.clientId && config.google.clientSecret && tokens.get('google'));
}

function authUrl(state) {
  const p = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: `${config.publicUrl}/admin/callback/google`,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      ...params,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google token error: ${json.error} ${json.error_description || ''}`);
  return json;
}

async function exchangeCode(code) {
  const json = await tokenRequest({
    code,
    grant_type: 'authorization_code',
    redirect_uri: `${config.publicUrl}/admin/callback/google`,
  });
  let email;
  if (json.id_token) {
    try {
      email = JSON.parse(Buffer.from(json.id_token.split('.')[1], 'base64url').toString()).email;
    } catch (_) { /* ignore */ }
  }
  if (!json.refresh_token) throw new Error('Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again.');
  await tokens.set('google', json.refresh_token, { email });
  access = { token: json.access_token, expires: Date.now() + (json.expires_in - 60) * 1000 };
  return { email };
}

async function accessToken() {
  if (access.token && Date.now() < access.expires) return access.token;
  const json = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.get('google') });
  access = { token: json.access_token, expires: Date.now() + (json.expires_in - 60) * 1000 };
  return access.token;
}

/** Returns [{start: Date, end: Date}] busy intervals across configured Google calendars. */
async function getBusy(timeMin, timeMax) {
  const token = await accessToken();
  const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      items: config.google.calendarIds.map((id) => ({ id })),
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google freeBusy error: ${res.status} ${JSON.stringify(json.error || json)}`);
  const busy = [];
  for (const [id, cal] of Object.entries(json.calendars || {})) {
    if (cal.errors && cal.errors.length) throw new Error(`Google calendar ${id}: ${JSON.stringify(cal.errors)}`);
    for (const b of cal.busy || []) busy.push({ start: new Date(b.start), end: new Date(b.end) });
  }
  return busy;
}

module.exports = { isConfigured, authUrl, exchangeCode, getBusy };
