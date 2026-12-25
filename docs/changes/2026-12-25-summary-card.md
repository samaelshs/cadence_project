# Cadence: one summary card and fewer pings (2026-12-25)

339 tests pass (25 more than before); typecheck, lint and build are clean. No migration, environment variable or cron change. Decision record: [ADR 0021](../decisions/0021-summary-card.md).

## What changed

- **Summary card:** one silent notification with the current window or block, the next step and short counts. It's sent only when its text changes, before any ping.
- **Pings**, highest priority first: leave for an appointment, focus dose and strict medication, timed to-dos, block overrun, deadlines, evening check, focus window, water. One sound per tick at most; the rest arrive with it, silently. The limit of three per tick is gone.
- **Deadlines:** hard and official, 2 days before, 1 day before and on the day, from 11:00, combined.
- **Evening check** at 20:00: doses not logged and tomorrow's appointments.
- **Medication:** new "Must be taken on time" checkbox. The repeat settings show only with it. Without it there is no timed reminder.
- **Peak 1** isn't announced until the focus dose is logged.
- **Gone:** checklist nudges, to-do digest, chase, over capacity, weekly review, and the 19:00 "tomorrow" notifications.

## Code

- `src/data/card.ts` (new): `buildCard`, `CARD_TAG`. `src/server/card.ts` (new): `cardKey`, `cardChange`.
- `src/data/reminders.ts`: rules rewritten in priority order; `deadlines` and `rest` on `Reminder`.
- `src/data/meds.ts`: `strict`, `isTimeCritical`, `dosesLeft`, `weeklyDosesOn`. `src/data/todos.ts`: `untimedDue` replaces `todoDigestMinutes`. `src/engine/progress.ts`: `isOpen`.
- `src/data/notifications.ts`: `isResolved` for the evening check and deadlines.
- `src/app/api/tick/route.ts`, `src/server/push.ts`: send and log the card; new payload fields.
- `public/sw.js`: the card stays when tapped; "Taken" on the evening check keeps the appointment part.
- `useNotificationCleanup.ts`: `refreshCard`. `MedsPanel.tsx`, `TodosPanel.tsx`: form and help texts.

## Checked

- Unit tests: a crowded day at 15-minute steps, ignored and answered; deadlines at 3, 2, 1, 0 and -1 days; peak 1 with the dose logged late; strict, non-strict, untimed weekly and optional medication; state without `strict`; the card over a full day and on A, B, A.
- `public/sw.js` and the card refresh, run in tests against a fake notification tray.
- The medication form in the browser, signed out, at 360 and 412 px: no sideways overflow; the repeat settings follow the checkbox; saving, reopening, a missing time, the focus medication and a weekly dose. Local data cleared afterwards.

## Not checked

- The service worker in the browser preview: the console logged one error fetching its script there. The file itself is served correctly and passes its tests.
- Real pushes, and the tick route against a real database: both need a deploy.
- On the phone: the card arrives without sound or vibration, updates in place, doesn't stack, stays after a tap, doesn't come back by itself after a swipe, and changes within a second or two of logging something in the app.
- On the phone: "Taken" on an evening check that also lists an appointment leaves the appointment part.

## Limits

- Mark medication as strict again where the time matters: nothing is strict by default.
- "Taken" or "Drank" on a notification changes the card at the next tick, not at once, unless the app is open.
- A card that expires undelivered (phone offline for over an hour) isn't sent again until its text changes.
- The study guide still describes the old digest and checklist reminders.
