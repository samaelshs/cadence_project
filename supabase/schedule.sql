-- Cadence: run the reminder check every 15 minutes.
-- NOT a migration: the filled-in version contains a secret.
-- 1. Copy this file to supabase/schedule.local.sql (git-ignored).
-- 2. Fill in the two placeholders THERE, run it in the Supabase SQL editor.
-- Never put the real values in this file: the repository is public.
-- Re-running with the same job name replaces the existing job.
--
-- Needs the pg_cron and pg_net extensions:
-- Database → Extensions → enable "pg_cron" and "pg_net".

select cron.schedule(
  'cadence-tick',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://YOUR-APP.vercel.app/api/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer YOUR_CRON_SECRET'
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);

-- To check it ran:   select * from cron.job_run_details order by start_time desc limit 5;
-- To see responses:  select status_code, content from net._http_response order by created desc limit 5;
-- To remove it:      select cron.unschedule('cadence-tick');
