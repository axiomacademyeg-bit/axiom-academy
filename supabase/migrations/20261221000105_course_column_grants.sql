begin;
-- A tutor proposes a price on a draft; publishing and commercial metrics stay server-owned.
revoke insert, update on public.courses from authenticated;
grant insert (slug,title,subtitle,description,language,level,category_id,cover_path,learning_points,requirements,price_egp,trailer_lecture_id,instructor_id)
 on public.courses to authenticated;
grant update (title,subtitle,description,language,level,category_id,cover_path,learning_points,requirements,price_egp,trailer_lecture_id)
 on public.courses to authenticated;
commit;
