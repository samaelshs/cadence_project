# ADR 0013 — Schedule-aware suggestions, "busy now", and pace colours

**Date:** 2026-12-16 · **Status:** accepted

## Context

First beta week. Cadence suggested starting work during calendar events, and 30 minutes before leaving for an appointment, because only the energy window was checked. Chores that come up unplanned had no way to stop the suggestions. Track tiles went red for any small lag, and also when the whole plan was over capacity, even for finished parts.

## Decision

1. **One schedule gate** (`scheduleGate` in `src/data/schedule.ts`), used by the Now screen, the focus-window push and Verse's context. Nothing is suggested while:
   - a timed calendar event or a Cadence appointment (with its travel) is happening,
   - it's already time to leave for the next event (start minus the travel setting),
   - a **busy block** is running, or
   - less than **25 min** is left before getting ready (10 min before leaving).
   Otherwise, with something coming up in the next 12 h, only steps that fit before it are eligible (`maxMinutes` in the engine's constraints).
2. **"I'm busy for…"** stores a `BusyBlock` (start, end, optional label) in the synced state. It pauses task suggestions only: water, medication, timed to-dos and appointment reminders still go out (water stays audible). Busy time comes off that day's capacity, like calendar time, and the Reports view shows minutes busy per day and what they went to.
3. **Pace colours** (`paceLevel` in `src/engine/pacing.ts`), by hours behind the pace line and the share of calendar time gone from the start date to the driving deadline:
   - red: > 50 % gone and > 3 h behind, or > 70 % gone and > 1.5 h behind
   - orange: > 2 h behind
   - yellow: > 1.5 h behind and > 25 % gone
   - a complete part (hours or all steps done) is **done**, never coloured; a track whose parts are all complete is done too.
   Negative plan slack no longer colours tiles: it's a property of the whole plan, explained by the header's "over capacity" (tap it).
4. **The checklist can be edited in the app.** Seed items are replaced on every seed merge, so app items live in `myRoutines` (every day, or one date only) and removed seed items in `hiddenRoutines`.
5. **Past calendar items** can be ticked done / not done (`eventMarks`, keyed by start and title; feed events have no id).
6. **Duplicates and overlaps** (`findClashes`): new to-dos, bookings and moves are checked against calendar events, appointments, to-dos and busy blocks. A possible duplicate proposed by Verse starts unticked; a booking already in Google Calendar is linked (`inGoogleCalendar`) instead of added again; overlaps are shown as warnings. The to-do form asks once ("Add anyway").

## Consequences

- An all-day event doesn't pause anything (it's usually a holiday or a reminder, not a place to be).
- Travel before feed events uses the one general setting, so an online meeting still gets 20 min of "leave by". Set travel to 0 if most events are online.
- Title matching for duplicates is loose (a shared word of 4+ letters, accents ignored): it errs towards asking.
