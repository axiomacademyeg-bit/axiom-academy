-- Session scenarios audit (2026-12-22):
-- 1. Who cancelled and when, and whether the cancellation was handled (notices, Zoom, credit).
-- 2. A new time starts the class from a clean state (reminders, watchdog, joins, notes asks, open incidents).
-- 3. Columns for the pre-start unpaid alert and the tutor notes reminders.
begin;

alter table public.sessions
  add column if not exists cancel_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_handled_at timestamptz,
  add column if not exists payment_prestart_alerted_at timestamptz,
  add column if not exists notes_reminders integer not null default 0,
  add column if not exists notes_reminded_at timestamptz;

-- Cancellations made before this migration are treated as handled (nobody is re-notified).
update public.sessions set cancel_handled_at = coalesce(updated_at, now()), cancelled_at = coalesce(cancelled_at, updated_at, now())
 where status = 'cancelled' and cancel_handled_at is null;

create or replace function public._session_cancel_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    new.cancelled_at := coalesce(new.cancelled_at, now());
    new.cancel_reason := coalesce(new.cancel_reason,
      case when auth.uid() is null then 'system' when auth.uid() = old.student_id then 'student' else 'admin' end);
    new.cancel_handled_at := null;
  end if;
  return new;
end $$;

drop trigger if exists zza_session_cancel_stamp on public.sessions;
create trigger zza_session_cancel_stamp before update of status on public.sessions
  for each row execute function public._session_cancel_stamp();

create or replace function public._session_time_reset() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.starts_at is distinct from old.starts_at and new.finished_at is null then
    new.reminder_sent_at := null;
    new.readiness_reminder_sent_at := null;
    new.links_dispatched_at := null;
    new.watchdog_alerted_at := null;
    new.tutor_joined_at := null;
    new.student_joined_at := null;
    new.notes_asked_at := null;
    new.notes_requested_at := null;
    new.notes_reminders := 0;
    new.notes_reminded_at := null;
    new.overrun_alerted_at := null;
    new.no_activity_alerted_at := null;
    new.payment_prestart_alerted_at := null;
  end if;
  return new;
end $$;

drop trigger if exists zza_session_time_reset on public.sessions;
create trigger zza_session_time_reset before update of starts_at on public.sessions
  for each row execute function public._session_time_reset();

-- Open incidents belong to the old time: close them.
create or replace function public._session_time_close_incidents() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.starts_at is distinct from old.starts_at and new.finished_at is null then
    update public.session_incidents set status = 'resolved', resolution = 'rescheduled', resolved_at = now(), due_at = null
     where session_id = new.id and status = 'open';
  end if;
  return null;
end $$;

drop trigger if exists session_time_close_incidents on public.sessions;
create trigger session_time_close_incidents after update of starts_at on public.sessions
  for each row execute function public._session_time_close_incidents();

revoke all on function public._session_cancel_stamp() from public, anon, authenticated;
revoke all on function public._session_time_reset() from public, anon, authenticated;
revoke all on function public._session_time_close_incidents() from public, anon, authenticated;

commit;
