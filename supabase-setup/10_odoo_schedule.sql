-- Basix v49: run the Odoo connector every 30 minutes
-- Run AFTER 9_timesheets_supervisors.sql AND after the odoo-sync Edge Function is deployed (see test-steps-v49.md).
-- Before running, replace PUT-YOUR-CRON-SECRET-HERE below with the same secret you saved as ODOO_CRON_SECRET
-- in Supabase → Edge Functions → Secrets (a long random text; never the service role key).
-- Safe to run again: the job is replaced. To stop it:  select cron.unschedule('basix-odoo-sync');

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'basix-odoo-sync';

select cron.schedule('basix-odoo-sync', '*/30 * * * *', $job$
  select net.http_post(
    url := 'https://wisiuxifafojayhacbbc.supabase.co/functions/v1/odoo-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      -- the public anon key (the same one in assets/config.js); it only lets the request reach the function
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indpc2l1eGlmYWZvamF5aGFjYmJjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI0MjE3NDUsImV4cCI6MjEwNzk5Nzc0NX0.G-QURR6fkgzRosnabzrkSRBFBbNDk3hFPfrHsk6m6Xk',
      'x-basix-cron', 'PUT-YOUR-CRON-SECRET-HERE'),
    body := '{"all": true}'::jsonb,
    timeout_milliseconds := 120000)
$job$);

-- check: expect one row, schedule */30 * * * *
select jobname, schedule, active from cron.job where jobname = 'basix-odoo-sync';
