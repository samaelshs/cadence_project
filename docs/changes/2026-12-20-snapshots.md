# Cadence: daily snapshots, export and restore (2026-12-20)

Branch `feat/tallies` (as decided). 210 tests pass (12 new); typecheck, lint and build are clean. Rationale in `docs/decisions/0017-snapshots.md`. **Needs migration 0006** (`docs/setup.md`, section 10).

## What it does

- **Daily snapshot** of each account's state, taken by the 15-minute tick from 03:00 local time, once per local day, skipped when nothing changed since the last one. Kept 30 days; the newest is never deleted.
- **Your data** (footer, collapsed): **Download my data (JSON)** saves this device's copy as `cadence-YYYY-MM-DD.json`, signed in or not.
- Signed in: the **snapshot list** (date and time, rev, "before a restore" for pre-restore ones), newest first, each with **download** and **restore**.
- **Restore** asks first, then the server keeps the current data as a pre-restore snapshot and writes the chosen one with a higher rev; this device drops its unsynced changes and takes it. Other devices take it on their next sync (their own unsynced changes are replayed on top).

## Code

- `supabase/migrations/0006_state_snapshots.sql` (new): table, partial unique index (one daily per user and day), RLS select-only.
- `src/data/snapshots.ts` (new): `snapshotDue`, `unchangedSince`, `toPrune`, `stableJson`, `restoreSnapshot`, `restoredLocal`, `exportFile`, `snapshotFile`.
- `src/data/snapshots.test.ts` (new): 12 tests.
- `src/server/snapshots.ts` (new): `stateHash`, `takeSnapshots` (tick step), `userFromRequest`, `restoreForUser`.
- `src/app/api/snapshots/restore/route.ts` (new): `POST { id }` → `{ rev, state }`.
- `src/app/api/tick/route.ts`: reads `rev`; snapshot step after reminders, before calendars; `snapshots` in the response.
- `src/data/store.ts`: `currentLocal`, `replaceLocal`, `accessToken`, `withSyncPaused` (no sync starts during a restore; a stale sync result is dropped).
- `src/data/snapshots-client.ts` (new): download, list, restore.
- `src/components/YourData.tsx` (new), `CadenceApp.tsx`: the footer section.

## Checked

- Unit tests: snapshot due before/at 03:00, once per local day, Athens vs New York around midnight; identical-state skip and key-order-independent hashing; 30-day pruning that keeps the newest; restore keeps the old document, bumps rev, retries on a conflict (and keeps that newer version too), refuses an empty account; the restoring device's queue is cleared and another device's pending action is rebased onto the restored document; export file name and content.
- Browser preview, signed out, 360 px: **Your data** opens in the footer; **Download my data** produced `cadence-2026-12-20.json` with `format`, `version`, `rev`, `unsyncedChanges` and the full state (the download link was intercepted, no file saved). No layout overflow, no new console errors. Local data cleared afterwards.

## Not checked (needs a signed-in account; not run against real data)

The tick step, the snapshot list, snapshot download and restore. Checklist after deploying:

1. **Supabase → SQL Editor**: run `supabase/migrations/0006_state_snapshots.sql`.
2. Merge and let Vercel deploy. Wait for the next tick (up to 15 minutes; any time after 03:00 your time counts for today). To run one at once without showing the secret, run the stored job in the SQL Editor: `do $$ begin execute (select command from cron.job where jobname = 'cadence-tick'); end $$;` (it's an ordinary tick: reminders already sent aren't repeated).
3. Check the tick answer: `select created, status_code, left(content::text, 160) from net._http_response order by created desc limit 1;` → `"snapshots":{"taken":1,…}`.
4. Check the row: `select id, day, kind, taken_at, rev from public.state_snapshots order by taken_at desc limit 3;` → one `daily` row for today.
5. In the app (signed in): footer → **Your data** → the snapshot is listed. **download** it and open the file.
6. **Test restore safely**: tick a checklist item (a change made after the snapshot), wait until it shows "synced", then **restore** today's snapshot → the tick disappears, and a "before a restore" entry appears in the list. **Restore** that entry → the tick is back.
7. On the phone: open Cadence and confirm it shows the same data after its next sync.
8. Next day: a second `daily` row appears (or none, if nothing changed).

## Limits

- No import from a JSON file (only server snapshots can be restored). Listed as a later step in the ADR.
- No snapshots for signed-out, local-only devices (they can export).
- Restore drops this device's unsynced changes; other devices' unsynced changes survive (rebased).
- If the tick runs before migration 0006, the step logs "snapshots skipped" once per tick and does nothing else.
