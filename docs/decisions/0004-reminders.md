# ADR 0004 — Reminders: server tick, same rules as the app, web push

**Date:** 2026-12-13 · **Status:** accepted; partly superseded by [ADR 0021](0021-summary-card.md) (the rules in point 2, including the limit of 3 per tick)

## Context

Reminders must arrive when the app is closed: the morning medication chain, the start of a focus window, a block that runs over (the hyperfocus trap), chase-by dates, hard deadlines. They must be few, specific and actionable, or they get ignored.

Vercel's free plan runs cron jobs only once a day, which is too coarse.

## Decision

1. **Supabase schedules, Vercel computes.** `pg_cron` + `pg_net` in Supabase POST to `/api/tick` every 15 minutes, with a secret bearer token (compared in constant time).
2. **The rules are a pure function**, `dueReminders(state, now, alreadySent)` in `src/data/reminders.ts`, run on the same synced state document with the same engine the app uses. The rules:
   - **Block overrun** (hyperfocus guard): 10 min past the planned end, then an urgent one at 40 min.
   - **Routine not ticked** 15 min after its time (gives up after 3 h).
   - **Focus window start** (windows preferring heavy/medium work): the top suggestion and its first action.
   - **Daily at 12:45**: hard/official deadline today or tomorrow, chase-by dates reached, plan over capacity.
   - **Quiet hours**: nothing during a window that allows no work (screens off).
   - **At most 3 per tick.**
3. **Each reminder has a key** (`routine:r2:2026-12-14`); the server logs sent keys so each fires once. Keys expire after 14 days.
4. **Web Push with VAPID keys** (`web-push` library) to every device the user registered. Dead subscriptions (HTTP 404/410) are deleted automatically.
5. **Secrets stay on the server**: `SUPABASE_SECRET_KEY`, `VAPID_PRIVATE_KEY` and `CRON_SECRET` have no `NEXT_PUBLIC_` prefix, so Next.js never sends them to the browser.

## Consequences

- Up to 15 minutes of delay. Fine for nudges; not for alarms.
- Reminders use the last **synced** state: a routine ticked offline may still be nudged.
- A notification can't yet start a block from the lock screen (notification actions are a later step).

## Clearing resolved notifications

*Added 2026-12-20.* A notification used to stay in the tray until tapped, even after its subject was done in the app (a glass logged, a dose ticked, the block closed). Now:

1. **Each notification carries what's needed to judge it** in its `data`: the reminder key, `sentAt` (when the tick read the state), plain dose ids and date (next to the signed token, which stays the only thing `/api/dose` trusts), and the overrunning block's `startedAt`.
2. **A pure rule**, `isResolved(data, state)` in `src/data/notifications.ts`: water is resolved by any glass or skip logged after `sentAt`; a dose reminder (timed or focus) once every dose it covers is taken for its date; a block overrun once no block is running or a different one is. **Anything else, or missing fields (e.g. sent before this change), stays open.** Leaving one too many is better than closing one that still matters.
3. **The app cleans up on its own device**: `useNotificationCleanup` lists the service worker's notifications and closes the resolved ones on start, after each state change (debounced 1 s) and when the page becomes visible again. It never throws and does nothing without a service worker.
4. **The service worker closes siblings**: after a successful "Taken" it closes the other notifications for the same date whose doses were all just taken (the timed reminder and the focus-dose nudge can both be up); after "Drank"/"Skip" it closes any other water nudge.

**Not done: clearing across devices.** A glass logged on the laptop doesn't clear the phone's notification until Cadence is opened on the phone. Clearing remotely would need a push, and Chrome on Android requires every push to show a notification, so a push that only closes one isn't reliable (it can end up showing a generic "site updated" notice instead). Which reminders are sent, and when, is unchanged.

## Alternatives considered

- **Vercel cron:** once a day on the free plan.
- **Supabase Edge Function:** would need the engine rebuilt for Deno; one runtime is simpler.
- **Client-side timers / Notification Triggers:** don't fire when the app is closed on Android.
- **ntfy:** kept for escalation later (it can break through Do Not Disturb); web push covers v0.1.
