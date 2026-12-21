begin;
-- Keep private helper functions authenticated-only. Give anon a separate simple policy.
drop policy courses_read on public.courses;
create policy courses_public_read on public.courses for select to anon,authenticated using(status='published');
create policy courses_private_read on public.courses for select to authenticated using(public.course_is_enrolled(id) or public.is_admin() or instructor_id=auth.uid() and status in ('draft','in_review'));
drop policy course_sections_read on public.course_sections;
create policy course_sections_public_read on public.course_sections for select to anon,authenticated using(exists(select 1 from public.courses c where c.id=course_id and c.status='published'));
create policy course_sections_private_read on public.course_sections for select to authenticated using(public.course_is_enrolled(course_id) or public.is_admin() or public.course_is_instructor(course_id));
drop policy lectures_read on public.lectures;
create policy lectures_public_read on public.lectures for select to anon,authenticated using(exists(select 1 from public.courses c where c.id=course_id and c.status='published'));
create policy lectures_private_read on public.lectures for select to authenticated using(public.course_is_enrolled(course_id) or public.is_admin() or public.course_is_instructor(course_id));
commit;
