-- Flexible booking: students request any date and time, with no seat limit and no opening hours.
-- Only two rules remain for students: the session must start in the future, and duration stays 15–480 min
-- (column check). The admin confirms or declines every request, so no other limits are needed.

drop trigger if exists validate_session_request on public.sessions;

create or replace function public.validate_session_request()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.starts_at <= now() then
    raise exception 'in_past' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger validate_session_request
  before insert on public.sessions
  for each row execute function public.validate_session_request();

-- Opening hours, seat capacity and booking rules are no longer used.
drop function if exists public.busy_slots(timestamptz, timestamptz);
drop table if exists public.availability;
drop table if exists public.booking_settings;
