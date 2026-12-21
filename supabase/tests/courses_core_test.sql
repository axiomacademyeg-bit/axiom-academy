begin;
do $$
declare
 st uuid; other_st uuid; tut uuid; adm uuid; cid uuid:=gen_random_uuid(); sec uuid:=gen_random_uuid(); lec uuid:=gen_random_uuid(); oid uuid:=gen_random_uuid(); coupon uuid:=gen_random_uuid(); n integer; denied boolean;
begin
 select id into st from profiles where role='student' limit 1;
 select id into other_st from profiles where role='student' and id<>st limit 1;
 select id into tut from profiles where role='tutor' limit 1;
 select id into adm from profiles where role='admin' limit 1;
 insert into courses(id,slug,title,instructor_id,status,price_egp,published_at) values(cid,'demo-core-security','Core security',tut,'published',400,now());
 insert into course_sections(id,course_id,title) values(sec,cid,'Section');
 insert into lectures(id,section_id,course_id,title,type,video_key,is_preview) values(lec,sec,cid,'Lecture','video','private-drive-id',false);
 insert into coupons(id,code,percent_off,max_uses) values(coupon,'CORE20',20,1);
 insert into course_orders(id,student_id,course_id,amount_egp,coupon_id,status,payment_method,receipt_path)
  values(oid,st,cid,320,coupon,'awaiting_receipt','vodafone_cash','receipt/path');

 perform set_config('request.jwt.claims','{"role":"anon"}',true);set local role anon;
 if (select count(*) from courses where id=cid)<>1 then raise exception 'anonymous catalog blocked';end if;
 if (select count(*) from lectures where id=lec)<>1 then raise exception 'anonymous outline blocked';end if;
 reset role;

 perform set_config('request.jwt.claims',json_build_object('sub',st,'role','authenticated')::text,true); set local role authenticated;
 if (select count(*) from courses where id=cid)<>1 then raise exception 'published course hidden'; end if;
 if (select count(*) from lectures where id=lec)<>1 then raise exception 'published outline hidden'; end if;
 if has_column_privilege('authenticated','public.lectures','video_key','select') then raise exception 'raw video key exposed'; end if;
 if (select count(*) from coupons)<>0 then raise exception 'coupon exposed'; end if;
 denied:=false;begin update course_orders set status='paid' where id=oid; exception when others then denied:=true;end;
 if not denied and (select status from public.course_orders where id=oid)='paid' then raise exception 'client marked order paid'; end if;
 reset role; perform set_config('request.jwt.claims','{}',true);
 update course_orders set status='paid',reviewed_by=adm,paid_at=now() where id=oid;
 update course_orders set status='paid' where id=oid;
 select count(*) into n from enrollments where student_id=st and course_id=cid;
 if n<>1 then raise exception 'payment duplicated enrollment %',n;end if;
 select count(*) into n from payments where package='COURSE-'||oid::text;
 if n<>1 then raise exception 'payment duplicated ledger %',n;end if;
 perform set_config('request.jwt.claims',json_build_object('sub',st,'role','authenticated')::text,true); set local role authenticated;
 if (select count(*) from lectures where id=lec)<>1 then raise exception 'enrolled lecture hidden';end if;
 if (select count(*) from enrollments where student_id=st and course_id=cid)<>1 then raise exception 'own enrollment hidden';end if;
 reset role;
 perform set_config('request.jwt.claims',json_build_object('sub',other_st,'role','authenticated')::text,true); set local role authenticated;
 if (select count(*) from lectures where id=lec)<>1 then raise exception 'public outline hidden from other student';end if;
 if (select count(*) from course_orders where id=oid)<>0 then raise exception 'other student sees order';end if;
 reset role;
 perform set_config('request.jwt.claims',json_build_object('sub',tut,'role','authenticated')::text,true); set local role authenticated;
 if (select count(*) from course_orders where id=oid)<>0 then raise exception 'instructor sees student receipt';end if;
 if (select count(*) from enrollments where course_id=cid)<>1 then raise exception 'instructor enrollment stats hidden';end if;
 reset role;
 perform set_config('request.jwt.claims',json_build_object('sub',adm,'role','authenticated')::text,true); set local role authenticated;
 if (select count(*) from course_orders where id=oid)<>1 then raise exception 'admin order hidden';end if;
 reset role;
end $$;
rollback;
