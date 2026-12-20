# Cadence: resolved notifications close by themselves (2026-12-20)

Branch `feat/tallies` (on top of the tallies commit, as decided). Rationale added to `docs/decisions/0004-reminders.md`, section "Clearing resolved notifications".

## What changed

- A hydration nudge closes once a glass or a skip is logged after it was sent; a medication reminder (timed or focus) once every dose it covers is taken for its date; a block-overrun reminder once that block is no longer running.
- The app checks on start, after each state change (debounced 1 s) and when it becomes visible again, on the device it's open on.
- Tapping "Taken" on a dose notification also closes the other open dose notifications for that date whose doses are now all taken (e.g. the timed Concerta reminder and the focus nudge). "Drank"/"Skip" also closes any other water nudge.
- Everything else (routines, to-dos, weekly review, deadlines…) and notifications sent before this change stay as they were: closed only by tapping.

## Code

- `src/data/notifications.ts` (new): `NotificationData`, `isResolved(data, state)`.
- `src/data/notifications.test.ts` (new): 11 tests.
- `src/components/useNotificationCleanup.ts` (new): `closeResolved(state)` and the hook; used in `CadenceApp`.
- `src/data/reminders.ts`: `Reminder.overrun.startedAt` on block-overrun reminders.
- `src/server/push.ts`: `PushPayload.key`, `sentAt`, plain `dose.ids` / `dose.date`, `overrun`.
- `src/app/api/tick/route.ts`: fills those in (`sentAt` = the time the tick read the state).
- `public/sw.js`: stores the new fields in `notification.data`; `closeWhere`, `closeTakenDoses`.

## Checked

- 198 tests pass (11 new); typecheck, lint and build are clean.
- In the browser preview (signed out, local data): the service worker registers and serves the new code. With `getNotifications` stubbed to return four fake notifications (a water nudge sent a minute earlier, a dose not taken, the weekly review, an old-format dose with only a token): a `visibilitychange` listed them and closed none; logging a glass with "+ 250 ml" closed only the water one about 1 s later. With `getNotifications` throwing, nothing broke and no unhandled rejection was raised. Local data cleared afterwards.
- `sw.js` itself (the sibling closing after "Taken"/"Drank") can't run in the preview: it only runs on a real notification click. Its syntax was checked with `node --check`.

## Only checkable on the phone with real pushes

- That real notifications carry the new data (needs a deploy and a tick).
- That the tray entry actually disappears on Android after logging in the app, and after "Taken"/"Drank" closes the sibling.
- The phone keeps the old service worker until it updates (`updateViaCache: "none"` makes that quick, usually at the next app open); notifications already in the tray from before stay until tapped.

## Limits

- No clearing across devices (decided): the phone cleans up when Cadence is opened there.
- A water nudge is judged by device clocks: if the phone's clock runs behind the server's, a glass logged right after the nudge may not count, and the nudge stays (the conservative side).
