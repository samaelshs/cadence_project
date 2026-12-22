# Cadence: copy progress summary (2026-12-22)

278 tests pass (9 new); typecheck, lint and build are clean. No migration, setup step or decision record.

## What it does

- **Copy summary**, beside the Progress heading in Reports, copies the section as Markdown to paste into a chat for advice. It says "Copied" for 2 seconds. If the clipboard is blocked, the text appears in a selected box to copy by hand.
- Same rows, numbers and filters as on screen, grouped by track in track order. Per obligation: % done and expected, status, hours behind, steps and the next open one, the driving deadline with its kind, spare hours, hours logged in the last 7 days.
- Progress data only, and **never a health track**. The button is disabled when there is nothing to copy, which includes a filter that shows only health rows.

## Code

- `src/data/progress-summary.ts` (new): `progressMarkdown(state, today, filter)`, built on `academicReport`; `STATUS_WORDS`, now also used by the labels in Reports.
- `src/components/Reports.tsx`: `CopySummary`.

## Checked

- Unit tests: numbers equal to the report's, filters, grouping and order, missing steps / deadline / slack / estimate, overdue and today, next step, last 7 days with older sessions, health tracks and private fields left out, escaping.
- In the browser, signed out, local data, 360 and 412 px, with a stand-in clipboard: copy, "Copied" and back, filters named in the text, no network request, the box when the clipboard is missing (text selected, closes), no sideways overflow. Local data cleared afterwards.

## Not checked

- The phone's real clipboard.

## Limits

- Titles and deadline labels are copied as they are written: a private detail in a non-health title goes along.
- A dropped obligation says "Dropped" in the text, while the screen shows it as "Done".
- An obligation whose track no longer exists is left out, since it can't be shown to be non-health.
- Spare hours still count all work due by then, health included, as on screen.
