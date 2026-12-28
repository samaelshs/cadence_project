# Cadence: a real alarm when it's time to leave (2026-12-28)

368 tests pass (29 more than before); typecheck, lint and build are clean. No migration, environment variable or cron change. Decision record: [ADR 0022](../decisions/0022-leave-alarm.md).

## What changed

- **Leave alarm:** the phone's Clock app rings 10 minutes before leaving, for appointments with travel time and for ticked calendar events. Cadence sends the time to MacroDroid over the phone blocker's webhook. Off by default.
- **Phone blocker panel:** "Ring when it's time to leave", the next ring, and "Test alarm" (rings about 3 minutes later). Works with app blocking off.
- **Calendar panel:** a collapsed "Leave alarms" list of upcoming timed events by day, with a tick each, the ring time next to ticked ones, a "Ticked" filter, and a note for ticked events that are no longer in the calendar.
- **Pushes:** ticked events get the same "Leave at HH:MM" push as appointments while the setting is on.

## Code

- `src/data/leave.ts` (new): ring times, what to send, the request, the two actions.
- `src/data/state.ts`: `leaveAlarm`, `leaveEvents`; `setLeaveAlarm`, `setLeaveEvent`.
- `src/data/reminders.ts`: the push for ticked events.
- `src/server/leave.ts` (new): the tick's step and the test alarm. `src/server/blocker.ts`: `callWebhook`, the safe request, now shared.
- `src/app/api/tick/route.ts`: starts the leave step first, without waiting for it. `src/app/api/blocker/leave/route.ts` (new): "Test alarm".
- `src/components/LeaveAlarms.tsx` (new), `CalendarPanel.tsx`, `PhoneBlocker.tsx`, `src/data/blocker-client.ts`.

## Checked

- Unit tests with a fake webhook: ring times, travel 0, same title with one ticked, duplicates, 09:00 in quiet hours, during a session, earliest only, the 60-minute edge, clock-change days, replayed actions, no names in the URL, failed sends that write nothing, blocking off.
- In the browser at 360 and 412 px, on a separate copy with a fake local Supabase and the example seed: ticking, the filter, a lost tick, the switch, the next ring, sync, long titles, the disabled state signed out. Nothing wider than the screen.
- The tick and test routes on that copy: the tick got past the leave step, and the test route refused an invalid address and a missing sign-in.

- On the phone, by the owner: "Test alarm" set the Clock alarm and it rang. The macro uses a relative alarm, with the minutes recalculated on the phone.

## Not checked

- A real ring sent by the 15-minute tick, for an appointment or a ticked event.

## Limits

- Something added or ticked less than about 15 minutes before its ring may be missed.
- An appointment cancelled or moved after its alarm was set (up to an hour before) still rings once at the old time.
- Two rings less than 15 minutes apart: the second may be missed.
- The phone needs internet at some point in the hour before the ring.
- An event moved or renamed in Google Calendar loses its tick.
- After a test, an alarm already set may be set a second time.
- The switch can be turned off without a saved address, but not on.
