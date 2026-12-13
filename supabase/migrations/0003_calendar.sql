-- Cadence: calendar feeds (see docs/decisions/0007-calendar.md).
-- Safe to re-run. Run in the Supabase SQL editor, after 0002.

-- Secret iCal addresses of the user's calendars. The address is a password
-- for reading that calendar, so it lives here (own rows only) and on the
-- server, never in the synced state document.
create table if not exists public.calendar_feeds (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users on delete cascade,
  label            text not null,
  url              text not null,
  last_fetched_at  timestamptz,
  last_error       text,
  created_at       timestamptz not null default now()
);

alter table public.calendar_feeds enable row level security;

drop policy if exists "own feeds: select" on public.calendar_feeds;
create policy "own feeds: select" on public.calendar_feeds
  for select using (user_id = auth.uid());
drop policy if exists "own feeds: insert" on public.calendar_feeds;
create policy "own feeds: insert" on public.calendar_feeds
  for insert with check (user_id = auth.uid());
drop policy if exists "own feeds: delete" on public.calendar_feeds;
create policy "own feeds: delete" on public.calendar_feeds
  for delete using (user_id = auth.uid());
-- No update policy: devices add and remove feeds; only the server updates status.
