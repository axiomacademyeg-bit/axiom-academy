\i scripts/ops/seed-demo-course.sql
do $$
begin
 if (select count(*) from public.course_sections s join public.courses c on c.id=s.course_id where c.slug='demo-study-skills-delete-anytime')<>2 then raise exception 'demo sections missing';end if;
 if (select count(*) from public.lectures l join public.courses c on c.id=l.course_id where c.slug='demo-study-skills-delete-anytime')<>3 then raise exception 'demo lessons missing';end if;
end $$;
