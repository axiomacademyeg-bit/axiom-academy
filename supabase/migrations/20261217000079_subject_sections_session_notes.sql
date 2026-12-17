-- Subject folder sections: student uploads / added by Axiom (files.from_tutor) / sessions with notes.
-- The student's own notes on each session (tutor notes stay in sessions.notes).
alter table public.sessions add column if not exists student_notes text check (char_length(student_notes) <= 4000);

create or replace function public.set_session_student_notes(p_session uuid, p_notes text)
returns void language sql security definer set search_path = public as $$
  update public.sessions set student_notes = nullif(btrim(left(p_notes, 4000)), '')
  where id = p_session and student_id = auth.uid();
$$;
revoke all on function public.set_session_student_notes(uuid, text) from public;
grant execute on function public.set_session_student_notes(uuid, text) to authenticated;

-- A student cannot delete files Axiom added to their folder.
drop policy if exists "files: student deletes own" on public.files;
create policy "files: student deletes own"
  on public.files for delete to authenticated
  using (public.is_admin() or (student_id = auth.uid() and not from_tutor));
