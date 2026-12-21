begin;
do $$
declare cid uuid; denied boolean:=false;
begin
 perform set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}',true);
 set local role authenticated;
 insert into courses(slug,title,instructor_id) values('feature-test','Featured','00000000-0000-0000-0000-0000000000b1') returning id into cid;
 begin update courses set featured=true where id=cid; exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'tutor set featured'; end if;
 reset role;
 if (select instructor_display_name from courses where id=cid) is null then raise exception 'instructor label missing'; end if;
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 set local role service_role;
 update courses set featured=true where id=cid;
 if not (select featured from courses where id=cid) then raise exception 'admin feature failed'; end if;
 reset role;
end $$;
rollback;
