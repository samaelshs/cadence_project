# Setup: Supabase, Vercel and the phone

About 20 minutes, once. Nothing here needs a credit card.

## 1. Supabase project

1. [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**. Name: `cadence`. Region: **Central EU (Frankfurt)**. Save the database password in your password manager (the app doesn't need it).
2. **SQL Editor** → New query → paste the whole of [`supabase/migrations/0001_app_state.sql`](../supabase/migrations/0001_app_state.sql) → **Run**. Expect "Success. No rows returned".
3. No email setup needed. Supabase's built-in email sends the sign-in **link**, but only to members of your Supabase organization and only a few emails per hour. So sign in to Cadence with **the same email address as your Supabase account** (for a GitHub sign-up: your GitHub primary email, shown under Account → Preferences).
   *Optional, later:* with custom SMTP (e.g. Brevo's free tier or a Gmail app password, under Project Settings → Authentication → SMTP) you can edit the templates and add `{{ .Token }}` so the email also carries a typeable code.
4. **Project Settings → API keys**: copy the **Project URL** and the **Publishable key** (`sb_publishable_…`). Never use the `secret` / `service_role` key in the app.

## 2. Local `.env.local`

In the project folder, copy `.env.example` to `.env.local` and paste the two values:

```
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xxxx
```

`.env.local` is git-ignored. Restart `npm run dev`.

## 3. First sign-in: on the laptop

First, in Supabase, **Authentication → URL Configuration → Redirect URLs**: add `http://localhost:3000/**` (and `http://localhost:3001/**` if your dev server uses that port). Without it, the email link sends you to the Site URL instead of back to the laptop, and sign-in can't complete there.

Then sign in **on the laptop first**: that's where `seed/personal.json` lives, so your real data is uploaded to your account. (A device showing example data never uploads it.)

Then, in Supabase, **Authentication → Sign In / Providers → "Allow new users to sign up": off**. Your account keeps working; nobody else can create one on your deployment.

## 4. Vercel

1. [vercel.com/new](https://vercel.com/new) → import `cadence_project` from GitHub.
2. **Environment Variables**: add the same two `NEXT_PUBLIC_…` values.
3. Deploy. Production deploys from `main`; other branches get preview URLs.
4. In Supabase, **Authentication → URL Configuration**: set **Site URL** to the Vercel URL and add `https://<your-app>.vercel.app/**` under Redirect URLs.

## 5. Phone (Android, Chrome)

1. Open the Vercel URL in Chrome → menu ⋮ → **Install app** (or "Add to home screen").
2. In the app, tap "Sign in", enter your email, then open the email **on the phone** and tap the link. It opens in the installed app or in Chrome; either way works, because on Android the installed app shares Chrome's storage.
3. Your data downloads from the account.

Request the link and open it on the same device: the link only completes a sign-in started on that device (PKCE flow).

## 6. Reminders (push notifications)

1. **Supabase → SQL Editor**: run [`supabase/migrations/0002_push.sql`](../supabase/migrations/0002_push.sql).
2. **Supabase → Project Settings → API keys → Secret keys**: create/copy a secret key (`sb_secret_…`) and paste it into `.env.local` as `SUPABASE_SECRET_KEY=`. This key bypasses row-level security: it goes only in `.env.local` and Vercel, never in code or chat.
3. **Vercel → Settings → Environment Variables**: add all five new variables from `.env.local` (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`, `SUPABASE_SECRET_KEY`), then **redeploy** (env changes apply only to new deployments).
4. **Supabase → Database → Extensions**: enable `pg_cron` and `pg_net`.
5. Copy [`supabase/schedule.sql`](../supabase/schedule.sql) to `supabase/schedule.local.sql` (git-ignored), fill in your Vercel URL and the `CRON_SECRET` from `.env.local` **there**, paste it into the SQL Editor and run it. Never fill in `schedule.sql` itself: the repository is public.
6. **Supabase → SQL Editor**: run [`supabase/migrations/0005_tick_status.sql`](../supabase/migrations/0005_tick_status.sql). The account bar then shows "last checked 14:15" next to "reminders on", in amber if the job hasn't reached your account for over 35 minutes.
7. On the phone, in the installed app: **Turn on reminders** → allow → **send test**.

**Check the schedule is running.** A failing job looks like "succeeded" in `cron.job_run_details`: that only means the call was queued. The answer is in `net._http_response`:

```sql
select created, status_code, left(content::text, 120) as content
from net._http_response order by created desc limit 3;
```

`200` with `{"users":1,"sent":…}` every 15 minutes is right. `401` means the secret in the cron job and in Vercel differ. To compare them without showing either, check that the cron job's copy has `Bearer ` in front and the same length and fingerprint as yours:

```sql
select length(s) as len, left(encode(sha256(convert_to(s, 'utf8')), 'hex'), 12) as fingerprint
from (select substring(command from 'Bearer ([^'']+)''') as s from cron.job where jobname = 'cadence-tick') x;
```

```powershell
$s = Read-Host "Paste the secret"; $s.Length; ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-','').Substring(0,12).ToLower()
```

A `null` result means the `Authorization` header lacks `Bearer `. After changing `CRON_SECRET` in Vercel, redeploy production.

## 7. Optional: own email sender (Brevo SMTP)

Supabase's built-in email sends only about 2 emails an hour. With your own SMTP sender the limit is yours to set, and you can edit the email templates.

1. **Brevo** (free, 300 emails/day): create an account. Under **Senders, Domains & Dedicated IPs → Senders**, add and verify the address emails will come from.
2. **Brevo → SMTP & API → SMTP**: note the **SMTP server** (`smtp-relay.brevo.com`), **port** (`587`) and **login** (`…@smtp-brevo.com`), then **Generate a new SMTP key**. The key is shown only once: paste it straight into Supabase (next step), not into any file or chat.
3. **Supabase → Authentication → Emails → SMTP Settings**: enable custom SMTP. Fill in sender email (the verified address), sender name `Cadence`, host, port 587, username = the Brevo login, password = the SMTP key. Save.
4. **Supabase → Authentication → Rate Limits**: raise "emails sent per hour" (e.g. 30).
5. **Supabase → Authentication → Emails → Templates → Magic Link**: add a line such as `<p>Or enter this code in the app: <strong>{{ .Token }}</strong></p>`. The code lets you sign in inside the installed app, where tapping an email link opens Chrome instead.

The first emails may land in spam: mark one "not spam". If the SMTP key leaks, delete it in Brevo and generate a new one.

## 8. Google Calendar (read-only)

1. **Supabase → SQL Editor**: run [`supabase/migrations/0003_calendar.sql`](../supabase/migrations/0003_calendar.sql).
2. **Google Calendar** on a computer → ⚙ Settings → under "Settings for my calendars" pick the calendar with your classes → **Integrate calendar** → copy **Secret address in iCal format**. It's a password for reading that calendar: paste it only into Cadence (next step), never into chat or files. If it leaks, use "Reset" there.
3. **Cadence** (signed in) → Calendar panel → **Connect Google Calendar** → name + address → **Add calendar**. Repeat for other calendars (e.g. if classes are in a separate imported calendar).
4. Set **travel before and after events** (default 20 min).
5. In `seed/personal.json`, set the weekday capacity for class days back to a **free-day** value (e.g. Mon and Fri `2` → `4.5`): the calendar now takes the classes off. Keep the manual overrides you want to win.

The server refreshes feeds every hour (scheduled tick) and on "Refresh now".

## 9. Quick capture (Claude Haiku)

Costs real money per use (roughly €1 a month with heavy use). Two limits protect you: a spending limit at Anthropic, and a monthly cap in Cadence.

1. **Supabase → SQL Editor**: run [`supabase/migrations/0004_ai_usage.sql`](../supabase/migrations/0004_ai_usage.sql).
2. **[console.anthropic.com](https://console.anthropic.com)**: create an account (separate from your claude.ai subscription) and add a little credit (e.g. $5). Under **Settings → Limits**, set a monthly spend limit (e.g. $5).
3. **Console → API keys → Create key**, name it `cadence`. It's shown once: paste it straight into the env files below, never into chat or the repo.
4. **`.env.local`** (laptop) and **Vercel → Settings → Environment Variables** (then redeploy):
   - `ANTHROPIC_API_KEY` = the key
   - `CAPTURE_ALLOWED_EMAILS` = the email you sign in with (comma-separate several). Anyone else who signs in can't use capture, so they can't spend your credit.
   - `CAPTURE_MONTHLY_CAP_USD` = `2` (Cadence stops capture for the month at this amount; optional, default 2)
5. Sign in, and a **Tell Cadence…** box appears under the account bar. The small line under it shows this month's spend.

If the key leaks, delete it in the Anthropic Console and create a new one.

## 10. Daily snapshots and restore

Needs the reminder schedule from section 6 (the snapshots are taken by the same 15-minute job). Background: [ADR 0017](decisions/0017-snapshots.md).

1. **Supabase → SQL Editor**: run [`supabase/migrations/0006_state_snapshots.sql`](../supabase/migrations/0006_state_snapshots.sql). Expect "Success. No rows returned".
2. Deploy. From 03:00 your local time, the next tick takes the day's snapshot (within 15 minutes). The tick's response now includes `"snapshots":{"taken":…,"pruned":…}`, visible in `net._http_response`.
3. To check:

```sql
select id, day, kind, taken_at, rev, pg_size_pretty(length(state::text)::bigint) as size
from public.state_snapshots order by taken_at desc limit 5;
```

4. In the app: footer → **Your data** lists the snapshots, with download and restore. Restoring keeps the current data as a "before a restore" snapshot first, so a restore can be undone by restoring that one.

## 11. Phone blocker (MacroDroid)

Cadence tells MacroDroid when distracting apps are blocked; MacroDroid blocks them. Needs the schedule from section 6. Background: [ADR 0018](decisions/0018-phone-blocker.md). MacroDroid's menu names may differ a little between versions.

**Server**

1. **Supabase → SQL Editor**: run [`supabase/migrations/0007_phone_blocker.sql`](../supabase/migrations/0007_phone_blocker.sql). Expect "Success. No rows returned".
2. Deploy.

**Phone: receive the times**

3. In MacroDroid → **Variables**, create five **global Integer** variables, spelled exactly: `peakFrom`, `peakUntil`, `studyUntil`, `passUntil`, `sentAt`. A webhook only fills variables that already exist.
4. New macro **Cadence times**: trigger **Webhook (URL)** with the identifier `cadence`; as action, a toast such as `Cadence: times received`. Copy the full address it shows (`https://trigger.macrodroid.com/<device id>/cadence`, not the shortened one). It's a password: paste it only into Cadence, never into chat or files.
5. In Cadence on the phone, signed in: **Phone blocker** (last panel) → paste the address → **Save** → **Send test**. The toast appears, and `sentAt` has a value under Variables. While the blocker is off, a test sends zeros.

**Phone: block**

6. New macro **Cadence block**: trigger **Application launched**, and pick TikTok and the games. Add the conditions (as constraints, or an *If* around the actions), comparing with the current time in **seconds** (magic text `{system_time}`; check with a toast that it has 10 digits, as `sentAt` does):
   - `{system_time}` ≥ `passUntil`, **and**
   - either (`{system_time}` ≥ `peakFrom` and `{system_time}` < `peakUntil`), or `{system_time}` < `studyUntil`.
7. Its action: **open website** `https://<your-app>.vercel.app/?blocked=open`. Cadence then shows until when it's blocked, the next action, and "Ignore block".
8. Android settings for MacroDroid, so it keeps working in the background: battery **no restrictions**, **autostart** on, and (Xiaomi) **display pop-up windows while running in the background** on.
9. In Cadence: tick **Block apps on my phone**.

An app already open when a block starts isn't closed by this macro, only the next launch is. To cover that, add a second trigger to **Cadence block** (e.g. a regular interval) with a condition on the foreground app.

To check what the server last sent, without showing the address:

```sql
select enabled, last_plan, last_sent_at, last_error from public.phone_blocker;
```

If the address leaks, get a new one in MacroDroid and save it under **change**.

### Leave alarm

Rings the phone's Clock app 10 minutes before you have to leave. It uses the same webhook address as above (steps 1 to 5), and works with app blocking off. Background: [ADR 0022](decisions/0022-leave-alarm.md). Menu names may differ between versions of MacroDroid and the Clock app.

1. In MacroDroid → **Variables**, create six more **global** variables, spelled exactly:
   - **Integer**: `leaveRingAt`, `leaveHour`, `leaveMinute`, `leaveInMinutes`, `leaveHandled`
   - **String**: `leaveLabel`
2. New macro **Cadence leave alarm**: trigger **Webhook (URL)** with the identifier `cadence-leave`. Its address doesn't have to be pasted anywhere: Cadence works it out from the saved one.
3. Add the *action* **If Clause** (under Conditions/Loops, not under Constraints) with both conditions as **Compare Values** (**and**):
   - `leaveRingAt` is **not equal** to `leaveHandled`: Cadence repeats each ring every 15 minutes, and this skips the repeats.
   - `{system_time}` < `leaveRingAt`: without it, a late message would set an alarm for tomorrow.
4. Inside the If, in this order:
   - **Set variable** `leaveInMinutes` to the expression `({v=leaveRingAt} - {system_time}) / 60`. Cadence sends this value too, but it would be out of date if the message arrives late.
   - **Set alarm** in the Clock app: one-off, **relative**, `leaveInMinutes` in the minutes field, name `{v=leaveLabel}`. The fixed-time option didn't accept variables when this was set up; if yours does, `leaveHour` and `leaveMinute` work as well.
   - **Set variable** `leaveHandled` to `leaveRingAt`.
5. In the Clock app, set **snooze** to 5 minutes, and check the alarm volume.
6. After deploying, in Cadence: **Phone blocker** → **Test alarm**, then lock the phone. It should ring about 3 minutes later, until dismissed. The test alarm is named "Leave at …" with a time 10 minutes after the ring.
7. Tick **Ring when it's time to leave**. Appointments with travel time now ring by themselves. For anything else: **Calendar** → **Leave alarms** → tick the event.

If an event is moved or renamed in Google Calendar, its tick is lost: the list says so, tick the new one. The travel time for ticked events is under **calendar settings**.

Known limits:

- Something added or ticked less than about 15 minutes before its ring may be missed.
- An appointment cancelled or moved after its alarm was set (up to an hour before) still rings once at the old time.
- Two rings less than 15 minutes apart: the second may be missed.
- The phone needs internet at some point in the hour before the ring, not at the ring itself.
- After a **Test alarm**, an alarm that was already set may be set a second time.

## 12. Bathroom routine: QR code or NFC tag

Opens the bathroom steps at the top of Cadence. Background: [ADR 0019](decisions/0019-bathroom-routine.md).

1. Make a **static** QR code for `https://<your-app>.vercel.app/?routine=bathroom` (not a "dynamic" one, which goes through someone else's server and can expire). In Chrome on a computer: open the address → **⋮ → Cast, save and share → Create QR code**. The address contains nothing private.
2. Print it at about 4 cm or larger, protect it from water, and put it where you stand first.
3. Scan it with the phone's camera, signed in to Cadence. The first time, tap **Set up**.

**NFC tag instead**: write the same address to a tag as a URL (e.g. with the app NFC Tools). Android reads tags only with the screen on and unlocked.

If it opens in a Chrome tab and you'd rather have the installed app: Android settings → Apps → Cadence → **Open by default** → allow supported links. Menu names differ between phones.
