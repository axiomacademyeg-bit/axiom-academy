begin;
do $$
declare a uuid; b uuid; c uuid; sid uuid:=gen_random_uuid(); code text; r jsonb; n int;
begin
 select id into a from profiles where role='student' order by id limit 1;
 select id into b from profiles where role='student' and id<>a order by id limit 1;
 select id into c from profiles where role='student' and id not in (a,b) order by id limit 1;
 if b is null then raise exception 'test needs 2 students in the seed'; end if;
 -- a group of 2: organizer is seated, code is made, count is 1
 insert into sessions(id,student_id,starts_at,duration,status,is_group,group_size) values(sid,a,now()+interval '5 days',60,'requested',true,2);
 select invite_code, student_count into code, n from sessions where id=sid;
 if code is null or length(code)<10 or n<>1 then raise exception 'code/count wrong: % %', code, n; end if;
 if (select count(*) from session_participants where session_id=sid and student_id=a)<>1 then raise exception 'organizer not seated'; end if;
 -- a friend joins, twice is harmless, a third is refused (full)
 r := join_group_session(code,b); if not (r->>'ok')::bool then raise exception 'join failed %', r; end if;
 r := join_group_session(code,b); if not (r->>'already')::bool then raise exception 'repeat should be already %', r; end if;
 if (select student_count from sessions where id=sid)<>2 then raise exception 'count not 2'; end if;
 if c is not null then
  r := join_group_session(code,c); if r->>'error'<>'full' then raise exception 'expected full, got %', r; end if;
 end if;
 -- unknown code, and a session starting within 12h is closed
 if join_group_session('nope',b)->>'error'<>'not_found' then raise exception 'not_found expected'; end if;
 update sessions set starts_at=now()+interval '6 hours' where id=sid;
 delete from session_participants where session_id=sid and student_id=b;
 if join_group_session(code,b)->>'error'<>'closed' then raise exception 'closed expected'; end if;
 -- the organizer may still add a friend inside the 12 hours, but never after the class started
 if not (join_group_session(code,b,true)->>'ok')::bool then raise exception 'organizer add inside 12h refused'; end if;
 delete from session_participants where session_id=sid and student_id=b;
 update sessions set starts_at=now()-interval '5 minutes' where id=sid;
 if join_group_session(code,b,true)->>'error'<>'closed' then raise exception 'organizer add after start allowed'; end if;
 update sessions set starts_at=now()+interval '6 hours' where id=sid;
 -- turning a solo session into a group (admin path) makes the code and seats the organizer
 insert into sessions(id,student_id,starts_at,duration,status) values('00000000-0000-0000-0000-0000000000aa',a,now()+interval '7 days',60,'requested');
 update sessions set is_group=true, group_size=4 where id='00000000-0000-0000-0000-0000000000aa';
 if (select invite_code from sessions where id='00000000-0000-0000-0000-0000000000aa') is null then raise exception 'no code after conversion'; end if;
 if (select count(*) from session_participants where session_id='00000000-0000-0000-0000-0000000000aa')<>1 then raise exception 'organizer not seated after conversion'; end if;
 -- a friend's confirmed seat payment lands in payments once, under the friend's own account
 update session_participants set pay_state='awaiting', pay_amount=150 where session_id=sid and student_id=a and false;
 delete from session_participants where session_id=sid and student_id=b;
 insert into session_participants(session_id,student_id,pay_state,pay_amount) values(sid,b,'proof_submitted',150);
 update session_participants set pay_state='paid', paid_at=now() where session_id=sid and student_id=b;
 update session_participants set pay_state='paid' where session_id=sid and student_id=b;
 if (select count(*) from payments where student_id=b and amount=150 and status='paid' and package like 'S-%')<>1 then raise exception 'friend payment not recorded exactly once'; end if;
 if (select count(*) from payments where student_id=a and amount=150)<>0 then raise exception 'organizer must not get a friend payment'; end if;
 -- invalid sizes are rejected
 begin insert into sessions(student_id,starts_at,duration,status,is_group,group_size) values(a,now()+interval '9 days',60,'requested',true,9); raise exception 'size 9 accepted';
 exception when check_violation then null; end;
 begin insert into sessions(student_id,starts_at,duration,status,is_group,group_size) values(a,now()+interval '9 days',60,'requested',false,3); raise exception 'solo with size accepted';
 exception when check_violation then null; end;
end $$;
do $$ begin
  if not has_table_privilege('authenticated','public.session_participants','select') then raise exception 'students cannot read their group seats'; end if;
  if has_table_privilege('anon','public.session_participants','select') then raise exception 'anon can read group seats'; end if;
end $$;
rollback;
