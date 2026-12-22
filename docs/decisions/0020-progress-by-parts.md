# ADR 0020 — Progress: finished parts for completion, projected hours for time

**Date:** 2026-12-22 · **Status:** accepted · **Supersedes in part:** how progress is measured in ADR 0002 (remaining work), ADR 0008 (point 4) and ADR 0015 (point 3)

## Context

Progress was hours logged against an estimate. For work made of parts, such as a study guide, that number misled in both directions: hours logged without finishing anything looked like progress, and parts finished quickly, or outside a logged block, barely showed. "How much is finished?" and "how much time does the rest need?" are two questions, and one number was answering both.

## Decision

1. **Multi-part work** is an obligation with 2 or more steps, ordered or not. With 0 or 1 step nothing changes: hours against the estimate, and a finished only step counts as the whole estimate.
2. **Completion = finished steps / all steps.** Unweighted; a step in progress counts as 0; logged hours never change it. It can be checked by counting, and it only moves when something is finished.
3. **Time is a projection per step**, in the new optional `Step.projectedMinutes`. `minutes` stays the length of one suggested block. Without a projection of its own, a step gets `minutes × max(1, estimate / sum of all the obligation's blocks)`. Existing work keeps its total without any data entry, and nothing is projected shorter than its own planned block.
4. **Time left** = the unfinished steps' projections minus the time logged on each, where logged time covers **at most 80%** of a step. However long a step has taken, "not finished" means something is left; without the cap an overrunning step would read as zero and disappear from slack.
5. **Pace, slack, status and sibling lag stay time-based**, on the projected total and the time left. The parts percentage is never compared with a time-based "expected" percentage: with unequal parts, 40% of the parts isn't 40% of the time. Multi-part work shows hours behind pace instead, and no pace line on its bar.
6. **A track's percentage** is each obligation's completion weighted by its projected total, so a large guide counts for more than a small errand. Dropped obligations are left out, and one marked done counts as complete whatever its steps say. The tile and the detail header use the same function (`weightedCompletion`).
7. **One function does this** (`projectObligations` in `src/engine/progress.ts`). It returns obligations with `estimateHours` and `doneHours` replaced by projected values, so the slack, pace and ranking code didn't have to change. The result is for calculation and display, never saved: edits start from the stored obligation.
8. **Stored data isn't rewritten.** `doneHours` keeps adding up as "hours logged", shown for reference. `projectedMinutes` is an ordinary step field and follows ADR 0005: the seed's value applies until the step is edited in the app.
9. **Weekly review:** a part counts for the week it was finished in (`doneOn`). Without that date it counts as finished before the week, instead of guessing from its sessions.
10. **A track tile gives two separate signals** (`src/data/track-tiles.ts`). Its colour is danger only: the worst pace level (ADR 0013) of the track's open obligations. A track not worked on for longer than its weekly quota allows gets its "Nd ago" text highlighted in amber with an icon, and keeps its colour. Before, that turned a healthy tile yellow, which looked the same as being behind. The dispatcher's neglect rule is unchanged.

## Consequences

- The percentage can stand still for days while a large part is being worked on. The time left does move, which is why both are shown.
- An obligation marked done with open steps still shows its own share of finished parts in the track detail, while counting as complete in the total.
- A large finished obligation keeps a track's percentage high. Its estimate is a weight, so the detail shows the hours logged on finished work, never the estimate as if it had been logged.
- Splitting a step into more steps lowers the percentage, and deleting an open one raises it.
- If the planned blocks add up to more than the estimate, the projected total is now the sum of the blocks, so slack can be tighter than before.
- A projection of its own on one step doesn't change the automatic value of the others.

## Limits

- Time logged on a step that was later deleted stays in the hours logged but doesn't reduce the time left.
- Hours typed into "Hours logged" by hand don't reduce the time left either: they belong to no step.
- A step marked done in the edit form has no `doneOn`, so the weekly review counts it as finished before the week.

## Alternatives considered

- **Weighting parts by projected time:** closer to effort, but the percentage would depend on guesses and move when an estimate is edited.
- **Partial credit for steps in progress:** brings back progress without anything finished.
- **No cap, or removing the step's time once it's used up:** both hide an overrunning step from the plan.
