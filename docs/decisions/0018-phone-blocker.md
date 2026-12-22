# ADR 0018 — Phone blocker: Cadence sends the times, MacroDroid blocks

**Date:** 2026-12-22 · **Status:** accepted

## Context

TikTok and games eat peak 1, focus blocks and the breaks after them. Cadence knows when those are, but it's a web app (PWA): it can't see or close other apps. MacroDroid, an automation app on the phone, can, and it has a webhook trigger that takes values from a URL.

## Decision

1. **Cadence only sends times; the phone does the blocking.** The list of blocked apps lives in MacroDroid. Cadence never knows it.
2. **The rules are pure** (`blockPlan` in `src/data/blocker.ts`), computed from the synced state as four absolute times in epoch seconds, 0 = none:
   - `peakFrom`, `peakUntil`: **peak 1 only**, from the focus day (ADR 0014), every day, with or without a session; the planned dose time until the dose is logged. No focus medication: no peak blocking.
   - `studyUntil`: a running session's planned end **+ 120 min** (covers overruns; a forgotten session can't block forever); after it, the end of the break that's due. Peak 2 is therefore blocked only through sessions and their breaks.
   - `passUntil`: the end of the latest pass.
   - Blocked = `now >= passUntil AND (peakFrom <= now < peakUntil OR now < studyUntil)`.
3. **End times, not "on" and "off" messages.** If the "off" message got lost, the phone would stay blocked. With end times it unblocks by itself, even offline.
4. **Every message is the complete plan**, never a difference, so any later message repairs a missed one. It's sent when a saved change moves the plan (the app asks `/api/blocker/send`; the server computes from the *saved* state), after a dose from a notification, and from the tick: if the plan changed, the last send failed, or a block is running or coming up and the last send was over an hour ago. A block simply ending is not a change.
5. **It never gets in the way**: the tick step runs after the reminders, the dose route sends after its response (`after()`), the app's call is fire-and-forget. Before migration 0007 all of them do nothing.
6. **Passes ("Ignore block")**: 2 per Monday-Sunday week, 90 minutes, lifting everything, only while blocked. They exist for queues and waiting rooms: without them, the way out would be switching MacroDroid off, which tends to stay off. Passes are in the synced state (`addBlockPass`); the reducer enforces the limit and ignores a known id or one overlapping a running pass.
   - The server sends first and records only if the webhook accepted it, so a failure never costs a pass.
   - The app keeps the pass's id until the server has answered, so a retry or a double tap spends one.
   - If the send worked but the save fails (after 3 rounds of retries), the server sends the plan without the pass and says it wasn't used. If that fails too, the next tick does it.
7. **Days off are not passes.** A day off lifts **peak** blocking for one focus day and costs nothing; sessions and breaks still block, since starting one is a choice. To keep it a plan rather than an impulse: a weekday must be set the day before or earlier; Saturday and Sunday can be set the same day, taking effect after 10 minutes if peak 1 is running. "The day before" lasts until waking, as for the focus day. The reducer enforces it with the action's own time.
8. **The webhook address is a secret** (anyone with it can trigger the macro). It lives in `phone_blocker` (one row per user; RLS: read your own; writes only through the server), never in `app_state`, exports, snapshots, logs or error messages. The app shows it masked and never fetches it back.
9. **Request safety**: the server fetches an address a user typed, so only `https://trigger.macrodroid.com/<device>/<identifier>` is accepted (no port, credentials or query), redirects aren't followed, and it gives up after 5 s.

## Consequences

- "Accepted" means MacroDroid's server took the message, not that the phone got it. The UI says so. MacroDroid's service is a dependency we don't control.
- Changes on the server's side only (e.g. a new day's planned peak, a restored snapshot, an edited medication) reach the phone with the next tick, up to 15 minutes later.
- Turning the blocker off sends all zeros; if that fails, the tick repeats it while the phone may still hold a block.

## Limits

- It's a speed bump, not a lock: the blocker, MacroDroid or the medication's peak setting can be switched off.
- Two messages sent within the same moment could arrive in the wrong order. The next change or the hourly repeat corrects it. `sentAt` shows which is newer.
- A timeout counts as a failure even if the message did arrive: a pass may then briefly lift the block without being spent, until the next send.
- Restoring a snapshot (ADR 0017) also restores the passes as they were then.
- `focusDay`'s windows are an hour off on the two days a year the clocks change (it counts minutes from midnight). The blocker converts the times itself and is right on those days, so it can differ from the header by an hour then.

## Alternatives considered

- **Android's own Focus mode / Digital Wellbeing**: fixed schedules, can't follow the dose or a session.
- **A native companion app**: full control, but an app to build, sign and maintain.
- **The phone polling Cadence**: needs a token on the phone and drains the battery; a push over MacroDroid's webhook is immediate.
