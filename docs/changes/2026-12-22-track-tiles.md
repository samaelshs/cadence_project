# Cadence: clearer track tiles (2026-12-22)

314 tests pass (7 new); typecheck, lint and build are clean. No migration or setup step. Decision record: [ADR 0020](../decisions/0020-progress-by-parts.md), points 6 and 10.

## What changed

- **Percentage:** still weighted by projected hours, but dropped obligations are left out and one marked done counts as complete. The tile and the detail header always agree.
- **Colour:** danger only, the worst pace level of the track's open obligations. Being untouched past the weekly quota no longer turns a tile yellow.
- **"Nd ago"** turns amber with a small clock instead, under the same condition as before. Screen readers and the tooltip say "Not worked on for 9 days (goal: 2 times a week)".
- **Detail note:** "Bigger items count for more. Within an item, only finished parts count."
- **Finished items without parts** show the hours logged in the detail, not "40 h of 40 h": the estimate is a weight, not time worked.
- **A track whose only unfinished work is paused** shows "paused". It used to show "✓ complete" while the header showed a lower percentage.

Pace, slack and the dispatcher's neglect rule are unchanged.

## Code

- `src/data/track-tiles.ts` (new): `trackTile` and `neglectText`, moved out of `TrackRail` so they can be tested.
- `src/engine/progress.ts`: `weightedCompletion` changed, `trackComplete` added.
- `src/data/reports.ts`: `trackBreakdown` also returns `complete`.
- `TrackRail.tsx`, `TrackDetail.tsx`.

## Checked

- Unit tests: dropped, done and paused obligations; a large finished item with one step and no logged time; tile and header for every pair of statuses; colour and highlight separately and together.
- In the browser, signed out, local data, at 360, 412 and 1100 px: no sideways overflow; highlighted green and red tiles kept their colour; the tile and header showed the same percentage; a finished item with nothing logged showed 0 h logged. Local data cleared afterwards.

## Not checked

- With the signed-in account, on the phone, or with a real screen reader.

## Limits

- An obligation marked done with open steps shows its own share of finished parts (e.g. 1/3) while counting as complete in the total.
- The percentage is rounded, so a track with very little left can read 100% before it is complete.
