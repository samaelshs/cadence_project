-- Cadence: daily snapshots of each user's state document, kept 30 days
-- (see docs/decisions/0017-snapshots.md). Safe to re-run. Run in the
-- Supabase SQL editor, after 0001.
--
-- Written only by the server with the secret key: the tick takes the daily
-- ones, /api/snapshots/restore the "pre-restore" ones. Users can read their
-- own rows (to list, download and choose one to restore) but never write.

create table if not exists public.state_snapshots (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references auth.users on delete cascade,
  -- The user's local date it belongs to.
  day       date not null,
  -- 'daily': taken by the tick from 03:00 local; 'pre-restore': the document
  -- as it was just before a restore, so the restore can be undone.
  kind      text not null default 'daily' check (kind in ('daily', 'pre-restore')),
  taken_at  timestamptz not null default now(),
  rev       bigint not null,
  -- Hash of the state, so an unchanged document isn't stored twice.
  hash      text not null,
  state     jsonb not null
);

-- One daily snapshot per user and day; pre-restore ones don't count.
create unique index if not exists state_snapshots_daily
  on public.state_snapshots (user_id, day) where kind = 'daily';
create index if not exists state_snapshots_user_taken
  on public.state_snapshots (user_id, taken_at desc);

alter table public.state_snapshots enable row level security;

-- Read only. No insert/update/delete policies: the server writes with the secret key.
drop policy if exists "own snapshots: select" on public.state_snapshots;
create policy "own snapshots: select" on public.state_snapshots
  for select using (user_id = auth.uid());
