# Cadence: weekly review (2026-12-18)

Branch `feat/quick-capture`, **not committed**. 169 tests pass (7 new), typecheck and lint are clean. Rationale in `docs/decisions/0015-weekly-review.md`.

Checked in the browser with the personal seed: opening `/?review=week` lands on the review tab; the career card, the week total, "Deadline close, not touched" (health admin 3 days overdue, WE LEAD demo due today) and the long-term list (study guides, group projects, thesis, WE LEAD later milestones) render. "Worked on" with real sessions and the Sunday push are covered by tests only (the local copy has no logged blocks; push needs a signed-in device).

## What it does

- New **review** tab: one report per calendar week (Mon–Sun), browsable with ‹ ›. Read-only, affects nothing else.
- **Top:** "Career check-in · 20 min", a reminder to spend 20 minutes in the career planner. No integration with it.
- **The week:** hours logged, number of blocks, time marked busy.
- **Deadline close, not touched this week** (orange): deadline within 21 days or overdue, and no time logged this week.
- **Worked on:** time this week, plus progress: steps (or parts, for study guides) finished this week and done/total, or % of the estimate for items without steps. A bar shows done before the week (grey) and this week (blue).
- **Long-term, not touched this week:** deadline more than 21 days out or none, plus all study guides; each with days since last touched.
- **Notification:** Sunday from 16:00, once a week: "Your weekly review is ready". Tapping opens the review tab.

## Code

- `src/data/weekly.ts` (new): `weeklyReview`, `mondayOf`, `LONG_TERM_DAYS = 21`, `WEEKLY_REVIEW_AT = "16:00"`.
- `src/data/weekly.test.ts` (new): 7 tests.
- `src/components/WeeklyReview.tsx` (new): the view.
- `src/components/CadenceApp.tsx`: "review" tab; `?review=week` opens it.
- `src/domain/types.ts`: `Step.doneOn?` (day a step was done).
- `src/data/state.ts`: `endSession` sets `doneOn`; seed merges keep it.
- `src/data/edit.ts`: `upsertStep` keeps `doneOn` while the step stays done, clears it when reopened.
- `src/data/reminders.ts`: `Reminder.url?`; the Sunday reminder.
- `src/app/api/tick/route.ts`: passes `url` to the push (the service worker already opens it).

## Limits

- "Last touched" and time come from blocks logged in Cadence only.
- Steps done before this change have no date; they count for a week only if a block finished them that week.
- Finances and health check-ins are left for later, as agreed.
