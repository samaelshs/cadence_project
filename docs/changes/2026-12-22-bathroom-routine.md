# Cadence: bathroom routine (2026-12-22)

269 tests pass (17 new); typecheck, lint and build are clean. Rationale in `docs/decisions/0019-bathroom-routine.md`. No migration or environment change. QR/NFC: `docs/setup.md`, section 12.

## What it does

- `/?routine=bathroom` opens the steps at the top of the Now view: one tap ticks, one unticks, "3/4" counts the required ones, "Done" and **Close** at the end. ✕ closes at any time.
- **Set up** (first use) creates Toilet, Shower (optional), Wash face and hands, Brush teeth, Deodorant. **edit** adds, renames, reorders, removes and marks steps optional.
- One line below: "Peak 1 starts at HH:MM. Likely first: …"; after peak 1 has started, "Now: …".
- The main checklist shows the group as one line, "Bathroom 3/4", which opens the view.

## Fixed

- A new checklist item counted as missed on every tracked day before it existed. New items (checklist, quick capture, bathroom) now carry `addedOn` and aren't expected before it. Items added before this change have no date, so their old misses stay.

## Code

- `src/domain/types.ts`: optional `group`, `optional`, `addedOn` on `Routine`.
- `src/data/checklist.ts`: `appliesOn` respects `addedOn`; `upsertMyRoutine` keeps the original; new `setUpGroup`, `reorderGroup`, `groupSteps`. Actions `setUpGroup` and `reorderGroup` in `state.ts`.
- `src/data/bathroom.ts` (new): `setUpBathroom`, `bathroomSteps`, `progressOf`, `firstTask`.
- `src/data/reports.ts`: optional items; new cell state `skipped` (a dot in `Reports.tsx`).
- `src/data/capture.ts`: `addedOn` on checklist items.
- `src/components/Bathroom.tsx` (new); `CadenceApp.tsx` (link, view), `Panels.tsx` (the one line).

## Checked

- Unit tests: `addedOn` (percentage, rows, streak, edits, older items), optional items, set up twice and from a second device after edits, order, progress, no reminders, and the preview (peak 1 time, logged dose, after the start, hidden cases, clock-change day, state unchanged).
- In the browser, signed out, local data, 360 and 412 px: link on a fresh start and with the app already open, address cleared, set up, tick and untick, Done, Close, reopening from the checklist, every edit, a very long step name, both forms of the preview, the report. Ticking with the network blocked. No sideways overflow. Local data cleared afterwards.

## Not checked

- On the phone: scanning the code, whether Android opens it in the installed app or in Chrome, and syncing between two real devices.

## Limits

See the ADR. Mainly: opening the link needs a connection.
