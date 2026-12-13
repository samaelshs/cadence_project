-- Cadence: one state document per user (see docs/decisions/0003-sync.md).
-- Safe to re-run. Run in the Supabase SQL editor.

create table if not exists public.app_state (
  user_id     uuid primary key default auth.uid() references auth.users on delete cascade,
  -- Revision number for optimistic concurrency: every save sets rev = rev + 1,
  -- and only succeeds if rev is still what the device last saw.
  rev         bigint not null default 1,
  state       jsonb  not null,
  updated_at  timestamptz not null default now()
);

alter table public.app_state enable row level security;

-- Each signed-in user can read and write only their own row.
drop policy if exists "own state: select" on public.app_state;
create policy "own state: select" on public.app_state
  for select using (user_id = auth.uid());
drop policy if exists "own state: insert" on public.app_state;
create policy "own state: insert" on public.app_state
  for insert with check (user_id = auth.uid());
drop policy if exists "own state: update" on public.app_state;
create policy "own state: update" on public.app_state
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Keep updated_at current on every save.
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists app_state_touch on public.app_state;
create trigger app_state_touch before update on public.app_state
  for each row execute function public.touch_updated_at();
