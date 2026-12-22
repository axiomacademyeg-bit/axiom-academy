-- Scenario 48: a student deletes their account while classes are booked.
-- Sessions cascade-delete with the student, so before the delete we record each open upcoming class:
--  • a group class with other seated students is handed to the earliest-joined classmate and stays on;
--  • any other class is cancelled: its Zoom meetings are queued in zoom_revocations (session_id becomes null
--    on delete, the minute tick still deletes the meeting) and a notice is queued.
-- session-reminders → accountDeletionNotices() tells the tutor / the new organizer and the admin.

create table if not exists public.account_deletion_notices (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null,
  ref         bigint,
  kind        text not null check (kind in ('cancelled', 'handed_over')),
  student_name text,
  tutor_id    uuid,
  new_owner   uuid,
  subject     text,
  starts_at   timestamptz,
  status      text,
  payment_state text,
  created_at  timestamptz not null default now(),
  handled_at  timestamptz
);
alter table public.account_deletion_notices enable row level security;   -- service role only
create index if not exists account_deletion_notices_open on public.account_deletion_notices (created_at) where handled_at is null;

create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  me uuid := auth.uid();
  v_name text;
  s record;
  heir uuid;
begin
  if me is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if exists (select 1 from public.profiles where id = me and role <> 'student') then
    raise exception 'staff_cannot_self_delete' using errcode = '42501';
  end if;
  select coalesce(full_name, email) into v_name from public.profiles where id = me;
  -- The hand-over below changes sessions.student_id, which guard_session_update only allows without a
  -- signed-in caller. Clear the caller for the rest of this transaction (me is kept above).
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);

  for s in
    select x.id, x.ref, x.tutor_id, x.starts_at, x.status, x.is_group, x.payment_state, x.zoom_meeting_id, sub.title
      from public.sessions x left join public.subjects sub on sub.id = x.subject_id
     where x.student_id = me and x.status in ('requested', 'scheduled') and x.starts_at > now() - interval '3 hours'
  loop
    heir := null;
    if s.is_group then
      select p.student_id into heir from public.session_participants p
       where p.session_id = s.id and p.student_id <> me order by p.joined_at nulls last limit 1;
    end if;
    if heir is not null then
      update public.sessions set student_id = heir where id = s.id;
      update public.session_coordination set student_id = heir where session_id = s.id;
      insert into public.account_deletion_notices (session_id, ref, kind, student_name, tutor_id, new_owner, subject, starts_at, status, payment_state)
      values (s.id, s.ref, 'handed_over', v_name, s.tutor_id, heir, s.title, s.starts_at, s.status, s.payment_state);
    else
      insert into public.zoom_revocations (meeting_id, session_id, reason)
      select m, s.id, 'student_deleted_account'
        from (select s.zoom_meeting_id as m union select meeting_id from public.session_meetings where session_id = s.id and ended_at is null) q
       where m is not null and m <> ''
      on conflict (meeting_id) do nothing;
      insert into public.account_deletion_notices (session_id, ref, kind, student_name, tutor_id, subject, starts_at, status, payment_state)
      values (s.id, s.ref, 'cancelled', v_name, s.tutor_id, s.title, s.starts_at, s.status, s.payment_state);
    end if;
  end loop;

  delete from auth.users where id = me;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
