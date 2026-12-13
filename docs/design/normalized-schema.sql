-- Cadence: normalized schema (NOT APPLIED). Kept for reference; see ADR 0003.
-- Mirrors src/domain/types.ts. Every row belongs to one user (auth.uid()),
-- and row-level security makes sure nobody can read anyone else's rows.

create type deadline_kind as enum ('official', 'hard', 'soft', 'personal');
create type load_class as enum ('heavy', 'medium', 'light', 'physical');
create type track_domain as enum ('academic', 'professional', 'health', 'life');
create type obligation_status as enum ('active', 'paused', 'done', 'dropped');
create type step_status as enum ('todo', 'doing', 'done');
create type filler_location as enum ('home', 'desk', 'out', 'anywhere');

create table tracks (
  id            text primary key,
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  name          text not null,
  domain        track_domain not null,
  position      int  not null,
  quota_per_week numeric not null default 0,
  semester      text,
  archived      boolean not null default false
);

create table obligations (
  id              text primary key,
  user_id         uuid not null default auth.uid() references auth.users on delete cascade,
  track_id        text not null references tracks on delete cascade,
  title           text not null,
  estimate_hours  numeric not null default 0,
  done_hours      numeric not null default 0,
  status          obligation_status not null default 'active',
  start_date      date not null default current_date,
  sibling_group_id text,
  scope_gate      jsonb -- { date, threshold, note }
);

create table deadlines (
  id             bigint generated always as identity primary key,
  user_id        uuid not null default auth.uid() references auth.users on delete cascade,
  obligation_id  text not null references obligations on delete cascade,
  kind           deadline_kind not null,
  date           date not null,
  label          text
);

create table resources (
  id                 text primary key,
  user_id            uuid not null default auth.uid() references auth.users on delete cascade,
  name               text not null,
  unavailable_until  timestamptz
);

create table steps (
  id             text primary key,
  user_id        uuid not null default auth.uid() references auth.users on delete cascade,
  obligation_id  text not null references obligations on delete cascade,
  title          text not null,
  first_action   text not null,
  load           load_class not null,
  minutes        int not null,
  status         step_status not null default 'todo',
  blocked_by     text[] not null default '{}',
  resources      text[] not null default '{}',
  wait_minutes   int,
  breadcrumb     text,
  position       int not null default 0
);

create table snoozes (
  step_id  text primary key references steps on delete cascade,
  user_id  uuid not null default auth.uid() references auth.users on delete cascade,
  until    timestamptz not null
);

create table waiting_on (
  id        text primary key,
  user_id   uuid not null default auth.uid() references auth.users on delete cascade,
  track_id  text references tracks on delete set null,
  what      text not null,
  who       text not null,
  since     date not null default current_date,
  chase_by  date not null,
  resolved  boolean not null default false
);

create table fillers (
  id            text primary key,
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  title         text not null,
  size_minutes  int not null check (size_minutes in (5, 15, 30, 60)),
  location      filler_location not null default 'anywhere',
  progress      int not null default 0 check (progress in (0, 50, 100))
);

-- Every work session: feeds lastTouched, done hours and reports.
create table sessions (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  step_id     text references steps on delete set null,
  track_id    text references tracks on delete set null,
  started_at  timestamptz not null,
  ended_at    timestamptz,
  minutes     int,
  breadcrumb  text
);

-- "Can't now" answers, kept so weekly reviews can spot patterns.
create table cant_now_log (
  id       bigint generated always as identity primary key,
  user_id  uuid not null default auth.uid() references auth.users on delete cascade,
  step_id  text references steps on delete set null,
  reason   jsonb not null,
  at       timestamptz not null default now()
);

-- One row per user: energy windows and capacity template.
create table settings (
  user_id    uuid primary key default auth.uid() references auth.users on delete cascade,
  time_zone  text not null default 'Europe/Athens',
  windows    jsonb not null,
  capacity   jsonb not null
);

-- Row-level security: each user sees and changes only their own rows.
do $$
declare t text;
begin
  foreach t in array array[
    'tracks','obligations','deadlines','resources','steps','snoozes',
    'waiting_on','fillers','sessions','cant_now_log','settings'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy own_rows on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t
    );
  end loop;
end $$;
