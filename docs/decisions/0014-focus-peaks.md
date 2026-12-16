# ADR 0014 — Focus peaks timed from the Concerta dose

**Date:** 2026-12-16 · **Status:** accepted

## Context

The energy windows were fixed clock times (peak 1 12:30–17:30, peak 2 19:00–21:00). Concerta takes 30–60 min to start working, then gives 4–5 h of strong focus, a 1–2 h dip, and another 4–5 h peak (10–12 h in all). It's taken at different times: a bit after getting up, or later on a late or long day. A fixed clock is wrong on any day the dose moves. Right after the dose come the bathroom, breakfast and the other meds, so the first ~40 min aren't work time.

## Decision

1. **One medication can be marked "times my focus peaks"** (`focusAnchor`, only one at a time). With one set, the day's windows are built from its logged time (`focusDay` / `liveWindows` in `src/data/focus.ts`):
   - waking → dose: pre-activation (the seed's "pre" rules)
   - dose → +40 min (editable per medication): **kicking in**, awake but no tasks (reminders still go out)
   - peak 1 4.5 h → dip 1.5 h → peak 2 4.5 h (the seed's rules for each)
   - then low load until screens off, then sleep
2. **Until it's logged, the planned time is assumed**: the medication's time, else **12:00**.
3. **Screens off is soft.** A peak 2 that would run past screens off by less than 60 min ends at screens off. By more, it runs its full length and screens off moves to its end.
4. **The time can be corrected afterwards.** Tap "taken 12:10" (medication panel, or the window legend in the header) to set the real time. The new `setDoseTime` action overwrites it; `setDoses` still keeps the first tick, so double taps stay harmless. Ticking stays one tap at the current time.
5. **Nudges when it isn't logged**: at the planned time ("Time for your Concerta"), 45 min later ("Did you forget your Concerta?", urgent), and 2 h later. Each has the Taken button, replaces the previous one, and stops once logged. The focus medication is left out of the generic dose reminders, so they don't double up.
6. **Everything that asks "which window is it?" uses the dose-timed windows**: suggestions, the focus-window push, water nudges, the header and Verse's context. Capacity maths across days (calendar busy share) and the appointment slot check keep the seed's windows: that keeps the plan's hours stable whatever today's dose time is.

## Consequences

- `EnergyWindow.awake` separates "no tasks, but awake" from sleep. Sleep is now `isSleep(w)`: no allowed loads and not awake.
- Lengths are defaults in `FOCUS_DEFAULTS`, overridable in `state.focusPlan` (no UI yet).
- Other medication doesn't affect the windows. Sleep tracking may come later.
