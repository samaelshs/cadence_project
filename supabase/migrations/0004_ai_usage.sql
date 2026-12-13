-- Quick capture (ADR 0010): Claude API spending per user and month.
-- Written only by the server with the secret key; users can read their own row.

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  month text not null,                       -- "2026-12"
  requests integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  primary key (user_id, month)
);

alter table public.ai_usage enable row level security;

drop policy if exists "own ai usage select" on public.ai_usage;
create policy "own ai usage select" on public.ai_usage
  for select using (auth.uid() = user_id);
