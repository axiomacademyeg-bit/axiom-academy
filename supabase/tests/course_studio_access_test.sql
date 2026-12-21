begin;
do $$
declare cid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); n integer; denied boolean;
begin
 perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}',true);set local role authenticated;
 denied:=false;begin insert into courses(id,slug,title,instructor_id) values(cid,'student-forbidden','Test','00000000-0000-0000-0000-0000000000c1');exception when others then denied:=true;end;
 if not denied then raise exception 'student created course';end if;
 reset role;
 perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);set local role authenticated;
 insert into courses(slug,title,instructor_id) values('tutor-draft','Test','00000000-0000-0000-0000-0000000000b1') returning id into cid;
 insert into course_sections(id,course_id,title) values(sid,cid,'Section');
 insert into lectures(section_id,course_id,title,type,body) values(sid,cid,'Introduction','text','Body');
 reset role;perform set_config('request.jwt.claims','{}',true);
 update courses set status='published',published_at=now() where id=cid;
 perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);set local role authenticated;
 update courses set title='Changed' where id=cid;
 get diagnostics n=row_count;
 if n<>0 then raise exception 'tutor changed published course';end if;
 reset role;
end $$;
rollback;
