# Cadence: progress counts finished parts (2026-12-22)

307 tests pass (29 new); typecheck, lint and build are clean. No migration or setup step. Decision record: [ADR 0020](../decisions/0020-progress-by-parts.md).

## What it does

For obligations with 2 or more steps:

- **The percentage is finished parts / all parts.** Logged hours don't change it.
- **Hours are a projection**, used for time left, pace, spare hours and status. Shown as "4/10 parts · 40%", "~8.4 h left" and, dimmer, "8.1 h logged" in Reports, the track detail and the copied summary.
- **Reports and track detail** have no pace line on these bars and no expected percentage; hours behind pace say it instead.
- **Planner:** each step has an optional **Projected time**, with the automatic value as the placeholder. The old "Minutes" is now "Block length". The obligation form shows the calculated total and calls done hours "Hours logged".
- **Track tiles** weigh each obligation's completion by its projected total.
- **Weekly review** counts parts by the day they were finished.
- **Copied summary:** a time-left line for every open item, and a header that explains the percentages.

Obligations with 0 or 1 step work as before.

## Code

- `src/engine/progress.ts` (new): `projectObligations`, `automaticMinutes`, `weightedCompletion`, `hoursLeft`. Replaces `creditFinished` in `slack.ts`.
- Now using it: `toDispatchInput` in `state.ts` (dispatcher, Now card, blocked and bathroom previews), `reports.ts`, `weekly.ts`, `reminders.ts`, `capture.ts` (it used the stored hours before, without credit for finished work), `progress-summary.ts`, `CadenceApp`, `TrackRail`, `TrackDetail`, `Reports`, `Planner`.
- `Step.projectedMinutes` in `types.ts`; validated in `validateStep`.

## Existing tests changed, because the rule changed

- `engine.test.ts`, "a part with every step done counts as complete": hours above the estimate used to stay in `doneHours` (5 of 4 h); the projection is now 4 of 4 h, and the 5 h are in `loggedHours`.
- `parts.test.ts`, "a one-step guide … re-seeded as parts": 1 of 3 equal parts is a third of the 14 h, not the 1.5 h logged.
- `reports.test.ts`, "track breakdown": 4/16 instead of 6/16, since hours logged on a guide with no finished part don't count.
- `progress-summary.test.ts`: the new lines and header; "Next: …" has its own line for work with parts.

## Checked

- Unit tests for the rules, and that each part of the app uses them.
- In the browser, signed out, local data, at 360 and 412 px: Now, Plan, Reports, Review and track detail without sideways overflow; projected time saved, cleared and refused when negative; the time left followed; an unfinished block lowered the time left and left the percentage alone; copied text through a stand-in clipboard. Local data cleared afterwards.

## Not checked

- With the signed-in account, or on the phone.

## Limits

- Spare hours can differ from before: the projected total is the sum of the blocks when that is more than the estimate, and hours logged beyond 80% of an unfinished step no longer count.
- A step marked done in the edit form has no finish date, so the weekly review counts it as finished before the week.
- Hours typed in by hand, or logged on a deleted step, don't reduce the time left.
