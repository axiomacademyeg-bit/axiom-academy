begin;
-- Tutors can edit content metadata but cannot claim arbitrary private Drive or Storage keys.
revoke insert,update on public.lectures from authenticated;
grant insert(section_id,course_id,title,type,position,duration_seconds,body,is_preview) on public.lectures to authenticated;
grant update(title,position,duration_seconds,body,is_preview) on public.lectures to authenticated;
create policy courses_tutor_insert on public.courses for insert to authenticated
 with check(instructor_id=auth.uid() and status='draft' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='tutor'));
create policy courses_tutor_update on public.courses for update to authenticated
 using(instructor_id=auth.uid() and status='draft' and exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='tutor'))
 with check(instructor_id=auth.uid() and status='draft');
create policy sections_tutor_all on public.course_sections for all to authenticated
 using(exists(select 1 from public.courses c where c.id=course_id and c.instructor_id=auth.uid() and c.status='draft'))
 with check(exists(select 1 from public.courses c where c.id=course_id and c.instructor_id=auth.uid() and c.status='draft'));
create policy lectures_tutor_all on public.lectures for all to authenticated
 using(exists(select 1 from public.courses c where c.id=course_id and c.instructor_id=auth.uid() and c.status='draft'))
 with check(exists(select 1 from public.courses c where c.id=course_id and c.instructor_id=auth.uid() and c.status='draft'));
commit;
