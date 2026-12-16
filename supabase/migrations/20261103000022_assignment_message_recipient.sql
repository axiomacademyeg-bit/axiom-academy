-- Who a relayed message is for. Tutor → student, student → tutor; a team message can go to either side,
-- and the student must not see what the team sent only to the tutor.
alter table public.assignment_messages add column to_party text check (to_party in ('tutor', 'student'));
update public.assignment_messages set to_party = case when sender = 'student' then 'tutor' else 'student' end where to_party is null;
alter table public.assignment_messages alter column to_party set not null;

drop policy "assignment_messages: read" on public.assignment_messages;
create policy "assignment_messages: read" on public.assignment_messages for select to authenticated
  using (public.is_admin() or exists (select 1 from public.assignments a where a.id = assignment_id and a.student_id = auth.uid()
    and (sender = 'student' or (to_party = 'student' and moderation in ('clean', 'redacted', 'approved')))));
