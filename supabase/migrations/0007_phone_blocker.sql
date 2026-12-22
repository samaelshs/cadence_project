-- Cadence: phone blocker (see docs/decisions/0018-phone-blocker.md).
-- Safe to re-run. Run in the Supabase SQL editor, after 0001.

-- One row per user: where to send the block times and how the last send went.
-- The webhook address is a password for triggering the macro on the phone, so
-- it lives here (own row only) and on the server, never in the synced state
-- document, exports or snapshots.
create table if not exists public.phone_blocker (
  user_id       uuid primary key references auth.users on delete cascade,
  url           text not null,
  -- The address without its secret part, for display.
  url_hint      text not null,
  enabled       boolean not null default false,
  -- The last plan MacroDroid's server accepted, and when.
  last_plan     jsonb,
  last_sent_at  timestamptz,
  -- Why the latest attempt failed; null after a success.
  last_error    text,
  created_at    timestamptz not null default now()
);

alter table public.phone_blocker enable row level security;

drop policy if exists "own blocker: select" on public.phone_blocker;
create policy "own blocker: select" on public.phone_blocker
  for select using (user_id = auth.uid());
-- No insert/update/delete policies: the server writes with the secret key,
-- after checking the address (/api/blocker/settings).
