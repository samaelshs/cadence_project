# ADR 0021 — One silent summary card, and a few pings

**Date:** 2026-12-25 · **Status:** accepted · **Supersedes in part:** ADR 0004 (rules, limit per tick), 0009 (evening-before reminder), 0011 (to-do digest), 0012 (who gets timed reminders, weekly doses), 0015 (weekly notification)

## Context

About ten separate notifications arrived between 12:00 and 13:00, nearly all with sound: medication, checklist items, the to-do digest, chases, capacity, the focus window, water. The limit of three per tick didn't reduce them, it only moved the rest to the next ticks. A pile like that gets ignored, including the one that mattered.

Most of it wasn't time-critical. It was status: things worth seeing when looking at the phone, not worth a sound.

## Decision

1. **Status goes on one card** (`buildCard` in `src/data/card.ts`): the current window or running block, the suggested next step, and short counts that aren't zero (doses left, untimed to-dos, items to chase, over capacity, weekly review ready, a weekly dose tomorrow). Always silent, one fixed tag, so it updates in place.
2. **Nothing on the card changes just because time passes**: no minutes left, no hours short. The server sends it only when its text differs from the last one sent, so a value that moves would resend it every tick.
3. **The last card sent is one `reminder_log` row**, `card:<hash>`, replaced by the next. Only the newest row is compared, so A, B, A is sent three times. No migration. It's logged only if a device accepted it.
4. **Pings are only for what is time-critical**, in this order: leave for an appointment; the focus dose and strict medication; timed to-dos; block overrun; hard and official deadlines; the evening check; the start of a focus window; water.
5. **At most one sound per tick**, the highest priority one. The others are sent in the same tick, silently. Nothing is postponed.
6. **Medication is strict or not** (`strict`, "Must be taken on time"). Only strict doses get timed reminders and repeats. A missing field means not strict, so stored data isn't rewritten. The focus medication always counts as time-critical, with its own nudges.
7. **Deadlines** ping 2 days before, 1 day before and on the day, from 11:00, all in one notification. Finished or inactive work is skipped.
8. **The evening check**, once at 20:00 and only if there's something to say: doses not logged that weren't strict, and tomorrow's appointments with leave time and open prep. "Taken" covers all the listed doses.
9. **Peak 1 waits for the focus dose.** Until it's logged, the start of peak 1 is a guess. Once logged, the ping goes out when the recalculated peak starts.
10. **The checklist sends nothing** and isn't on the card.
11. **The app refreshes the card on its device** after a state change, only if it's showing. Not at start: the state loaded then may be older than the server's. A swiped card comes back with the next change the server finds.
12. **Tapping the card opens Cadence and leaves the card up.** If a tap closed it, it would be gone most of the times the app is open, which is when it can be kept current.
13. **Cleanup** (ADR 0004): the evening check closes once its doses are logged, unless it also lists an appointment (`rest`, the text that remains; "Taken" on the notification leaves just that part). The deadline ping closes once every obligation in it is finished or inactive. The card is never closed by cleanup.

## Consequences

- Existing medication with a time stops being reminded at that time until it's marked strict.
- A dose that isn't strict and isn't logged is mentioned once, at 20:00.
- The card shows the assumed windows until the focus dose is logged, like the app's header.
- If the dose is logged more than about 20 minutes after the recalculated start of peak 1, there is no peak 1 ping that day.
- A deadline added after that day's deadline ping waits for the next day.

## Alternatives considered

- **A lower limit per tick:** still delays, and still drops the wrong things.
- **Everything silent:** a missed appointment or strict dose costs more than a sound.
- **A table for the last card:** cleaner, but a migration for one value per user.
