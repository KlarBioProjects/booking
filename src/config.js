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
  // Signs OAuth state and booking links; also the fallback availability seed.
  appSecret: str('APP_SECRET', 'change-me-in-production'),
  dataDir: str('DATA_DIR', path.join(__dirname, '..', 'data')),

  host: {
    name: str('HOST_NAME', 'KlarBio'),
    meetingTitle: str('MEETING_TITLE', 'Discovery call'),
    description: str('MEETING_DESCRIPTION'), // optional text under the meeting details
    avatarUrl: str('HOST_AVATAR_URL'),
    // Where booking notifications go. Defaults to the connected Outlook account's address.
    notifyEmail: str('NOTIFY_EMAIL'),
  },

  // The /contact page: a short contact form before the calendar.
  contactForm: {
    companyTypes: list('CONTACT_COMPANY_TYPES', 'TechBio / AI x Bio,Life science tools,HealthTech / MedTech,Biotech or pharma,Deep tech,Investor,Other'),
    sources: list('CONTACT_SOURCES', 'LinkedIn,Search engine,Referral or word of mouth,Event or conference,KlarBio blog or ebook,Other'),
    privacyUrl: str('PRIVACY_URL', 'https://klarbio.com/privacy-policy/'),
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
    // Realistic availability — see README.
    workStart: str('WORK_START', '09:00'),
    workEnd: str('WORK_END', '17:00'),
    workHoursWeight: num('WORK_HOURS_WEIGHT', 0.75), // share of open windows inside working hours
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
    // One Outlook / Microsoft 365 account: its calendar is checked for busy
    // times and it organises the Teams meetings.
    accounts: [{ key: 'ms1', label: str('MS1_LABEL', 'Outlook'), refreshToken: str('MS1_REFRESH_TOKEN') }],
    teamsAccount: 'ms1',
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
