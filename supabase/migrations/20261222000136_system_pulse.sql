-- Live "system pulse" strip on the admin overview: is the minute-by-minute automation alive,
-- how many errors in the last 15 minutes, and how many classes run today (Cairo).
-- assistant_state has no RLS read policy, so this admin-only function reads it.
create or replace function public.system_pulse()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return json_build_object(
    'heartbeat_age_s', (select extract(epoch from now() - updated_at)::int from assistant_state where key = 'heartbeat_session_reminders'),
    'errors_15m', (select count(*) from ops_errors where at > now() - interval '15 minutes'),
    'classes_today', (select count(*) from sessions
                        where status <> 'cancelled'
                          and (starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date)
  );
end;
$$;

revoke all on function public.system_pulse() from public, anon;
grant execute on function public.system_pulse() to authenticated;
