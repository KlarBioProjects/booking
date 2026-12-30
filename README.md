# Klar booking widget

A self-hosted, Calendly-style booking widget for [klarbio.com](https://klarbio.com). You embed it on any website with one HTML snippet.

![The booking page: a month calendar with open days highlighted, and the open times for the chosen day](docs/booking-page.png)

- **Visitors** pick a date and see open times in **their own time zone**. They then enter their **name**, **e-mail** and an optional **message**.
- **Real calendars:** it checks **Google Calendar** and **Outlook / Microsoft 365**. A time that clashes with an existing event, including a 10-minute buffer, is never offered.
- **Realistic availability:** it doesn't show a wide-open calendar. It offers a believable handful of times, mostly within working hours (09:00–17:00 CET), and occasionally early or late (06:00–21:30).
- **Teams invitation:** booking creates a **Microsoft Teams meeting** and invites the visitor. Microsoft e-mails them the invitation with the **Join** link and **Accept / Decline** buttons.
- **You get told:** you get an e-mail whenever someone books, reschedules or cancels. It includes their name, e-mail address and message. Replying goes straight to the guest.
- **Reschedule or cancel:** the invitation and the confirmation screen include a private link. Visitors can use it to move the meeting to another open time or cancel it. Microsoft then sends them the updated invitation or a cancellation.

```
your website ──<script src=embed.js>──► iframe ──► /api/availability ──┬─► Google Calendar (free/busy)
                                                 /api/book             └─► Outlook calendar
                                                 /api/reschedule, /api/cancel
                                                        └─► creates / moves / cancels the Teams meeting
```

## Try it locally (demo mode, no accounts needed)

```bash
npm install
```

```bash
npm run demo
```

Open http://localhost:3000. Demo mode uses fake busy times and sends no invitations, but the whole flow works, including reschedule and cancel.

```bash
npm test
```

## Embed it on a website

**Inline**, like Calendly's inline embed:

```html
<div class="klar-booking-inline" style="min-width:320px;height:700px;"></div>
<script src="https://booking-eight-beryl.vercel.app/embed.js" async></script>
```

**Popup** from any button or link:

```html
<a href="#" data-klar-booking-popup>Book a meeting</a>
<script src="https://booking-eight-beryl.vercel.app/embed.js" async></script>
```

In Elementor you can add `data-klar-booking-popup|true` as a custom attribute on a Button widget.

**With a contact form first:** add `data-flow="contact"` to either snippet. Visitors then fill in their details (company, role, what they want to talk about, and a consent tick) before choosing a time. The same page is at https://booking.klarbio.com/contact. The extra answers appear in the meeting invite and in your notification e-mail. To change the drop-down choices, set `CONTACT_COMPANY_TYPES` and `CONTACT_SOURCES` (comma-separated).

```html
<div class="klar-booking-inline" data-flow="contact" style="min-width:320px;height:900px;"></div>
<script src="https://booking.klarbio.com/embed.js" async></script>
```

- **Optional attributes** work on either element: `data-primary="#C84911"`, `data-text`, `data-bg`, `data-name`, `data-email` (prefill) and `data-hide-details="1"`.
- **From your own JS:** call `KlarBooking.open()`. To react to bookings, listen with `window.addEventListener('klar-booking:booked', e => console.log(e.detail))`.
- **Direct link:** the booking page also works on its own at https://booking-eight-beryl.vercel.app/.

## How realistic availability works

For each day, in Stockholm time:

1. **Weekends are closed.**
2. **About 20% of weekdays are fully booked** (`FULLY_BOOKED_CHANCE`).
3. **Other days get 1–3 open windows** of 1–2.5 hours.
   - About 75% of windows fall inside working hours, `WORK_START`–`WORK_END` (09:00–17:00), set by `WORK_HOURS_WEIGHT`.
   - The rest can be anywhere from `DAY_START` (06:00) to `DAY_END` (21:30).
4. **About 30% of the slots in those windows are dropped** (`SLOT_DROP_CHANCE`), and a day shows at most `MAX_SLOTS_PER_DAY` (6).
5. **Clashes and timing:** any slot that clashes with a real event (± `BUFFER_MINUTES`) is removed. So are slots less than `MIN_NOTICE_HOURS` (12) away or more than `HORIZON_DAYS` (30) ahead.

**Change it on the admin page.** The **Availability** section of `/admin` lets you set:

- which weekdays are open;
- days that should always show some times, never "fully booked";
- how busy you look: *Very busy*, *Somewhat busy* or *Fairly open*;
- closed dates, such as holidays and vacations.

A 4-week preview shows what visitors will see. Changes take effect within a minute, with no redeploy. They're stored in Upstash Redis, next to the logins.

The pattern comes from `AVAILABILITY_SEED`, so it's stable: refreshing the page never reshuffles it. Change the seed to get a new pattern.

Safety rules:

- **Fresh check at booking time:** the server checks the slot again against fresh calendar data, and handles bookings one at a time, so two people can't take the same slot.
- **Fail-safe:** if a calendar can't be read, the widget shows "temporarily unavailable" rather than possibly wrong times.
- **What blocks time:** Outlook events marked *Busy*, *Tentative* or *Out of office* block time. *Free* and *Working elsewhere* don't.

## How reschedule and cancel work

**No database:** each booking gets a random ID, stored as a hidden property on the Outlook event itself.

**The manage link:** the visitor gets a link (`/?manage=<id>.<signature>`), signed with `APP_SECRET`. A guessed or edited link is rejected.

**Using it:**

- **Reschedule:** the visitor picks a new time from the same availability. The event is moved, and Microsoft sends the updated invitation. The Teams join link stays the same.
- **Cancel:** the event is cancelled and Microsoft sends the cancellation.
- **Limit:** a meeting can't be changed once it has started.

Guests can also act from the invitation in their own calendar:

- **Decline:** the slot opens up again on the booking page. Microsoft tells you about the decline.
- **Propose new time** (in Outlook): you get the proposal and accept or reject it in your own Outlook.

## Deploy to Vercel

1. **Import the repository:** in Vercel, choose **Add New… → Project → Import**. Leave the build settings alone; `vercel.json` handles them.
2. **Add storage:** open **Storage → Create → Upstash (Redis)**, choose the free plan and connect it to the project. This is where the app keeps the calendar logins, because Vercel's own disk is read-only.
3. **Set environment variables:** open **Settings → Environment Variables** and add the variables from `.env.example`. At minimum, set:
   - **Addresses and secrets:**
     - `PUBLIC_URL`, for example `https://your-project.vercel.app`.
     - `APP_SECRET`, `ADMIN_TOKEN` and `AVAILABILITY_SEED`, each a long random string, for example from `openssl rand -hex 32`.
   - **Google and Microsoft apps:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`.
   - **Allowed sites:** `EMBED_ALLOWED_ORIGINS`, for example `https://klarbio.com,https://www.klarbio.com`.
4. **Redeploy:** use **Deployments → Redeploy** so the variables take effect. After that, each push to `main` deploys automatically.

It also runs on any other Node 20+ host with `npm start`. There it stores logins in `DATA_DIR`, which must be on a persistent disk.

### Connect Google Calendar (read-only free/busy)

1. Go to https://console.cloud.google.com, create a project and **enable the Google Calendar API**.
2. Open **Google Auth Platform → Audience**. Choose *External*, then **Publish app**.
   - While the app is in *Testing*, Google expires the login after 7 days.
   - An unverified app is fine for your own account; you just click through the warning once.
3. Open **Data access** and add the scope `https://www.googleapis.com/auth/calendar.freebusy`.
4. Open **Clients → Create client → Web application**. Add the redirect URI `<PUBLIC_URL>/admin/callback/google`.
5. Put the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. **Optional:** to check calendars other than your main one, set `GOOGLE_CALENDAR_IDS=primary,other@group.calendar.google.com`.

### Connect Microsoft 365 (busy times and Teams meetings)

1. Go to https://entra.microsoft.com → **App registrations → New registration**.
   - **Supported account types:** "Accounts in any organizational directory and personal Microsoft accounts".
   - **Redirect URI:** platform **Web**, `<PUBLIC_URL>/admin/callback/microsoft`.
2. Open **Certificates & secrets → New client secret**.
   - Copy the *Value* into `MS_CLIENT_SECRET`, and the Application (client) ID into `MS_CLIENT_ID`.
   - Secrets expire (after 24 months at most), so put a reminder in your calendar.
3. Open **API permissions → Microsoft Graph → Delegated** and add `User.Read`, `Calendars.ReadWrite`, `Mail.Send`, `offline_access`, `openid` and `email`. `Mail.Send` is only used to e-mail you booking notifications.

The account must be a work or school Microsoft 365 account with a Teams licence. Personal outlook.com accounts can't create Teams meetings through the API.

### Sign in

1. Open `<PUBLIC_URL>/admin?token=<ADMIN_TOKEN>`.
2. Click **Connect** for Google and for Outlook, and sign in.
3. Click **Test** to see the busy times the app can read, and send yourself a test notification e-mail.

Notifications go to the connected Outlook address. To send them somewhere else, set `NOTIFY_EMAIL`.

## Brand colours

The defaults match klarbio.com. Override any of them with the `THEME_*` variables.

| Token | Value | Used for |
|---|---|---|
| burnt orange | `#C84911` (hover `#A83C0E`) | buttons, selected date, links |
| logo orange | `#FF5E1A` | icons, "today" dot, required-field stars |
| ink | `#282828` | text |
| cream | `#FFF8F3` | side panel |
| fonts | Suranna (headings), Raleway (body), Almarai (labels) | same as the site |

## Project layout

```
server.js                   Express app: booking page, embed.js, API, admin
src/config.js               all settings (environment variables)
src/settings.js             availability settings changed on /admin
src/store.js                JSON storage (Upstash Redis on Vercel, else DATA_DIR)
src/availability.js         realistic availability + calendar conflict filter
src/bookings.js             create / find / reschedule / cancel, signed manage links
src/providers/google.js     Google sign-in + free/busy
src/providers/microsoft.js  Microsoft sign-in, calendar, Teams meetings
src/admin.js                /admin connect pages
src/tokens.js               calendar logins (stored via src/store.js)
views/widget.html           the booking page template
public/widget.js, .css      the booking UI (vanilla JS, no build step)
public/embed.js             the snippet websites load
api/index.js, vercel.json   Vercel entry point
test/                       unit tests and a demo-mode end-to-end test (npm test)
```

## Limits worth knowing

- **Calendars checked:** in Outlook, only the account's default calendar. In Google, the calendars listed in `GOOGLE_CALENDAR_IDS`.
- **Rate limits** (for example, 8 bookings per visitor per hour) are kept in memory per server instance. That's enough to stop casual abuse, but they aren't a hard guarantee on Vercel.

## How I built this with Claude

I built this with [Claude Code](https://claude.com/claude-code), Anthropic's coding agent, in a series of conversations. My part was knowing what I wanted, making decisions and testing it; Claude wrote the code. Roughly, it went like this:

1. **The brief.** I described the outcome in plain language:
   - a Calendly-like widget I could embed on klarbio.com
   - availability read from my Google and Outlook calendars
   - times that don't look too available, between 06:00 and 21:30 CET
   - a Teams invite for the visitor
   - colours that match the site

   Claude read klarbio.com to get the brand colours and fonts. It then wrote the server, the booking UI, the embed script and tests, and ran it in demo mode to show me screenshots.
2. **Picking a host.** A friend had a booking page on Vercel, so Claude looked at how theirs worked and set this up the same way. It suggested Upstash Redis for storing the calendar logins, because Vercel's disk is read-only.
3. **The fiddly part was accounts, not code.** Creating the Google Cloud and Microsoft Entra apps, publishing the Google consent screen and adding environment variables in Vercel took the most back-and-forth. Claude walked me through each screen, and when I got stuck it read the error messages and told me what to fix.
4. **Testing for real.** I booked a test meeting, checked that the Teams invite arrived and that events in my calendars blocked those times. Then I asked for changes: more openings in normal working hours, and a way for people to reschedule or cancel.
5. **Keeping it safe.** I never pasted secrets into the chat. Keys went into Vercel directly or through secure forms. The repository holds no credentials.

What I took away: describe the outcome and the constraints, let it build a working version you can click through early, and test with real accounts as soon as you can.

## Licence

MIT. You are welcome to copy and adapt this for your own booking page; see [LICENSE](LICENSE). The KlarBio name, logo and brand colours are not part of that licence, so please swap them for your own.
