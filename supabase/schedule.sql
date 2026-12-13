-- Cadence: run the reminder check every 15 minutes.
-- NOT a migration: it contains your app URL and secret, so fill in the two
-- placeholders and run it in the Supabase SQL editor. Don't commit the filled-in version.
--
-- Needs the pg_cron and pg_net extensions:
-- Database → Extensions → enable "pg_cron" and "pg_net".

select cron.schedule(
  'cadence-tick',
  '*/15 * * * *',
  $$
  select net.http_post(
    url     := 'https://cadence-project-blush.vercel.app/api/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer kgp91rc9nD57qgJW5QFSeZ-hzkH0d794qACy-dzntio'
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);

-- To check it ran:   select * from cron.job_run_details order by start_time desc limit 5;
-- To see responses:  select status_code, content from net._http_response order by created desc limit 5;
-- To remove it:      select cron.unschedule('cadence-tick');
