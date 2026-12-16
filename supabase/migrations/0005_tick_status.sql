-- When the 15-minute reminder job last reached each account, so the app can
-- show "reminders last ran 14:15" and turn amber when the job has stopped
-- (e.g. a CRON_SECRET mismatch, which otherwise fails silently).
-- Written only by the server with the secret key; users can read their own row.

create table if not exists public.tick_status (
  user_id uuid primary key references auth.users (id) on delete cascade,
  ran_at timestamptz not null,
  sent integer not null default 0
);

alter table public.tick_status enable row level security;

drop policy if exists "own tick status select" on public.tick_status;
create policy "own tick status select" on public.tick_status
  for select using (auth.uid() = user_id);
