# Klar booking widget

A self-hosted, Calendly-style booking widget you embed on your website with one HTML snippet.

- Visitors pick a date, see open times in **their own time zone**, then enter **name** (required), **e-mail** (required) and an optional **message**.
- It checks your **Google Calendar** and **two Outlook / Microsoft 365 calendars**. Any time that clashes with an existing event (plus a 10-minute buffer) is never offered.
- Openings look **random and not too available**. They fall between **06:00 and 21:30 CET**, and each day keeps the same pattern, so refreshing the page doesn't reshuffle it.
- On booking, a **Microsoft Teams meeting** is created on your chosen Microsoft account and the visitor is invited to it. Microsoft sends them the invitation e-mail with the **Join link** and **Accept / Decline** buttons. When they accept, their reply shows up in your calendar.

```
your website ──<script src=embed.js>──► iframe /widget ──► /api/availability ─┬─► Google freeBusy
                                                        └─► /api/book ─────────┼─► Outlook #1 calendarView
                                                                               └─► Outlook #2 calendarView
                                                              creates Teams event + invite on TEAMS_ACCOUNT
```

## 1. Try it locally (demo mode, no accounts needed)

```bash
npm install
```

```bash
npm run demo
```

Open http://localhost:3000 to see the booking page. Demo mode uses fake busy times and doesn't send invitations.

## 2. Embed on your website

**Inline**, like Calendly's inline embed:

```html
<div class="klar-booking-inline" style="min-width:320px;height:700px;"></div>
<script src="https://booking-eight-beryl.vercel.app/embed.js" async></script>
```

**Popup button**:

```html
<a href="#" data-klar-booking-popup>Book a meeting</a>
<script src="https://booking-eight-beryl.vercel.app/embed.js" async></script>
```

Optional `data-` attributes work on either element: `data-primary="#C84911"`, `data-text`, `data-bg`, `data-name`, `data-email` (prefill) and `data-hide-details="1"`.
From your own JS you can call `KlarBooking.open()`. To react when someone books, listen for the event:
`window.addEventListener('klar-booking:booked', e => console.log(e.detail))`.
The booking page also works as a direct link: `https://booking-eight-beryl.vercel.app/`.

## 3. Deploy to Vercel

1. Put this folder in a GitHub repository.
2. In Vercel: **Add New… → Project → Import** that repository. Leave every build setting as it is; `vercel.json` handles them.
3. In the new project, open **Storage → Create → Upstash (Redis)**. Use the free plan and connect it to the project.
   This is where the app keeps your calendar logins, because Vercel's own disk is read-only.
4. Open **Settings → Environment Variables** and add the variables from `.env.example`. At minimum:
   `PUBLIC_URL` (e.g. `https://your-project.vercel.app`), `APP_SECRET`, `ADMIN_TOKEN`, `AVAILABILITY_SEED`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `TEAMS_ACCOUNT`
   and `EMBED_ALLOWED_ORIGINS`. Make `APP_SECRET`, `ADMIN_TOKEN` and `AVAILABILITY_SEED` long random strings.
5. **Deployments → Redeploy** so the variables take effect.
6. Later you can add a custom domain such as `book.klarbio.com` under **Settings → Domains**. If you do, update `PUBLIC_URL` and the redirect URIs below.

It also runs on any other Node host (`npm start`, or use the `Dockerfile`). There it stores logins in `DATA_DIR`, which must be on a persistent disk.

## 4. Connect Google Calendar (read-only free/busy)

1. Go to https://console.cloud.google.com, create a project and **enable "Google Calendar API"**.
2. Open **Google Auth Platform → Branding / Audience**. Choose User type *External* and add yourself.
   **Then click "Publish app".** While the app is in *Testing*, Google expires the refresh token after 7 days. An unverified app is fine for your own account; you just click through the warning once.
3. Open **Data access**. Add the scope `https://www.googleapis.com/auth/calendar.freebusy`.
4. Open **Clients → Create client → Web application**. Add the authorised redirect URI
   `https://book.klarbio.com/admin/callback/google`.
5. Put the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. Optional: to check more calendars than your main one, set `GOOGLE_CALENDAR_IDS=primary,other@group.calendar.google.com`.

## 5. Connect both Microsoft accounts (one app registration covers both)

1. Go to https://entra.microsoft.com → **App registrations → New registration**.
   - Supported account types: **"Accounts in any organizational directory and personal Microsoft accounts"**. This lets both accounts sign in, even if they're in different organisations.
   - Redirect URI: platform **Web**, `https://book.klarbio.com/admin/callback/microsoft`.
2. Open **Certificates & secrets → New client secret**. Copy the *Value* into `MS_CLIENT_SECRET` and the Application (client) ID into `MS_CLIENT_ID`.
   ⚠️ Client secrets expire (24 months at most). Put a reminder in your calendar.
3. Open **API permissions → Microsoft Graph → Delegated**. Add `User.Read`, `Calendars.ReadWrite`, `offline_access`, `openid` and `email`.
   If your organisation blocks user consent, an admin must click **Grant admin consent**.
4. Set `TEAMS_ACCOUNT=ms1` or `ms2`, whichever account should own the Teams meetings.
   It **must be a work/school Microsoft 365 account with a Teams licence**. Personal outlook.com accounts can't create Teams meetings through the API, but they work fine as the busy-check account.

## 6. Connect the accounts

Open `https://book.klarbio.com/admin?token=YOUR_ADMIN_TOKEN`. Click **Connect** for Google, Outlook 1 and Outlook 2, signing in to the right account each time.
Then click **Test** to see the busy times the app reads from each calendar.

If any calendar can't be read, the widget shows "temporarily unavailable" instead of possibly-wrong times. This is fail-safe: nobody can book over a meeting just because a calendar hiccupped.

## How the "random" availability works

For each day (in `HOST_TIMEZONE`):

1. Weekends are closed (`ALLOW_WEEKENDS=false`).
2. About 20% of days are fully booked (`FULLY_BOOKED_CHANCE`).
3. Other days get 1–3 open windows of 1–2.5 hours, placed anywhere between `DAY_START` (06:00) and `DAY_END` (21:30). A meeting must end by 21:30.
4. About 30% of slots inside those windows are dropped (`SLOT_DROP_CHANCE`), and there are at most `MAX_SLOTS_PER_DAY` (6).
5. Any slot that clashes with a real event in Google or either Outlook calendar (± `BUFFER_MINUTES`) is removed. So are slots less than `MIN_NOTICE_HOURS` (12) away or more than `HORIZON_DAYS` (30) ahead.

The pattern comes from `AVAILABILITY_SEED`, so it's stable. Change the seed to reshuffle it.
At booking time the server checks the slot again against fresh calendar data, and bookings are processed one at a time, so double-booking is prevented.

Outlook events marked *Free* or *Working elsewhere* don't block time. *Busy*, *Tentative* and *Out of office* do.

## Brand colours

The defaults are taken from klarbio.com:

| Token | Value | Used for |
|---|---|---|
| burnt orange | `#C84911` (hover `#A83C0E`) | buttons, selected date, links (same as "Book a discovery call") |
| logo orange | `#FF5E1A` | icons, "today" dot, required-field stars |
| ink | `#282828` | text |
| cream | `#FFF8F3` | side panel |
| fonts | Suranna for headings, Raleway for body, Almarai for labels | same as the site |

To change any of them, set the `THEME_*` variables in `.env`.

## Project layout

```
server.js                 Express app: widget, embed.js, API, admin
src/config.js             all settings (env vars)
src/availability.js       random slot generator + calendar conflict filter
src/providers/google.js   Google OAuth + freeBusy
src/providers/microsoft.js Microsoft OAuth, calendarView, Teams event creation
src/admin.js              /admin connect pages
src/tokens.js             login storage (Upstash Redis on Vercel, else DATA_DIR/tokens.json)
views/widget.html         the booking page template
public/widget.*           the booking UI's script and styles (vanilla JS, no build step)
api/index.js + vercel.json  Vercel entry point
public/embed.js           the snippet your website loads
test/                     node --test unit tests  (npm test)
```

## Limits worth knowing

- Outlook: only each account's **default calendar** is checked. Google: the IDs in `GOOGLE_CALENDAR_IDS`.
- The rate limits (8 bookings per IP per hour) are kept in memory. Run a single instance.
- Bookers can't cancel or reschedule from the widget. They decline the Teams invite, or reply to it, and you see that in Outlook.
