-- Cadence: push reminders (see docs/decisions/0004-reminders.md).
-- Safe to re-run. Run in the Supabase SQL editor, after 0001.

-- One row per device that allowed notifications.
create table if not exists public.push_subscriptions (
  endpoint    text primary key,
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

-- Devices register and remove themselves; the server reads them with the secret key.
drop policy if exists "own subs: select" on public.push_subscriptions;
create policy "own subs: select" on public.push_subscriptions
  for select using (user_id = auth.uid());
drop policy if exists "own subs: insert" on public.push_subscriptions;
create policy "own subs: insert" on public.push_subscriptions
  for insert with check (user_id = auth.uid());
drop policy if exists "own subs: update" on public.push_subscriptions;
create policy "own subs: update" on public.push_subscriptions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own subs: delete" on public.push_subscriptions;
create policy "own subs: delete" on public.push_subscriptions
  for delete using (user_id = auth.uid());

-- Which reminders were already sent, so each fires once.
-- Server-only: RLS on with no policies means only the secret key can touch it.
create table if not exists public.reminder_log (
  user_id  uuid not null references auth.users on delete cascade,
  key      text not null,
  sent_at  timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.reminder_log enable row level security;
