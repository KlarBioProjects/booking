'use strict';
// Admin pages for connecting the calendars via OAuth.
// Open  {PUBLIC_URL}/admin?token=ADMIN_TOKEN
const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const tokens = require('./tokens');
const google = require('./providers/google');
const microsoft = require('./providers/microsoft');

const router = express.Router();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function requireAdmin(req, res, next) {
  if (!config.adminToken) return res.status(503).send('Set ADMIN_TOKEN in your environment to use /admin.');
  if (!safeEqual(req.query.token || '', config.adminToken)) return res.status(401).send('Unauthorized');
  next();
}

// OAuth state = account key + expiry, HMAC-signed so the callback needs no session.
function signState(account) {
  const payload = Buffer.from(JSON.stringify({ a: account, exp: Date.now() + 10 * 60e3, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  const sig = crypto.createHmac('sha256', config.appSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
function verifyState(state) {
  const [payload, sig] = String(state || '').split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', config.appSecret).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  return data.exp > Date.now() ? data : null;
}

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font-family:system-ui,sans-serif;max-width:720px;margin:40px auto;padding:0 16px;color:#14211F;background:#fff}
.card{border:1px solid #DCE6E4;border-radius:12px;padding:16px 20px;margin:12px 0;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.ok{color:#0E7A4E;font-weight:600}.no{color:#B3261E;font-weight:600}
a.btn{background:${config.theme.primary};color:${config.theme.primaryText};padding:8px 14px;border-radius:8px;text-decoration:none}
code{background:#F4F8F7;padding:2px 6px;border-radius:4px;word-break:break-all}small{color:#5E6F6C}
</style></head><body>${body}</body></html>`;

router.use(async (req, res, next) => { try { await tokens.init(); next(); } catch (e) { next(e); } });

router.get('/', requireAdmin, (req, res) => {
  const t = encodeURIComponent(req.query.token);
  const rows = [
    { key: 'google', label: 'Google Calendar', ok: google.isConfigured(), canConnect: Boolean(config.google.clientId) },
    ...config.microsoft.accounts.map((a) => ({
      key: a.key,
      label: `${a.label}${a.key === config.microsoft.teamsAccount ? ' — Teams organiser' : ''}`,
      ok: microsoft.isConfigured(a.key),
      canConnect: Boolean(config.microsoft.clientId),
    })),
  ];
  res.send(page('Booking admin', `<h1>Calendar connections</h1>
  <p><small>Logins are stored in: ${esc(tokens.storageLabel())}</small><br><small>Mode: ${config.demoMode ? '<b>DEMO</b> (no real calendars are read or written)' : 'live'}</small></p>
  ${rows.map((r) => `<div class="card"><div><b>${esc(r.label)}</b><br>
    ${r.ok ? `<span class="ok">Connected</span> <small>${esc(tokens.email(r.key) || '')}</small>` : '<span class="no">Not connected</span>'}</div>
    ${r.canConnect ? `<a class="btn" href="/admin/connect/${r.key}?token=${t}">${r.ok ? 'Reconnect' : 'Connect'}</a>` : '<small>Client ID/secret missing in env</small>'}
  </div>`).join('')}
  <p><small>Redirect URIs to register:<br>Google: <code>${esc(config.publicUrl)}/admin/callback/google</code><br>
  Microsoft: <code>${esc(config.publicUrl)}/admin/callback/microsoft</code></small></p>
  <p><a href="/admin/test?token=${t}">Test: fetch busy times for the next 7 days →</a></p>
  <p><a href="/admin/test-email?token=${t}">Test: send me a booking notification e-mail →</a><br>
  <small>Notifications go to ${esc(config.host.notifyEmail || tokens.email(config.microsoft.teamsAccount) || '(connect Outlook first)')}.
  If this test fails, click Reconnect next to Outlook and allow "Send mail as you".</small></p>`));
});

router.get('/connect/:account', requireAdmin, (req, res) => {
  const { account } = req.params;
  const state = signState(account);
  if (account === 'google') return res.redirect(google.authUrl(state));
  if (microsoft.accountKeys().includes(account)) return res.redirect(microsoft.authUrl(account, state));
  res.status(404).send('Unknown account');
});

async function finish(res, account, fn) {
  try {
    const { email } = await fn();
    res.send(page('Connected', `<h1>Connected ✓</h1><p><b>${esc(account)}</b> is connected as <b>${esc(email || 'unknown')}</b>.</p>
    <p>The login has been saved to <code>${esc(tokens.storageLabel())}</code>.</p>
    <p><a href="/admin?token=${encodeURIComponent(config.adminToken)}">← Back to admin</a></p>`));
  } catch (e) {
    console.error(e);
    res.status(500).send(page('Error', `<h1>Connection failed</h1><pre>${esc(e.message)}</pre>`));
  }
}

router.get('/callback/google', (req, res) => {
  const st = verifyState(req.query.state);
  if (!st || st.a !== 'google') return res.status(400).send('Invalid or expired state');
  if (req.query.error) return res.status(400).send(page('Error', `<pre>${esc(req.query.error)}</pre>`));
  finish(res, 'google', () => google.exchangeCode(req.query.code));
});

router.get('/callback/microsoft', (req, res) => {
  const st = verifyState(req.query.state);
  if (!st || !microsoft.accountKeys().includes(st.a)) return res.status(400).send('Invalid or expired state');
  if (req.query.error) return res.status(400).send(page('Error', `<pre>${esc(req.query.error)}: ${esc(req.query.error_description)}</pre>`));
  finish(res, st.a, () => microsoft.exchangeCode(st.a, req.query.code));
});

router.get('/test', requireAdmin, async (req, res) => {
  const now = new Date();
  const until = new Date(now.getTime() + 7 * 86400e3);
  const out = {};
  const run = async (name, fn) => {
    try { out[name] = (await fn()).map((b) => `${b.start.toISOString()} → ${b.end.toISOString()}`); } catch (e) { out[name] = `ERROR: ${e.message}`; }
  };
  if (google.isConfigured()) await run('google', () => google.getBusy(now, until));
  for (const k of microsoft.accountKeys()) if (microsoft.isConfigured(k)) await run(k, () => microsoft.getBusy(k, now, until));
  res.type('application/json').send(JSON.stringify(out, null, 2));
});

router.get('/test-email', requireAdmin, async (req, res) => {
  const to = config.host.notifyEmail || tokens.email(config.microsoft.teamsAccount);
  const back = `<p><a href="/admin?token=${encodeURIComponent(req.query.token)}">← Back to admin</a></p>`;
  try {
    await microsoft.sendMail({
      to,
      subject: 'Test: booking notifications are working',
      html: '<p>This is a test from your booking page. You will get an e-mail like this whenever someone books, moves or cancels a meeting.</p>',
    });
    res.send(page('Test e-mail sent', `<h1>Test e-mail sent</h1><p class="ok">Sent to ${esc(to)}. Check your inbox.</p>${back}`));
  } catch (e) {
    res.status(502).send(page('Test e-mail failed', `<h1>Test e-mail failed</h1>
    <p class="no">The app isn't allowed to send e-mail yet.</p>
    <p>Go back, click <b>Reconnect</b> next to Outlook, sign in and accept the new permission ("Send mail as you").</p>
    <p><small>${esc(e.message)}</small></p>${back}`));
  }
});

module.exports = router;
