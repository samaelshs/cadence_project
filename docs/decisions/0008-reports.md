# ADR 0008 — Reports: computed from the log, honest about missing data

**Date:** 2026-12-13 · **Status:** accepted; partly superseded by [ADR 0020](0020-progress-by-parts.md) (what progress is measured by, point 4)

## Context

The original brief asked for reports: academic progress filterable by semester and deadline, and a daily routine percentage as a weekly graph with alerts when routines are skipped. Since then, focus sessions and water have also been logged.

## Decision

1. **No stored report data.** Every report is a pure function of the state (`src/data/reports.ts`): the session log, routine log, water log, obligations and the engine's slack and pace. Nothing new to sync or migrate, and the numbers always agree with the main screen.
2. **Days before tracking started don't count as missed.** Tracking starts at the first logged activity (routine, session or water). Days a routine isn't scheduled (`days`) are skipped, not missed. Today is shown as "in progress" and left out of averages and alerts.
3. **Skip alerts**: a routine missed **2+ scheduled days in a row**, or **3+ of the last 7** scheduled days.
4. **Progress status** uses the engine: *at risk* = negative slack (the plan can't fit by that deadline, counting everything due before it), *behind* = behind the pace line by at least 1 h or 10% of the estimate, else *on track*; paused and done are shown as such. Each status has an icon and a word, never only a colour.
5. **Charts follow the dataviz method**: one validated series colour on the dark surface, thin bars rounded at the data end and anchored to the baseline, a dashed reference line for the water target drawn above the bars, a readout line for hover, focus and tap (works on a phone), a "Show as table" view, and a routine grid that lines up with the bars above it.
6. **Focus time** compares this week with your usual week (up to 4 earlier weeks, scaled to the days actually tracked), shown once there's a week of history.

## Consequences

- Reports get better with use: the first week mostly says "not tracked".
- Unanswered water nudges aren't counted (only answers are in the state).
- One shared capacity pool means a single impossible item marks the whole plan at risk. That's correct, and the header's "over capacity" says the same.

## Alternatives considered

- **A chart library** (Recharts, Chart.js): heavier, and the charts here are simple enough to build in a few lines of HTML/CSS that follow the app's styling.
- **Pre-aggregated daily summaries in the database**: only worth it with far more data than one person produces.
