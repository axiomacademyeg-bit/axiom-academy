-- The chat opens only after a real first session, and the waiting clock follows questions and answers.
begin;
do $$
declare st uuid; tu uuid; th uuid; m1 uuid; m2 uuid; m3 uuid;
begin
 select id into st from profiles where role='student' limit 1; select id into tu from profiles where role='tutor' limit 1;
 delete from sessions where student_id=st and tutor_id=tu;
 insert into sessions(student_id,tutor_id,starts_at,duration,status) values(st,tu,now()+interval '2 days',60,'requested');
 perform support_open_threads(st);
 if exists(select 1 from support_threads where student_id=st and tutor_id=tu) then raise exception 'FAIL: open before the first session'; end if;
 insert into sessions(student_id,tutor_id,starts_at,duration,status) values(st,tu,now()-interval '90 days',60,'completed');
 perform support_open_threads(st); perform support_open_threads(tu);
 select id into strict th from support_threads where student_id=st and tutor_id=tu;
 insert into support_messages(thread_id,sender,kind,body,created_at) values(th,'student','text','q1',now()-interval '40 min') returning id into m1;
 if not (support_deliver(m1,'q1',true)->>'ok')::boolean then raise exception 'FAIL: deliver'; end if;
 if (support_deliver(m1,'q1',true)->>'ok')::boolean then raise exception 'FAIL: delivered twice'; end if;
 update support_threads set waiting_since=now()-interval '40 min', reminded_at=now() where id=th;
 insert into support_messages(thread_id,sender,kind,body,created_at) values(th,'tutor','text','a1',now()-interval '10 min') returning id into m2;
 -- a second question arrives after the answer was written but before it is published
 insert into support_messages(thread_id,sender,kind,body,created_at) values(th,'student','text','q2',now()-interval '5 min') returning id into m3;
 perform support_deliver(m3,'q2',true); perform support_deliver(m2,'a1',false);
 if (select answer_secs from support_messages where id=m2) not between 1795 and 1805 then raise exception 'FAIL: answer time %',(select answer_secs from support_messages where id=m2); end if;
 if (select waiting_since from support_threads where id=th) is null then raise exception 'FAIL: the newer question stopped waiting'; end if;
 insert into support_messages(thread_id,sender,kind,body) values(th,'tutor','text','a2') returning id into m2; perform support_deliver(m2,'a2',false);
end $$;
rollback;
set role authenticated;
do $$ begin
 begin perform 1 from support_messages; raise exception 'FAIL: direct read allowed'; exception when insufficient_privilege then null; end;
 begin perform support_deliver(gen_random_uuid(),'x',true); raise exception 'FAIL: direct deliver allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
