# Domain model

Source of truth: [`src/domain/types.ts`](../src/domain/types.ts). The database schema in [`supabase/migrations`](../supabase/migrations) mirrors it.

```
Track 1──* Obligation 1──* Step *──* Resource
              │  └──* Deadline        │
              └─ siblingGroupId       └─ blockedBy → Step
WaitingOn   FillerTask   EnergyWindow   CapacityConfig   Session   Snooze
```

| Entity | What it is | Failure mode it answers |
|---|---|---|
| **Track** | A lane of work (thesis, a course, health). Fixed `position` in the rail; `quotaPerWeek` = how often it should be touched. | Lower-priority workstreams disappearing from view |
| **Obligation** | Something with an outcome. With 2 or more steps, its progress is the share of steps finished; otherwise hours, `doneHours` (hours logged) against `estimateHours`. Has typed deadlines, an optional sibling group and scope gate. | Distant deadlines feeling unreal |
| **Deadline** | `official` / `hard` / `soft` / `personal` + date. The earliest drives pacing. | Personal targets mixed up with real ones |
| **Step** | A schedulable piece of an obligation with a required `firstAction`, a load class, a block length (`minutes`), an optional `projectedMinutes` for the whole step, dependencies, resources and optional idle `waitMinutes`. | Large or vague tasks stalling at the start |
| **Resource** | Something steps depend on that can go down (Azure, the lab, a teammate). | Being offered work that can't be done right now |
| **WaitingOn** | Something owed by someone else, with a chase-by date. | Forgotten follow-ups (referrals, teammates) |
| **FillerTask** | A no-deadline micro chore, 0/50/100 %. Never ranked. | Small chores either nagging or forgotten |
| **EnergyWindow** | A time-of-day window with allowed and preferred loads. | Heavy work attempted at the wrong time |
| **CapacityConfig** | Productive hours per weekday, plus per-date overrides (holidays, appointments). | Plans that ignore real availability |
| **Routine** | A daily checklist item with an optional clock time and chain order (e.g. the morning medication chain). It can be optional (never missed), belong to a group with its own view, and knows the day it was added. | Non-automatic habits that need an explicit trigger |
| **Settings / Seed** | Time zone, energy windows, capacity; a Seed bundles everything needed to start. | — |
| **Session** | A logged work block with its breadcrumb. | Re-entry friction; feeds reports |
| **Snooze / CantNowReason** | "Not now" answers and why. | Suggestions that ignore why something isn't doable |

## Derived values (computed, never stored)

- **Completion** (`engine/progress.ts`): finished steps / all steps for obligations with 2 or more steps; else hours done / estimate. A track's is the average weighted by projected hours, without dropped obligations and with those marked done as complete.
- **Time left** (`engine/progress.ts`): the unfinished steps' projected time minus the time logged on each, counting at most 80% of a step. Slack, pace and sibling lag use this ([ADR 0020](decisions/0020-progress-by-parts.md)).
- **Slack** (`engine/slack.ts`): spare hours before a deadline after everything due by then, capped by the spare hours at every later deadline.
- **Start-by date**: the last day that can pass with nothing done before the plan becomes infeasible.
- **Pace** (`engine/pacing.ts`): hours expected to be done by today vs. actually done.
- **Sibling lag**: how far an obligation trails its group's average.
- **Break due** (`data/state.ts`): after a block of 60+ minutes, a 45-minute break before the next suggestion.
