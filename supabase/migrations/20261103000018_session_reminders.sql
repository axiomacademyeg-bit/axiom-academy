-- 5-minute reminders: tutor + student on WhatsApp, student by email, each with the Zoom link.
-- pg_cron calls the `session-reminders` edge function every minute; reminder_sent_at stops repeats.
alter table public.sessions add column if not exists reminder_sent_at timestamptz;

-- Scheduling only exists on Supabase (pg_cron + pg_net); plain-Postgres test runs skip it.
do $outer$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'session-reminders';
    perform cron.schedule('session-reminders', '* * * * *', $job$
      select net.http_post(
        url     := 'https://hlliwyksbgbafjnjgtmv.supabase.co/functions/v1/session-reminders',
        headers := jsonb_build_object('Content-Type', 'application/json',
                     'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_secret' limit 1)),
        body    := '{}'::jsonb
      );
    $job$);
  end if;
end $outer$;
