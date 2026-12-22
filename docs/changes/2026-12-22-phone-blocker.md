# Cadence: phone blocker (2026-12-22)

252 tests pass (42 new); typecheck, lint and build are clean. Rationale in `docs/decisions/0018-phone-blocker.md`. **Needs migration 0007 and the MacroDroid macros** (`docs/setup.md`, section 11). Off by default.

## What it does

- Sends MacroDroid the times when distracting apps are blocked: peak 1 every day, focus blocks (up to 2 h past their planned end) and the breaks after them. Peak 2 only through focus blocks.
- **Ignore block for 90 min**: 2 per Monday-Sunday week, only while blocked, spent only if MacroDroid's server accepted it.
- **Day off**: no peak blocking that day. Weekdays by the day before; Saturday and Sunday also the same day (after 10 minutes if peak 1 is running).
- **Phone blocker** panel (last one, collapsed): on/off, webhook address (masked once saved), Send test, last send or error, status, passes, days off.
- `/?blocked=open`: a banner with "Blocked until HH:MM", the next action and "Ignore block". Without the link nothing changes on the main screen but the extra panel.

## Code

- `src/data/blocker.ts` (new): `blockPlan`, `blockedUntil`, `blockStatus`, `shouldSend`, `mayChangePlan`, `parseWebhookUrl`, `addBlockPass`, `setDayOff`, `clearDayOff`.
- `src/data/state.ts`: optional `blockPasses`, `daysOff`; actions `addBlockPass`, `setDayOff`, `clearDayOff`.
- `src/server/blocker.ts` (new): `sendWebhook`, `syncPlan`, `spendPass`, `saveSettings`, `syncAllBlockers` (tick).
- `src/app/api/blocker/{settings,send,pass}/route.ts` (new); `tick/route.ts` (`blockers` in the response); `dose/route.ts` (sends after the response).
- `src/server/water.ts`: `applyAction(remote, action)` split out of `applyServerAction`, same behaviour.
- `src/data/store.ts`: `onSaved`, called when this device's actions have reached the account.
- `src/data/blocker-client.ts`, `src/components/PhoneBlocker.tsx` (new), `CadenceApp.tsx`.
- `supabase/migrations/0007_phone_blocker.sql` (new): RLS select-only, writes by the server.

## Checked

- Unit tests with a fake webhook: peak before and after the dose, past midnight and on clock-change days; peak 2; session cap; breaks; merged intervals; pass limit, week edge, repeated id, expiry; day-off rules; address validation; when to send; failed webhook, failed save and double taps.
- The real routes and the signed-in UI, in a temporary copy of the project against a fake Supabase with all outside calls blocked: before the migration (tick and send do nothing), settings, send test, unchanged plan (nothing sent), failed pass (not spent) and its repair by the tick, double tap (one pass), dose from a notification, turning off (zeros). In the browser: starting a focus block sends by itself, logging water doesn't; the address isn't in local storage or the server log; no overflow at 360 and 412 px; signed out.

## Not checked

The SQL migration itself, the real MacroDroid server, and the phone. After deploying:

1. Run migration 0007, then follow `docs/setup.md`, section 11.
2. **Send test** → the toast appears and the five variables have values. Try it once more with the phone's screen off for 10 minutes, and after a restart of the phone.
3. Turn it on during peak 1 → open a blocked app → Cadence opens with "Blocked until HH:MM", the same end as peak 1 in the header.
4. In the evening (peak 2), without a focus block: the app opens normally. Start a focus block, wait for "synced" → blocked. "Started by mistake" → opens again.
5. End a block of 60 min or more → still blocked during the break; **Skip break** → opens.
6. Airplane mode → **Ignore block** → an error, and still "2 left". Online again → **Ignore block** → the app opens, "1 left". (This spends a real pass.) After 90 minutes it's blocked again.
7. Tap **Taken** on the Concerta notification with Cadence closed → `peakFrom` in MacroDroid moves to the dose + 40 min.
8. Set a day off for Saturday → no peak blocking then; cancel works.
9. Tick: `select left(content::text, 160) from net._http_response order by created desc limit 1;` shows `"blockers":0` or `1`.
10. Turn it off → all variables are 0 (except `sentAt`), and the apps open.

## Limits

See the ADR. Mainly: "accepted" isn't "received by the phone"; an app already open when a block starts isn't closed unless the macro handles it.
