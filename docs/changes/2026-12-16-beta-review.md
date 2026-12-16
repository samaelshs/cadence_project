# Cadence: changes from the first beta review (2026-12-16)

Branch `feat/quick-capture`, **not committed**. 151 tests pass (29 new), typecheck and lint are clean. The full rationale is in `docs/decisions/0013-schedule-aware.md` and `docs/decisions/0014-focus-peaks.md`; ADR 0010 is updated for Verse.

Checked in the browser: the busy card, the editable checklist, the energy-window legend, the "over capacity" explanation, the new tile colours, and the Concerta flow (mark as focus medication, tick taken, correct the time to 13:00 → peak 1 13:40–18:10, peak 2 19:40–00:00 capped at screens off). **Not checked yet** (needs a signed-in device): Verse replies and threads, mic dictation on Android, ticking past calendar items, and push behaviour.

## What changed for the user

| # | Feedback | What it does now |
|---|---|---|
| 1 | Suggestions during events, and right before leaving | One **schedule gate** pauses task suggestions when any of these is true: a timed calendar event or appointment is on (travel included); it's past the time to leave for the next event (start minus the travel setting); a "busy now" block is running; or less than **25 min** is left before getting ready (getting ready = 10 min before leaving). Otherwise, with something within 12 h, only steps that fit before it are eligible. The Now screen shows "Next: X at 14:00 (leave 13:40)". The focus-window push uses the same gate. |
| 2 | Peak 1 / peak 2 and "over capacity" unclear | Tap the window name in the header to see every window: times, which loads each allows, which it's best for. Tap "over capacity" / "spare" to see the tightest deadline, the hours of work due by then, the productive hours until then, and what to do about it. |
| 3 | Water button on the notification | No change. "Drank / Skip" already exist (ADR 0006). On Android they only show when the notification is expanded. Waiting for user feedback. |
| 4 | Verse thread closed on OK | Claude now returns `ask: true` when it's waiting for an answer. Then the button reads **Close** and the thread stays open until Close, Apply or Discard. A plain answer still closes with OK. |
| 5 | Red just for being behind pace | New `paceLevel` rule. **Red**: more than 50 % of the time gone (start date → driving deadline, calendar days) and over 3 h behind, or more than 70 % gone and over 1.5 h behind. **Orange**: over 2 h behind. **Yellow**: over 1.5 h behind and more than 25 % gone. Negative plan slack no longer colours anything; only the header shows it. |
| 5b | 100 %-complete items showed red | A complete part (hours, or all steps done) is **done** and never gets a warning colour. A track whose parts are all complete shows "✓ complete". Applies to the tiles, the track detail and Reports. |
| 6 | Mark past calendar items | Past events in "Calendar today" get ✓ / ✕. Done: grey and crossed out. Not done: a "not done" tag. |
| 7 | "Busy now" | New "I'm busy for a while…" button (15 min–3 h or custom, optional label). It pauses task suggestions only: water (still audible), medication, timed to-dos and appointments still come. The busy card has "I'm free now" and +15/30/60 min. Busy time comes off that day's capacity. Reports: new "Marked busy" chart (per day, 14 days) with a breakdown by label. |
| 8 | Untimed reminders and checklist editing | The to-do panel is renamed "To-dos & reminders", with Today/Tomorrow buttons and an optional time. The checklist has **+ add** (today only / every day, optional time) and **edit** (×) to remove. Before, the checklist came only from the seed and every seed merge overwrote it. Verse can add checklist items, and is told never to ask for a time on a reminder. |
| 9 | Mic stops after a few seconds | The mic is a toggle: tap to start, tap ■ to stop. It runs in continuous mode with live text, restarts when the browser ends it after a pause, and gives up after 3 errors. |
| 10 | Name for the prompt field | **Verse** (label, placeholder, aria labels, system prompt). |
| 11 | Duplicate / overlap check | `findClashes` checks new to-dos, bookings and moves against calendar events, appointments, to-dos and busy blocks. Title matching is loose: one title contains the other or they share a 4+ letter word, accents ignored. A possible duplicate from Verse starts **unticked**, with a warning. A booking that matches a Google Calendar event is **linked** (`inGoogleCalendar: true`), not added twice. Overlaps show as warnings. The to-do form warns once, then offers "Add anyway". |

## Data model additions (all optional, synced in the state document)

- `busy?: BusyBlock[]` with `{ id, start, end, label? }`. Kept 90 days.
- `eventMarks?: Record<string, "done" | "missed">`, keyed by `"<start ISO>|<title>"`. Marks more than 60 days older than a new mark are dropped.
- `myRoutines?: Routine[]`: app-owned checklist items. `Routine` gains `date?` (one date only).
- `hiddenRoutines?: string[]`: seed checklist items removed in the app.
- New actions: `upsertBusy`, `endBusy`, `setEventMark`, `upsertMyRoutine`, `removeRoutine`.
- New Verse change kind: `add_checklist_item { title, repeat: "once" | "daily", date?, time? }`. The answer format gains `ask: boolean`.
- `ProgressStatus` gains `"slipping"` (yellow). `"at-risk"` (red) and `"behind"` (orange) now follow `paceLevel`.

## Files

New:
- `src/data/schedule.ts`: busy blocks, `scheduleGate`, `busyReport`, `eventKey`/`setEventMark`, `findClashes`/`similarTitles`/`describeClashes`.
- `src/data/checklist.ts`: `allRoutines`, `checklistFor`, `upsertMyRoutine`, `removeRoutine`.
- `src/components/Schedule.tsx`: `BusyButton`, `PausedCard`, `NextUp`, `WindowInfo`, `CapacityInfo`.
- `src/data/schedule.test.ts`.
- `docs/decisions/0013-schedule-aware.md`.

Changed:
- `engine/pacing.ts`: `paceLevel`, `PACE_RULES`.
- `data/state.ts`: new fields and actions; `toDispatchInput` caps `maxMinutes` at the free time.
- `data/calendar.ts`: busy blocks reduce capacity; span helpers exported.
- `data/reminders.ts`: the focus-window push uses the gate; routine nudges include app checklist items.
- `data/reports.ts`: pace-based status; checklist from `checklistFor`.
- `data/capture*.ts`, `server/capture.ts`: Verse, `ask`, checklist kind, clash warnings, schedule in the context.
- Components: `CadenceApp`, `CalendarPanel`, `CaptureBox`, `Panels` (checklist), `Reports` (busy chart, slipping), `TodosPanel`, `TrackRail`, `TrackDetail`.
- Tests: `capture.test.ts`, `reports.test.ts` (updated for the new semantics).

## Known limits

- All-day events never pause anything.
- Travel before calendar events uses the one general setting, so online events also get a "leave by" (set travel to 0 if most are online).
- Hiding a seed checklist item also removes it from past days in the routine report.

## Focus peaks timed from Concerta (ADR 0014)

- A medication can be marked **"Times my focus peaks"** in its edit form, with "Peak 1 starts N min after taking it" (default 40). Only one medication can have this.
- The day's windows are then built from when it was taken:
  - waking → dose: pre-activation
  - dose → +40 min: **kicking in** (no tasks; reminders still come)
  - peak 1 4.5 h → dip 1.5 h → peak 2 4.5 h
  - low load until screens off
- **Until it's logged:** the medication's planned time is assumed, else 12:00.
- **Screens off is soft:** if peak 2 would run past it by under 60 min, peak 2 ends at screens off; by more, screens off moves to the end of peak 2.
- **Correct the time:** tap "taken 12:10" in Medication or in the header's window legend. New action `setDoseTime`.
- **Nudges when not logged:** "Time for your Concerta" at the planned time, "Did you forget your Concerta?" 45 min later (urgent), and a last one at 2 h. All have the Taken button, and they stop once it's logged.
- **What follows the dose-timed windows:** suggestions, the peak-1 push, water nudges, the header and Verse. Capacity maths and the appointment slot check keep the seed's fixed windows.
- **New fields and files:**
  - New fields: `Medication.focusAnchor`, `Medication.onsetMinutes`, `EnergyWindow.awake`, and optional `state.focusPlan` overrides.
  - New files: `src/data/focus.ts`, `src/data/focus.test.ts`, `docs/decisions/0014-focus-peaks.md`.
  - Also changed: `meds.ts`, `reminders.ts`, `hydration.ts`, `appointments.ts`, `time.ts` (`isSleep`), `state.ts`, `MedsPanel.tsx` (`DoseTime`, form option), `Schedule.tsx` (legend), `CadenceApp.tsx`.
- **To do on the real account:** edit Concerta and tick "Times my focus peaks". If Concerta has a fixed time set, that time replaces the 12:00 default.
- **Header popovers** (window legend, over capacity) are pinned inside the screen (`fixed`, max 80 % of the height, scrollable), so they don't run off the edge on narrow screens or phones.

### Open choices (defaults chosen, easy to change)

- **Screens-off leeway is 60 min** (`FOCUS_DEFAULTS.screensOffGraceMinutes`). The user's example was "20 min past → follow screens off"; anything under 60 min past ends peak 2 at screens off.
- **Before the dose, light and physical tasks can still be suggested** (the seed's "pre-activation" rules). The user said there's generally little availability for tasks before Concerta. If no suggestions at all are wanted then, it's a one-line change: give the `pre` window `allowed: []` and `awake: true` in `focus.ts`.
- **Window lengths** (onset 40 min, peak 1 4.5 h, dip 1.5 h, peak 2 4.5 h) are defaults in `FOCUS_DEFAULTS`. They can be overridden in `state.focusPlan`, but there's no settings screen for them yet (only the onset is editable, per medication).

### Notes from testing

- The test Concerta added on the local dev copy was marked "stop taking". It's only in that browser's local data, not the account.
- The in-app browser can't register service workers, so it logs "An unknown error occurred when fetching the script". `/sw.js` itself loads fine (200), and none of these changes touch it.
