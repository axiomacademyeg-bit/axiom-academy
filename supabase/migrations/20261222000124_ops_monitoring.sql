-- Ops monitoring + backups support.
-- ops_errors: every edge-function crash / 5xx and every failed step of the minute job lands here.
-- ops_health_claim(): read by the Cloudflare media worker every 5 minutes; it alerts the admins directly
--   (WhatsApp + email, not through Supabase) when something is wrong, so an outage here is still reported.
-- ops_backup_tables(): the list of public tables (kept for checks).
-- ops_backup_export() / ops_storage_files(): what the worker copies to R2 every night (and files hourly).
-- The minute job now waits up to 55 s for session-reminders (it used to give up after 5 s, ~30% of calls).
begin;

create table if not exists public.ops_errors (
  id bigserial primary key,
  at timestamptz not null default now(),
  source text not null,
  message text not null,
  detail text,
  alerted_at timestamptz
);
create index if not exists ops_errors_unalerted on public.ops_errors (at) where alerted_at is null;
alter table public.ops_errors enable row level security;
revoke all on public.ops_errors from anon, authenticated;
grant select, insert, update on public.ops_errors to service_role;
grant usage on sequence public.ops_errors_id_seq to service_role;
drop policy if exists ops_errors_admin_read on public.ops_errors;
create policy ops_errors_admin_read on public.ops_errors for select to authenticated using (public.is_admin());
grant select on public.ops_errors to authenticated;

create or replace function public.ops_health_claim() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  since timestamptz;
  hb timestamptz;
  errs jsonb;
  cron_failed int := 0;
  http_failed jsonb := '{"n":0}';
begin
  select nullif(value, '')::timestamptz into since from assistant_state where key = 'ops_last_check';
  since := coalesce(since, now() - interval '10 minutes');
  select updated_at into hb from assistant_state where key = 'heartbeat_session_reminders';

  with claimed as (
    update ops_errors set alerted_at = now() where alerted_at is null returning source, message
  )
  select coalesce(jsonb_agg(jsonb_build_object('source', source, 'message', message, 'n', n) order by n desc), '[]'::jsonb)
    into errs
    from (select source, left(message, 200) as message, count(*) as n from claimed group by 1, 2 order by 3 desc limit 10) g;

  if to_regclass('cron.job_run_details') is not null then
    execute 'select count(*) from cron.job_run_details where start_time > $1 and status = ''failed''' into cron_failed using since;
  end if;
  if to_regclass('net._http_response') is not null then
    execute 'select jsonb_build_object(''n'', count(*), ''sample'', left(max(coalesce(error_msg, status_code::text)), 160))
               from net._http_response where created > $1 and (status_code >= 500 or error_msg is not null)'
      into http_failed using since;
  end if;

  insert into assistant_state (key, value, updated_at) values ('ops_last_check', now()::text, now())
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;

  return jsonb_build_object(
    'now', now(),
    'heartbeat', hb,
    'errors', errs,
    'cron_failed', cron_failed,
    'http_failed', http_failed,
    'admin_alert_error', (select value from assistant_state where key = 'admin_alert_error' and updated_at > since)
  );
end $$;
revoke all on function public.ops_health_claim() from public, anon, authenticated;
grant execute on function public.ops_health_claim() to service_role;

create or replace function public.ops_backup_tables() returns setof text
language sql security definer set search_path = public, pg_temp as $$
  select tablename::text from pg_tables where schemaname = 'public' order by 1
$$;
revoke all on function public.ops_backup_tables() from public, anon, authenticated;
grant execute on function public.ops_backup_tables() to service_role;

-- Whole-database export in a few calls (the worker may make only ~50 requests per run).
-- Returns up to max_rows rows across tables, in name order, and a cursor for the next call.
-- Covers every public table, auth.users and the storage.objects index (file bytes are copied separately).
create or replace function public.ops_backup_export(cursor_table text default null, cursor_offset int default 0, max_rows int default 5000)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  off int;
  taken int := 0;
  chunk jsonb;
  n int;
  out jsonb := '{}'::jsonb;
begin
  for r in
    select s, t, s || '.' || t as k from (
      select 'public'::text as s, tablename::text as t from pg_tables where schemaname = 'public'
      union all select 'auth', 'users'
      union all select 'storage', 'objects'
    ) x order by 3
  loop
    continue when cursor_table is not null and r.k < cursor_table;
    off := case when r.k = cursor_table then cursor_offset else 0 end;
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb), count(*) from (select * from %I.%I order by ctid offset %s limit %s) x',
                   r.s, r.t, off, max_rows - taken) into chunk, n;
    out := out || jsonb_build_object(r.k, chunk);
    taken := taken + n;
    if taken >= max_rows then
      return jsonb_build_object('tables', out, 'next', jsonb_build_object('table', r.k, 'offset', off + n));
    end if;
  end loop;
  return jsonb_build_object('tables', out, 'next', null);
end $$;
revoke all on function public.ops_backup_export(text, int, int) from public, anon, authenticated;
grant execute on function public.ops_backup_export(text, int, int) to service_role;

create or replace function public.ops_storage_files() returns table (bucket_id text, name text)
language sql security definer set search_path = public, pg_temp as $$
  select o.bucket_id::text, o.name::text from storage.objects o where o.name is not null order by 1, 2
$$;
revoke all on function public.ops_storage_files() from public, anon, authenticated;
grant execute on function public.ops_storage_files() to service_role;

-- Same job, longer wait (pg_net default is 5 s).
do $outer$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'session-reminders';
    perform cron.schedule('session-reminders', '* * * * *', $job$
      select net.http_post(
        url     := 'https://hlliwyksbgbafjnjgtmv.supabase.co/functions/v1/session-reminders',
        headers := jsonb_build_object('Content-Type', 'application/json',
                     'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_secret' limit 1)),
        body    := '{}'::jsonb,
        timeout_milliseconds := 55000
      );
    $job$);
  end if;
end $outer$;

commit;
