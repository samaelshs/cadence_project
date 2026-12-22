# ADR 0019 — Bathroom routine: a view over normal checklist items

**Date:** 2026-12-22 · **Status:** accepted

## Context

The first minutes after getting up go wrong easily: steps get skipped, or the phone wins. A QR code on the bathroom wall opens Cadence with just those steps. It's used half asleep, so there must be nothing to find, read or decide.

## Decision

1. **The steps are normal checklist items** made in the app (`myRoutines`) with `group: "bathroom"`, ticked with the existing `setRoutine`. Sync, offline use, reports, snapshots and export already work for them. Every day and without a time, so they never cause a reminder.
2. **The view is opened by a link**, `/?routine=bathroom`, read once and then removed from the address, like the blocked banner (ADR 0018). In the main checklist the group is one line, "Bathroom 3/4", that opens the same view.
3. **Optional steps** (`optional`), such as a shower, are never missed: no alert, no miss streak, no effect on the daily percentage. Done, they count as done; not done, the day is neutral. Without this, either the report nags about a shower that wasn't due, or the step can't be on the list. "3/4" counts required steps only.
4. **`addedOn`**: every new app-made item carries the local day it was added, and isn't expected before it. Without it, a new item was "missed" on every tracked day before it existed. The reducer keeps the original through edits. Items without it (older ones, and the seed's) behave as before, also after an edit: their real start is unknown, so it isn't guessed.
5. **Set up is one action that does nothing if the group already has steps** (`setUpGroup`). With fixed ids alone, a second device setting up later would overwrite renames and bring back removed steps.
6. **Order**: `reorderGroup` names the wanted order and reuses the group's own `order` values. Steps it doesn't know about (added on another device meanwhile) go last instead of being lost.
7. **A preview of the first task, not a choice.** One read-only line, "Peak 1 starts at 12:40. Likely first: …", from the unchanged dispatcher, run on today's state at the start of peak 1 (`firstTask`). Once peak 1 has started it shows the current suggestion. Choosing or pinning there would mean planning while half asleep, and a pin would compete with the dispatcher's rules when the day changes. It says "likely" because it can change until then.

## Consequences

- The preview is hidden whenever Cadence would suggest nothing at that moment: no focus medication, a calendar event at the start of peak 1, a break, or a block already running.
- Each step has its own row in the routines report.
- The count in the checklist's title includes the required bathroom steps, as the daily percentage does.

## Limits

- **Opening the link needs a connection**, since the service worker deliberately caches no pages. Once the app is loaded, everything in the view works offline.
- An item removed and added again starts over with a new `addedOn`; so do the bathroom steps if all of them are removed and set up again.
- Marking a step optional, or required again, applies to past days in the report too: the report uses the item as it is now.

## Alternatives considered

- **A separate routine type with its own log**: a second copy of ticking, syncing and reporting for the same thing.
- **Reminders for the steps**: the QR code is already the trigger, at the right place and moment (ADR 0004: few and specific).
- **Caching the page so the link opens offline**: against the service worker's rule that stale code is worse than a reload.
