# ADR 0022 — Leave alarm: Cadence sends the time, the phone's Clock app rings

**Date:** 2026-12-28 · **Status:** accepted · **Builds on:** ADR 0018 (webhook), 0009 (appointments), 0013 (getting ready)

## Context

A "time to leave" push makes one sound and can be missed. The web can't ring until dismissed, but an alarm in Android's Clock app does, and MacroDroid can set one. The phone blocker already has a connection to MacroDroid.

## Decision

1. **It rings 10 minutes before leaving**: start − travel − `GET_READY_MINUTES`, rounded down to a full minute. Appointment 15:00, travel 20 min: leave 14:40, ring 14:30.
2. **What rings:** every planned appointment with travel time (travel 0 means online or by phone), and calendar events **ticked one by one**. Never by title or series: online and on-site classes share titles. Ticked events use the general calendar travel setting; with that at 0 they still ring, 10 minutes before the start.
3. **A ticked event within 10 minutes of an appointment that rings** is the same thing: only the appointment counts.
4. **The rules are pure** (`src/data/leave.ts`) and ignore quiet hours, focus blocks and busy time. They are deliberately not part of `dueReminders`, which returns nothing during sleep: a 09:00 exam has to ring at 08:30.
5. **State:** `leaveAlarm` (off by default) and `leaveEvents` (ticked `eventKey`s), changed by `setLeaveAlarm` and `setLeaveEvent`. Ticks older than 60 days are dropped, counted from the action's own time. `setEventMark` counts from the event instead; that's fine for past events, but here ticking an exam 80 days ahead would have deleted next week's tick.
6. **The tick sends the earliest ring from 60 minutes ahead, again every time, until it has rung.** MacroDroid's server accepting it doesn't prove the phone got it. The phone remembers the last ring it handled, so repeats do nothing and there is no server-side log.
7. **Same webhook address, other macro:** the last path segment becomes `cadence-leave`. Works with app blocking off. No migration.
8. **Only times are sent:** `leaveRingAt`, `leaveHour`, `leaveMinute`, `leaveInMinutes`, `leaveLabel` ("Leave at HH:MM"). No name, title or place, since it goes through MacroDroid's servers.
9. **It can't disturb anything else.** The tick starts it before the slow steps and hands it to `after()` instead of waiting for it. It only reads `phone_blocker`: `last_error` and `last_plan` decide when block times are resent, so a failed leave alarm must not touch them. Failures are logged without the address.
10. **Pushes stay**, as an early heads-up and a fallback. Ticked events get the same push while the setting is on, except when they duplicate a planned appointment. That includes one with travel 0, because it has a push of its own. Quiet hours still apply to pushes.
11. **A lost tick is shown.** A feed event has no id, so moving or renaming it in Google Calendar changes its key. The app lists upcoming ticks whose event is gone, so an exam alarm doesn't disappear silently.

## Limits

- Something added or ticked less than about 15 minutes before its ring may be missed.
- An appointment cancelled or moved after its alarm was set (up to an hour before) still rings once at the old time.
- Two rings less than 15 minutes apart: the second may be missed.
- The phone needs internet at some point in the hour before the ring, not at the ring itself.
- The phone remembers only the last ring it handled. A test, or an earlier ring added later, can make it set the same alarm a second time.
- The app can't show a failed send; it's only in the server's log. "Test alarm" is the way to check the connection.

## Alternatives considered

- **Louder or repeated pushes:** still one sound each, and still silent during quiet hours.
- **Ticking a whole series:** would ring for the online classes too.
- **Sending once and logging it:** a message the phone missed would never be repeated.
- **Sending a day's alarms in the morning:** a cancelled appointment would ring much more often.
