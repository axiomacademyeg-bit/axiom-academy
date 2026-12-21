begin;
do $$
declare tutor uuid; cid uuid; first_section uuid; second_section uuid;
begin
 select id into tutor from public.profiles where role='tutor' order by created_at limit 1;
 if tutor is null then raise exception 'No tutor profile available for demo course'; end if;
 insert into public.courses(slug,title,subtitle,description,language,level,instructor_id,price_egp,status,published_at,learning_points,requirements)
 values('demo-study-skills-delete-anytime','[DEMO] University study skills','A short sample course for testing the Courses platform',
 'This is a demo course for checking the course catalog, curriculum, and learning player. It can be removed after acceptance.',
 'en','beginner',tutor,0,'published',now(),array['Plan a focused study week','Turn lecture notes into review questions'],array['No previous experience needed'])
 on conflict(slug) do nothing;
 select id into cid from public.courses where slug='demo-study-skills-delete-anytime';
 if not exists(select 1 from public.course_sections where course_id=cid) then
  insert into public.course_sections(course_id,title,position) values(cid,'Plan your week',0) returning id into first_section;
  insert into public.course_sections(course_id,title,position) values(cid,'Review what you learned',1) returning id into second_section;
  insert into public.lectures(section_id,course_id,title,type,position,body,is_preview) values
   (first_section,cid,'Welcome and course map','text',0,'This demo shows how a short course is organized. Choose a lesson from the list and mark it complete when you finish.',true),
   (first_section,cid,'Build a weekly plan','text',1,'Choose two focused blocks for each subject. Add one short review block after every lecture.',false),
   (second_section,cid,'Make useful review questions','text',0,'Turn each important idea from your notes into a question. Try answering without looking, then check your notes.',false);
 end if;
end $$;
commit;
