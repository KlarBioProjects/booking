'use strict';
const fs = require('fs');
const path = require('path');

// Load .env if present (Node >= 20.12 has a built-in loader; no dotenv needed).
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const env = process.env;
const str = (k, d = '') => (env[k] !== undefined && env[k] !== '' ? env[k] : d);
const num = (k, d) => (env[k] !== undefined && env[k] !== '' ? Number(env[k]) : d);
const bool = (k, d) => (env[k] === undefined || env[k] === '' ? d : /^(1|true|yes|on)$/i.test(env[k]));
const list = (k, d) => str(k, d).split(',').map((s) => s.trim()).filter(Boolean);

const port = num('PORT', 3000);

const config = {
  port,
  publicUrl: str('PUBLIC_URL', `http://localhost:${port}`).replace(/\/$/, ''),
  demoMode: bool('DEMO_MODE', false),
  adminToken: str('ADMIN_TOKEN'),
  // Used to sign OAuth state and to seed the "random" availability pattern.
  appSecret: str('APP_SECRET', 'change-me-in-production'),
  dataDir: str('DATA_DIR', path.join(__dirname, '..', 'data')),

  host: {
    name: str('HOST_NAME', 'KlarBio'),
    meetingTitle: str('MEETING_TITLE', 'Discovery call'),
    description: str('MEETING_DESCRIPTION', 'A short call on Microsoft Teams.'),
    avatarUrl: str('HOST_AVATAR_URL'),
  },

  availability: {
    timezone: str('HOST_TIMEZONE', 'Europe/Stockholm'), // CET/CEST
    timezoneLabel: str('HOST_TIMEZONE_LABEL', 'CET'),
    dayStart: str('DAY_START', '06:00'),
    dayEnd: str('DAY_END', '21:30'), // last meeting must END by this time
    meetingMinutes: num('MEETING_MINUTES', 30),
    slotStepMinutes: num('SLOT_STEP_MINUTES', 30),
    bufferMinutes: num('BUFFER_MINUTES', 10), // gap kept around existing events
    minNoticeHours: num('MIN_NOTICE_HOURS', 12),
    horizonDays: num('HORIZON_DAYS', 30),
    allowWeekends: bool('ALLOW_WEEKENDS', false),
    // "Look busy" knobs — see README.
    fullyBookedChance: num('FULLY_BOOKED_CHANCE', 0.2),
    slotDropChance: num('SLOT_DROP_CHANCE', 0.3),
    maxSlotsPerDay: num('MAX_SLOTS_PER_DAY', 6),
    seed: str('AVAILABILITY_SEED', str('APP_SECRET', 'seed')),
  },

  google: {
    clientId: str('GOOGLE_CLIENT_ID'),
    clientSecret: str('GOOGLE_CLIENT_SECRET'),
    refreshToken: str('GOOGLE_REFRESH_TOKEN'),
    calendarIds: list('GOOGLE_CALENDAR_IDS', 'primary'),
  },

  microsoft: {
    clientId: str('MS_CLIENT_ID'),
    clientSecret: str('MS_CLIENT_SECRET'),
    tenant: str('MS_TENANT', 'common'),
    // MS_ACCOUNTS: how many Outlook accounts to use (1 or 2).
    accounts: [
      { key: 'ms1', label: str('MS1_LABEL', 'Outlook'), refreshToken: str('MS1_REFRESH_TOKEN') },
      { key: 'ms2', label: str('MS2_LABEL', 'Outlook account 2'), refreshToken: str('MS2_REFRESH_TOKEN') },
    ].slice(0, Math.min(2, Math.max(1, num('MS_ACCOUNTS', 1)))),
    // Which Microsoft account organises the Teams meeting (ms1 or ms2).
    teamsAccount: str('TEAMS_ACCOUNT', 'ms1'),
  },

  // Brand colours & fonts, taken from klarbio.com.
  theme: {
    primary: str('THEME_PRIMARY', '#C84911'),        // KlarBio CTA burnt orange
    primaryHover: str('THEME_PRIMARY_HOVER', '#A83C0E'),
    primaryText: str('THEME_PRIMARY_TEXT', '#FFFFFF'),
    accent: str('THEME_ACCENT', '#FF5E1A'),          // logo orange
    background: str('THEME_BACKGROUND', '#FFFFFF'),
    surface: str('THEME_SURFACE', '#FFF8F3'),        // warm cream
    text: str('THEME_TEXT', '#282828'),
    muted: str('THEME_MUTED', '#575955'),
    border: str('THEME_BORDER', '#EBDDD2'),
    font: str('THEME_FONT', "'Raleway', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif"),
    fontHeading: str('THEME_FONT_HEADING', "'Suranna', Georgia, serif"),
    fontLabel: str('THEME_FONT_LABEL', "'Almarai', 'Raleway', system-ui, sans-serif"),
    radius: str('THEME_RADIUS', '12px'),
    buttonRadius: str('THEME_BUTTON_RADIUS', '4px'),
  },

  // Sites allowed to embed the widget in an iframe (CSP frame-ancestors). "*" = any.
  embedAllowedOrigins: list('EMBED_ALLOWED_ORIGINS', '*'),
};

module.exports = config;
