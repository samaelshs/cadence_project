# ADR 0011 — Dated to-dos, separate from planned work

**Date:** 2026-12-13 · **Status:** accepted; partly superseded by [ADR 0021](0021-summary-card.md) (the digest in point 3: untimed to-dos are counted on the summary card)

## Context

Notes like "call the nutritionist Monday to reschedule" had nowhere to go: steps are planned work with an estimate and an energy window but no date, and waiting-on items and gap tasks still come only from the seed. Quick capture improvised with them, badly.

## Decision

1. **A `Todo`** has a title, a date, an optional time, notes, and an optional link to an appointment. It's app-owned state (`state.todos`), so seed merges never touch it.
2. **Not part of the plan.** To-dos don't enter the dispatcher, capacity or slack: they're small and fixed to a day. The Now screen shows them in their own panel: overdue (highlighted, until done), today, and the next 7 days.
3. **Reminders.** A to-do with a time pushes at that time (urgent, within the hour). Untimed to-dos for today, plus overdue ones, go out as **one digest** when the first focus window starts, so a list of five doesn't become five notifications.
4. **Quick capture** can propose `add_todo`. It can also add a doctor and book with them in one note: the booking names the doctor proposed earlier in the same answer. Applying re-checks only the ticked proposals, so booking without ticking the new doctor shows as an error instead of failing silently.
5. **"Already there"** next to "Add to Google Calendar" marks an appointment that's already in Google, without opening a duplicate event.

## Consequences

- To-dos are not counted in reports yet.
- Recurring to-dos ("every 1st: pay rent") aren't supported; add them one at a time for now.
