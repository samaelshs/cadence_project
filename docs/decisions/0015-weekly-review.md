# ADR 0015 — Weekly review

**Date:** 2026-12-18 · **Status:** accepted; partly superseded by [ADR 0020](0020-progress-by-parts.md) (point 3, steps without a date) and [ADR 0021](0021-summary-card.md) (point 4: "weekly review ready" on the summary card, no notification of its own)

## Context

There was no view of a week as a whole: what got time, what moved, and which long-term work went untouched. A separate career planner app (no shared data, no integration wanted) also needs a regular 20-minute check-in.

## Decision

1. **One report per calendar week**, Monday to Sunday (`weeklyReview` in `src/data/weekly.ts`, the **review** tab). It is read-only: it never changes suggestions, colours or capacity. Earlier weeks can be browsed with ‹ ›.
2. **Order:** the career check-in reminder first (static text, no link or data from the career planner), then the week's total and busy time, then:
   - **Deadline close, not touched this week:** active, not finished, driving deadline within 21 days or overdue, and no time logged this week.
   - **Worked on:** everything with time logged or a step finished this week, most time first, with progress: steps/parts finished this week and in total, or, for an obligation without steps, the share of its estimate logged this week and in total.
   - **Long-term, not touched this week:** deadline more than 21 days away or none, or worked through part by part (study guides), with days since it was last touched.
3. **Steps keep the day they were done** (`Step.doneOn`, set when a block ends). Steps finished before this existed count by their finished session instead.
4. **One notification**, on Sunday from 16:00 ("Your weekly review is ready"), key `weekly:<monday>`, so it fires once a week; tapping it opens `/?review=week`. Silent during a focus block or a calendar event, like water.

## Consequences

- "Last touched" comes from logged blocks only; work done without starting a block in Cadence doesn't count.
- Steps ticked done in the edit form get no date (the form has no "today"); they only count if a block finished them.
- Not in scope for now: finances and health check-ins, AI summaries, choosing a weekly focus.
