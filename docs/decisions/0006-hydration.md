# ADR 0006 — Hydration: nudges answered from the notification

**Date:** 2026-12-13 · **Status:** accepted

## Context

Drinking enough water is easy to forget during hyperfocus. The user wants a nudge every N minutes, a rough daily total, and a record of whether each nudge was followed and how much was drunk. The day should run 02:00 → 02:00, because bedtime is around 01:00.

Answering has to cost almost nothing: if logging a glass means opening the app, it won't happen.

## Decision

1. **Nudges are a reminder rule** (`waterNudge` in `src/data/hydration.ts`), run by the existing 15-minute tick. A nudge is due an interval after the last glass or skip, counted from waking (the end of the window that allows nothing). It repeats every interval while unanswered, and each one fires once. Not while asleep; **silent during a focus block**.
2. **Answer from the notification.** The nudge has two buttons, "Drank {glass} ml" and "Skip". The service worker posts the answer to `/api/water` with a **signed token** (HMAC-SHA256, 12 h expiry, naming the user, nudge and glass size). The server applies a `logWater` action to the user's state document, using the same optimistic concurrency as the devices (ADR 0003); each device then picks it up on its next sync.
3. **The nudge key is the water entry's id**, so a double tap, a retry or a replayed action counts once.
4. **Fallbacks.** Offline, the tap opens the app with `?water=<ml>&nudge=<key>` and the app records it. Tapping the notification body opens the water panel for any other amount (or skip).
5. **Water day** = local time from `dayStartsAt` (02:00) to the next. A glass at 01:30 counts for the previous evening.
6. **Settings live in the synced state** (interval, target, glass, day start), with defaults (60 min, 2 L, 250 ml, 02:00), so they're edited in the app, not the seed.

## Consequences

- Up to 15 minutes late, like all reminders.
- The token's secret is `CRON_SECRET` (with a domain prefix). Rotating it makes outstanding notification buttons stop working (the app fallback still does).
- Unanswered nudges aren't counted yet: the reports step can compare sent nudges with answers.

## Alternatives considered

- **Open the app on every answer:** simplest, but too much friction.
- **Service worker writes to Supabase directly:** it can't reach the user's session (stored in the page's localStorage), and giving it long-lived credentials is worse than a short-lived, single-purpose token.
- **Fixed clock times (10:00, 11:00, …):** ignores when you last drank.
