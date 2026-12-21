-- The organizer can put friends into the class at booking time even when the class is less than 12 hours away.
-- The 12-hour cutoff still applies to people joining through the invite link.
begin;
drop function if exists public.join_group_session(text, uuid);
create or replace function public.join_group_session(p_code text, p_student uuid, p_by_organizer boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.sessions; n int;
begin
  select * into s from public.sessions where invite_code = p_code and is_group for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if s.status::text not in ('requested', 'scheduled') or s.starts_at < now()
     or (not p_by_organizer and s.starts_at - interval '12 hours' < now()) then
    return jsonb_build_object('ok', false, 'error', 'closed', 'session_id', s.id);
  end if;
  if exists (select 1 from public.session_participants where session_id = s.id and student_id = p_student) then
    return jsonb_build_object('ok', true, 'already', true, 'session_id', s.id);
  end if;
  select count(*) into n from public.session_participants where session_id = s.id;
  if n >= s.group_size then return jsonb_build_object('ok', false, 'error', 'full', 'session_id', s.id); end if;
  insert into public.session_participants (session_id, student_id) values (s.id, p_student);
  update public.sessions set student_count = n + 1 where id = s.id;
  return jsonb_build_object('ok', true, 'session_id', s.id, 'joined', n + 1, 'size', s.group_size);
end $$;
revoke all on function public.join_group_session(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.join_group_session(text, uuid, boolean) to service_role;
commit;
