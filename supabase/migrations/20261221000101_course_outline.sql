begin;
-- Published curriculum is public metadata. Protected content columns have no client SELECT grant.
drop policy courses_read on public.courses;
create policy courses_read on public.courses for select to anon,authenticated using(status='published' or public.course_is_enrolled(id) or public.is_admin() or instructor_id=auth.uid() and status in ('draft','in_review'));
drop policy course_sections_read on public.course_sections;
create policy course_sections_read on public.course_sections for select to anon,authenticated using(exists(select 1 from public.courses c where c.id=course_id and (c.status='published' or public.course_is_enrolled(c.id) or public.is_admin() or public.course_is_instructor(c.id))));
drop policy lectures_read on public.lectures;
create policy lectures_read on public.lectures for select to anon,authenticated using(
 exists(select 1 from public.courses c where c.id=course_id and (c.status='published' or public.course_is_enrolled(c.id) or public.is_admin() or public.course_is_instructor(c.id)))
);
commit;
