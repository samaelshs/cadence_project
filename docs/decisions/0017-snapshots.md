# ADR 0017 — Snapshots, export and restore

**Date:** 2026-12-20 · **Status:** accepted

## Context

All of a user's data is one JSONB document (`app_state`, ADR 0003), mirrored to every device. A bad reducer, seed merge or quick-capture change applied once is synced everywhere, and every device's copy is then wrong too. The Supabase free plan has no backups we can restore ourselves. There was also no way to take the data out of the app.

## Decision

1. **Daily snapshots in their own table**, `state_snapshots` (migration 0006): `user_id`, `day` (the user's local date), `kind`, `taken_at`, `rev`, `hash`, `state`. The tick (`/api/tick`, after the reminders and before the calendar refresh) takes one per user per local day, from **03:00 local** (after the 02:00 water/tally day change), in the time zone of `state.settings.timeZone`. If the state's hash is the same as the newest snapshot's, nothing is stored. The rules are pure (`src/data/snapshots.ts`); the Supabase calls are in `src/server/snapshots.ts`.
2. **Retention: 30 days.** Older snapshots are deleted on each tick, except the newest one, which is never deleted (so an account that hasn't changed for a month keeps its last copy).
3. **A snapshot failure never fails the tick or delays reminders.** The step runs after them, and the first error (for example before migration 0006 has been run) is logged and ends the step for that tick.
4. **Why a separate table, not inside `app_state`:** a snapshot is a copy of the document; storing it inside the document would copy every older snapshot into each new one, sync it to every device, and make a broken document take its own backups with it. A server-written table also stays out of the way of edits on the phone (the same reason `tick_status` is separate).
5. **Users can read, never write.** RLS lets a user `select` their own rows (to list, download and pick one). There are no insert, update or delete policies.
6. **Restore runs in one authenticated API route**, `POST /api/snapshots/restore { id }`, rather than through a user INSERT policy. The route identifies the user from their session token and uses the secret key. A user INSERT policy would let any client store arbitrary JSON as a "snapshot" of their account, in any number, with any date and rev. That would make snapshots forgeable and the table easy to fill up. With the route, only the server writes snapshots, and only a copy of the real document.
7. **Restore semantics:**
   1. The server reads the user's current document and saves it as a **`pre-restore`** snapshot (`kind`), so a restore can be undone from the same list. Pre-restore rows don't take the day's daily slot: the unique index is on `(user_id, day)` only `where kind = 'daily'`.
   2. It writes the snapshot's state with **rev + 1**, through the same conditional update as sync (`where rev = <the rev it read>`). On a conflict it reads again, keeps that newer version as another pre-restore snapshot, and retries (up to 4 times).
   3. The device that asked pauses its own syncing during the restore (so a sync in flight can't save its old actions on top), then **drops its pending actions** and takes the returned document. The confirmation says so.
8. **Other devices** see the higher rev on their next sync and take the restored document. Any actions they had pending are **rebased on top of it**, as in ADR 0003, and so survive the restore. That's accepted: they're changes the user made on that device, and they're small and replayable.
9. **No separate normalising step.** A restored document is taken like any newer document in a sync. Newer settings are optional fields with defaults applied when read (`hydrationOf`, `focusMed`, …), so an older snapshot loads with today's defaults.
10. **Export:** "Download my data (JSON)" under **Your data** in the footer saves this device's copy, signed in or not, as `cadence-YYYY-MM-DD.json` (local date): `{ format: "cadence-export", version: 1, exportedAt, rev, unsyncedChanges, state }`. Each snapshot can be downloaded too (`format: "cadence-snapshot"`, with its day, kind and time).

## Consequences

- Up to 31 copies of the document per user; at its current size (well under 1 MB) that's far inside the free plan.
- A day with no change gets no new row, so the list can have gaps. The newest copy is always there.
- Restoring discards this device's unsynced actions (by design), but not other devices' ones.
- The snapshot is taken from 03:00 by the 15-minute tick, so up to 15 minutes later.
- Signed-out, local-only devices have no snapshots; they can still export.

## Later

- **Importing a JSON file** (an export or a downloaded snapshot) to restore from. Not now: only server snapshots can be restored, so nothing unchecked from a file can replace the account's data.

## Alternatives considered

- **Supabase's own backups:** not available to restore on the free plan.
- **Snapshots stored by the devices:** each device would need its own storage and a way to agree which copy is right; the server already reads every document every 15 minutes.
- **A user INSERT policy for pre-restore snapshots:** rejected (point 6).
