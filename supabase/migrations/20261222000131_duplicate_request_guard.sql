-- Scenario 3: the same student sends the same request twice (double tap, or booking again later).
-- A student's new request for the same subject, same kind (solo/group), starting within 3 hours of an
-- open request of theirs, is refused with 'duplicate_request:<existing id>'. The portal then attaches the
-- new files/note to the existing request and tells the student, so the two become one.
-- Admin inserts and server-side inserts (auth.uid() null) are not checked, as before.

create or replace function public.validate_session_request()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v_dup uuid;
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.starts_at <= now() then
    raise exception 'in_past' using errcode = 'P0001';
  end if;
  select id into v_dup from public.sessions
   where student_id = new.student_id
     and new.subject_id is not null and subject_id = new.subject_id
     and is_group = coalesce(new.is_group, false)
     and status in ('requested', 'scheduled')
     and coalesce(lifecycle_state, '') not in ('CANCELLED', 'COMPLETED', 'OFFER_EXPIRED')
     and abs(extract(epoch from (starts_at - new.starts_at))) < 3 * 3600
   order by created_at desc limit 1;
  if v_dup is not null then
    raise exception 'duplicate_request:%', v_dup using errcode = 'P0001';
  end if;
  return new;
end $$;

-- The duplicate's note is appended to the original request (students cannot edit request_note directly).
create or replace function public.merge_request_note(p_session uuid, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_note is null then return; end if;
  update public.sessions
     set request_note = left(case when coalesce(request_note, '') = '' then v_note
                                  when position(v_note in request_note) > 0 then request_note
                                  else request_note || E'\n' || v_note end, 2000)
   where id = p_session and student_id = auth.uid() and status in ('requested', 'scheduled');
end $$;
revoke all on function public.merge_request_note(uuid, text) from public, anon;
grant execute on function public.merge_request_note(uuid, text) to authenticated;
