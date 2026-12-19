-- Two sessions between the same student and tutor are negotiated side by side; a duplicate of the same time replaces the old one.
begin;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); student uuid; tutor uuid; at timestamptz:=now()+interval '31 days';
begin
 select id into student from profiles where role='student' limit 1;
 select id into tutor from profiles where role='tutor' limit 1;
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status) values(a,student,tutor,at,60,'requested'),(b,student,tutor,at+interval '1 day',60,'requested'),(d,student,tutor,at,60,'requested');
 perform coordinate_session(a,student,0,'start'); perform coordinate_session(b,student,0,'start');
 if (select count(*) from session_coordination where session_id in (a,b) and state='open')<>2 then raise exception 'FAIL: the second booking closed the first negotiation'; end if;
 perform coordinate_session(d,student,0,'start');
 if (select state from session_coordination where session_id=a)<>'done' then raise exception 'FAIL: duplicate request still open twice'; end if;
 if (select state from session_coordination where session_id=b)<>'open' then raise exception 'FAIL: unrelated booking closed'; end if;
end $$;
rollback;
