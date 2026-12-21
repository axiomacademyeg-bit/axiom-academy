begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare cid uuid:=gen_random_uuid(); lid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); n integer;
begin
 insert into courses(id,slug,title,instructor_id) values(cid,'token-test','Token test','00000000-0000-0000-0000-0000000000b1');
 insert into course_sections(id,course_id,title) values(sid,cid,'Section');
 insert into lectures(id,section_id,course_id,title,type) values(lid,sid,cid,'Video','video');
 for n in 1..30 loop
  if not claim_course_token('00000000-0000-0000-0000-0000000000c1',lid) then raise exception 'blocked at %',n; end if;
 end loop;
 if claim_course_token('00000000-0000-0000-0000-0000000000c1',lid) then raise exception 'allowed 31st token'; end if;
 if (select count from course_token_limits where lecture_id=lid)<>30 then raise exception 'count exceeded quota'; end if;
 update course_token_limits set minute_at=now()-interval '2 days' where lecture_id=lid;
 if prune_course_token_limits()<>1 then raise exception 'cleanup failed'; end if;
end $$;
rollback;
