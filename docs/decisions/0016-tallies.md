# ADR 0016 — Tallies

**Date:** 2026-12-20 · **Status:** accepted

## Context

Some habits are worth keeping an eye on without turning them into tasks or reminders: energy drinks (Monster), sugary food. The user wants to count them with one tap, see right away when a day goes past a personal limit or a run of days gets too long, and look back over the week. The counters should be defined in the app, not the seed, and stay out of the way: the Now screen's fixed layout must not change.

## Decision

1. **User-defined tallies in the synced state** (`state.tallies`, `src/data/tallies.ts`): a name, an optional **daily limit** and an optional **streak threshold** ("N days in a row with at least one"). Both rules are optional and independent. Added, renamed, reordered and removed in the app; the state starts with none.
2. **One tap = one entry** with its own random UUID and timestamp (`state.tallyLog`), not a number per day. Undo removes the latest entry of today for that tally, by id. No amounts or sizes.
3. **Every change is a reducer action** (`upsertTally`, `removeTally`, `reorderTallies`, `logTally`, `removeTallyEntry`), so offline sync and replay work as for water (ADR 0003). A replayed `logTally` counts once; an entry for a tally that no longer exists is ignored. `reorderTallies` keeps tallies it doesn't name at the end, so one added on another device meanwhile isn't lost.
4. **The day is the water day** (`hydration.dayStartsAt`, default 02:00), through `waterDay()`. A tap at 01:30 counts for the evening before.
5. **Over the limit** means more than the limit (at the limit is fine; no limit, never over). **The live streak** counts days in a row with at least one through today, or through yesterday while today has none yet: a streak only ends after a whole day at zero.
6. **Feedback only in the panel, on tap.** Over the limit turns the count amber with "2 today, your limit is 1"; a reached streak shows "Sugar 3 days in a row". **No push notifications and no reminder rules for tallies.** ADR 0004 keeps reminders few and specific, and a warning after the fact ("you had a second Monster") doesn't change anything. Seeing it at the moment of the tap, and again in the weekly review, does the job without adding noise.
7. **A low-key panel** under Water, collapsed to one line with today's counts (amber when a rule is hit); open it for +1, undo and editing. Not on the Now card.
8. **Weekly review:** a Tallies section (Mon–Sun) with each tally's total, count per day, days over the limit and, for tallies with a streak rule, the longest streak that ends in that week. A streak that started before Monday counts in full ("4 days, from Sat"), matching what the panel showed. Left out when there are no tallies or no entries that week.
9. **Reports:** per tally, a 14-day column chart with the limit as the reference line.
10. **One Android shortcut**, "Tallies", in `manifest.ts`, opening `/?tallies=open` (read once, then removed from the address). Not one shortcut per tally: the manifest is static and the same for every user, while tallies are per user and change in the app.
11. Days before a tally was added (`createdAt`) count as "not tracked", not as zero.

## Consequences

- Up to 5000 entries are kept (the oldest drop off); at a few taps a day that's years.
- Tallies don't move the reports' "tracking since" date for routines and water.
- Changing the water day's start also moves the tally day.
- Not in scope: amounts, Verse or quick-capture integration, per-tally shortcuts.

## Alternatives considered

- **A count per day** instead of entries: smaller, but undo becomes "minus one" (not replay-safe) and the time of day is lost.
- **A push when over the limit:** rejected (point 6).
- **Tallies in the seed:** they change often, and seed changes only reach the account through the local dev server.
