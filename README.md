# Cadence

A personal task **dispatcher**: instead of showing a long list and leaving the choosing to you, it answers one question — *what is the next concrete action right now?* — given deadlines, progress, energy level and time of day.

Built for an AuDHD brain: deterministic rules you can inspect, a fixed visual layout, tiny first actions to beat initiation friction, and explicit pacing so distant deadlines don't vanish until they're a crisis.

> **Status:** v0.1 in progress. Engine, main screen, offline-first sync, installable PWA, push reminders, in-app task editing, hydration tracking, Google Calendar sync and reports are built. See the [roadmap](#roadmap).

## What it does

- **Now card** — one suggested step, its *first physical action*, and the reasons it was picked. A drawer holds 4 varied backups.
- **Typed deadlines** — `official`, `hard`, `soft`, `personal`. The earliest one drives pacing.
- **Slack, not due dates** — "6 days of slack" instead of "due in 4 weeks". Computed earliest-deadline-first over *all* obligations sharing one pool of capacity.
- **Pace lines and sibling groups** — parallel workstreams (e.g. four study guides) are paced against capacity and against each other, so none quietly falls behind.
- **Energy windows** — the day is split into windows (pre-activation, peak, dip, …) that allow or prefer certain load classes. Heavy work is never suggested before medication takes effect.
- **"Can't now"** — say why (resource down, low energy, short on time, not this one, nothing from this track) and the suggestions change for that reason.
- **Choose a task yourself** — the suggestion is advice, not a gate: any open task can be started by hand, by track, including parts planned to start later. Parts aren't *suggested* before their start date.
- **Wait-time companions** — a step with idle time (e.g. a 40-minute `terraform apply`) gets a short task suggested for the gap.
- **Filler pool** — no-deadline micro chores, kept out of the ranking, offered only when there's a gap.
- **Focus blocks with an exit ritual** — a timer with a visible end time, then a breadcrumb ("where I stopped, what's next") shown the next time. Long blocks are followed by an enforced break.
- **Track rail, checklist, waiting-on** — every track always visible in a fixed order, with one overall percentage, a colour for pace only, and "Nd ago" highlighted when a track is left past its weekly goal. Work split into parts counts **finished parts only**, never hours logged; hours are a projection for time left, pace and spare hours ([ADR 0020](docs/decisions/0020-progress-by-parts.md)); tap a tile to see each part's progress, status, deadline and steps; a daily routine checklist; things owed by others with chase-by dates.
- **Push reminders** — every 15 minutes the server runs the same rules on the synced state. **One silent summary card** shows the current window, the next step and what's open, and updates in place. Pings are only for what is time-critical: leaving for an appointment, strict medication, timed to-dos, a block running over (hyperfocus guard), hard deadlines, a 20:00 evening check, the start of a focus window, water. At most one sound at a time, never during quiet hours ([ADR 0004](docs/decisions/0004-reminders.md), [ADR 0021](docs/decisions/0021-summary-card.md)). The account bar shows when the server last checked, in amber if the job has stopped. Notifications close by themselves once dealt with on that device (glass logged, dose taken, block closed).
- **Medication** — doses with their own rules: those marked "must be taken on time" get a reminder that repeats until you tap **Taken** (right on the notification), the others are in the evening check if not logged, weekly doses are on the summary card the day before, optional ones are only logged, the time each dose was taken, and the last 7 days at a glance ([ADR 0012](docs/decisions/0012-medication.md)).
- **Dated to-dos** — one-off things for a day ("call the nutritionist Monday"): on the Now screen with overdue ones highlighted, a push at their time, or a count on the summary card without one ([ADR 0011](docs/decisions/0011-todos.md)).
- **Quick capture** — "Tell Cadence…": type or dictate a note ("Karipidou moved me to Thursday 18:00, bring the food diary", "DS project due Jan 20, ~10 h"), Claude Haiku 5.5 proposes changes, you tick and apply; nothing changes without your confirmation. Also answers "what now, and why?". Allow-listed accounts only, with a monthly spending cap ([ADR 0010](docs/decisions/0010-quick-capture.md)).
- **Weekly review** — a "review" tab per Monday–Sunday week: a 20-minute career planner check-in first, then hours logged, what you worked on and how far it moved, what has a deadline close but got no time, long-term work left untouched, and the week's tallies (per day, days over the limit, longest streak). Shown as ready on the summary card on Sunday from 16:00; read-only ([ADR 0015](docs/decisions/0015-weekly-review.md)).
- **App feedback** — start a Verse note with "feedback:" and it goes word for word to a separate feedback list, with no Claude call; Verse also files notes about the app there when you say it naturally. "Copy open" copies the open notes as a list.
- **Appointments** — saved doctor profiles (length, travel, standing prep); check the dates a doctor offers against your calendar, energy windows, plan capacity, nearby deadlines and timed routines, and compare several side by side; book with one tap into Google Calendar (pre-filled link, no Google login); a line in the evening check the day before and a "leave now" nudge timed from travel; prep checklist and notes; "how did it go?" afterwards with a shortcut to book the next one ([ADR 0009](docs/decisions/0009-appointments.md)).
- **Reports** — routines over 14 days (daily % chart, per-routine grid, skip alerts such as "missed 3 days in a row"), progress per obligation (parts finished, hours left, hours behind pace) with semester and deadline filters (**Copy summary** puts it on the clipboard as Markdown, without health tracks), focus time per track against your usual week, water per day against the target ([ADR 0008](docs/decisions/0008-reports.md)).
- **Calendar-aware capacity** — classes and appointments from Google Calendar (secret iCal address, read hourly) shrink each day's capacity by the busy share of its focus windows, including travel time; the whole plan, pacing and reminders adjust ([ADR 0007](docs/decisions/0007-calendar.md)).
- **Tallies** — one-tap counters for habits to keep an eye on (e.g. energy drinks, sugary food), defined in the app, each with an optional daily limit and an optional "N days in a row" streak. Going past either shows in amber in a small panel under Water, never as a push; undo removes today's latest tap. 14-day chart in Reports; an Android shortcut opens the panel ([ADR 0016](docs/decisions/0016-tallies.md)).
- **Hydration** — a nudge every N minutes while awake (silent during a focus block), answered from the notification itself: "Drank 250 ml" or "Skip", recorded without opening the app. The water day runs 02:00–02:00 ([ADR 0006](docs/decisions/0006-hydration.md)).
- **Phone blocker** — tells MacroDroid on your Android phone when to block the apps you chose there (TikTok, games): peak 1, focus blocks and their breaks. Two 90-minute passes a week, and days off planned ahead. Off by default ([ADR 0018](docs/decisions/0018-phone-blocker.md)).
- **Leave alarm** — your Android phone's Clock app rings 10 minutes before you have to leave, for appointments with travel time and for calendar events you tick one by one. Sent through MacroDroid, times only. Off by default ([ADR 0022](docs/decisions/0022-leave-alarm.md)).
- **Bathroom routine** — a QR code on the wall opens a few big one-tap steps (some optional), with a one-line preview of the first task of the day; editable in the app, and one line in the checklist ([ADR 0019](docs/decisions/0019-bathroom-routine.md)).
- **Data safety** — the server keeps a daily snapshot of your data for 30 days; restore one from **Your data** in the footer (your current data is kept as a snapshot first), or download your data or any snapshot as JSON ([ADR 0017](docs/decisions/0017-snapshots.md)).
- **Offline-first sync** — works without a connection; changes from the laptop and phone merge by replaying actions ([ADR 0003](docs/decisions/0003-sync.md)). Installable on Android as an app.

## Stack

| Layer | Choice |
|---|---|
| App | Next.js 16 + React 19 + TypeScript, installable as a PWA |
| Styling | Tailwind CSS 4 |
| Data | Supabase (Postgres + auth + row-level security) |
| Hosting | Vercel |
| Push | Web Push + [ntfy](https://ntfy.sh) |
| Tests | Vitest |

Why these: [docs/decisions/0001-architecture.md](docs/decisions/0001-architecture.md).

## Project layout

```
src/domain/      domain types — the shape of everything
src/engine/      pure prioritization engine (no I/O): time, slack, pacing, dispatch
src/data/        app state, actions + reducer (pure), sync engine, reminder rules, device storage, Supabase adapter
src/server/      server-only: admin client, web push
src/app/api/     tick (scheduled reminders), push test
src/components/  UI: Now card, drawer, active session, track rail, panels
supabase/        migrations (state document, push subscriptions) and the 15-minute schedule
scripts/         icon generator
docs/            decisions (ADRs), domain model, learning log
seed/            example seed data (personal seed files are git-ignored)
```

## Running it

```bash
npm install
npm test          # engine tests
npm run dev       # app at http://localhost:3000
```

The app loads `seed/personal.json` if it exists (git-ignored), otherwise `seed/example.json`. The seed is a starting point: once you add or edit a task in the app (**Plan**), the app owns it and later seed changes leave it alone ([ADR 0005](docs/decisions/0005-editing.md)). Without Supabase keys it runs local-only. To sync across devices and deploy, follow [docs/setup.md](docs/setup.md).

## Documentation

- [Domain model](docs/domain-model.md) — entities and why each exists
- [Setup](docs/setup.md) — Supabase, Vercel, installing on the phone
- [Decisions](docs/decisions/) — architecture decision records
- [Learning log](docs/learning-log.md) — what was built, and the concepts behind it

## Roadmap

- **v0.1** — engine ✅, Now card + drawer ✅, can't-now ✅, focus blocks + breaks ✅, filler pool ✅, daily checklist ✅, waiting-on ✅, sync ✅, installable PWA ✅, push reminders ✅, add/edit tasks in the app ✅
- **v0.2** — hydration nudges + water log ✅, Google Calendar sync (read-only) ✅, reports ✅ (academic filters, routine grid, skip alerts)
- **v0.3** — doctor appointments ✅, quick capture with Claude Haiku ✅, dated to-dos ✅, medication ✅, Claude connector (MCP) later, then launch sequences (files, Spotify, timed blocks) and exit breadcrumbs
- **v0.4** — Alexa announcements, Android hyperfocus guard

## Privacy

This repository is public; personal data is not. Real tasks, health appointments and schedules live only on the user's devices and in their own database row, protected by row-level security. Personal seed files (`/seed/personal*`) and `.env.local` are git-ignored, and a device showing example data never uploads it to an account.
