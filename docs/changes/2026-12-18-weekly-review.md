# Cadence: weekly review (2026-12-18)

Branch `feat/quick-capture`, committed as e3bd8f9 ("review"), with follow-up fixes below. 172 tests pass (10 new), typecheck and lint are clean. Rationale in `docs/decisions/0015-weekly-review.md`.

Checked in the browser with the personal seed: opening `/?review=week` lands on the review tab; the career card, the week total, "Deadline close, not touched" (health admin 3 days overdue, WE LEAD demo due today) and the long-term list (study guides, group projects, thesis, WE LEAD later milestones) render. "Worked on" with real sessions and the Sunday push are covered by tests only (the local copy has no logged blocks; push needs a signed-in device).

## What it does

- New **review** tab: one report per calendar week (Mon–Sun), browsable with ‹ ›. Read-only, affects nothing else.
- **Top:** "Career check-in · 20 min", a reminder to spend 20 minutes in the career planner. No integration with it.
- **The week:** hours logged, number of blocks, time marked busy.
- **Deadline close, not touched this week** (orange): deadline within 21 days or overdue, and no time logged this week.
- **Worked on:** time this week, plus progress: steps (or parts, for study guides) finished this week and done/total, or % of the estimate for items without steps. A bar shows done before the week (grey) and this week (blue).
- **Long-term, not touched this week:** deadline more than 21 days out or none, plus study guides whose deadline is further out; each with days since last touched. A study guide due within 21 days moves to "Deadline close" instead (the thesis guide, due 10 Jan, does from 20 Dec).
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

## Follow-up fixes (not yet committed)

- **Blocks on removed steps were left out.** The review matched each block to its obligation through the step, so a step the seed later removed (the old one-step thesis guide, `tg`) took its time with it, from both its row and the week total. Blocks now record their obligation (`SessionLog.obligationId`), and a seed merge fills it in on older blocks before it drops their steps. A block whose step was already gone still counts in the week's total, with a note under it. 3 tests.
- **`?review=week` stayed in the address**, so a reload or reopening the app landed on the review again. It's removed once the review has opened.
- README and learning log entries added.

## Limits

- "Last touched" and time come from blocks logged in Cadence only.
- The thesis guide block of 17 Dec was logged on the old `tg` step, already removed before this fix: it counts in the week's total, not under the thesis guide.
- Steps done before this change have no date; they count for a week only if a block finished them that week.
- Finances and health check-ins are left for later, as agreed.
