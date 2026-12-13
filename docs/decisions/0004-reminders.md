# ADR 0004 — Reminders: server tick, same rules as the app, web push

**Date:** 2026-12-13 · **Status:** accepted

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

## Alternatives considered

- **Vercel cron:** once a day on the free plan.
- **Supabase Edge Function:** would need the engine rebuilt for Deno; one runtime is simpler.
- **Client-side timers / Notification Triggers:** don't fire when the app is closed on Android.
- **ntfy:** kept for escalation later (it can break through Do Not Disturb); web push covers v0.1.
