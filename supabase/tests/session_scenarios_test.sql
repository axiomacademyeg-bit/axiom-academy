begin;
do $$
declare a uuid; sid uuid := gen_random_uuid(); r record;
begin
 select id into a from profiles where role='student' order by id limit 1;
 insert into sessions(id,student_id,starts_at,duration,status) values(sid,a,now()+interval '3 days',60,'requested');
 update sessions set watchdog_alerted_at=now(), reminder_sent_at=now(), readiness_reminder_sent_at=now(), notes_asked_at=now(),
   notes_reminders=3, overrun_alerted_at=now() where id=sid;
 insert into session_incidents(session_id,kind,step) values(sid,'student_report','reported');
 -- a new time: every per-time stamp is cleared and the open incident is closed
 update sessions set starts_at=now()+interval '4 days' where id=sid;
 select * into r from sessions where id=sid;
 if r.watchdog_alerted_at is not null or r.reminder_sent_at is not null or r.readiness_reminder_sent_at is not null
    or r.notes_asked_at is not null or r.notes_reminders<>0 or r.overrun_alerted_at is not null then
   raise exception 'time change did not reset the session state';
 end if;
 if exists(select 1 from session_incidents where session_id=sid and status='open') then raise exception 'incident still open after reschedule'; end if;
 -- an unrelated update keeps the stamps
 update sessions set watchdog_alerted_at=now() where id=sid;
 update sessions set request_note='x' where id=sid;
 if (select watchdog_alerted_at from sessions where id=sid) is null then raise exception 'reset fired without a time change'; end if;
 -- cancelling stamps when, who, and marks it unhandled
 update sessions set status='cancelled' where id=sid;
 select * into r from sessions where id=sid;
 if r.cancelled_at is null or r.cancel_reason<>'system' or r.cancel_handled_at is not null then
   raise exception 'cancel not stamped: % % %', r.cancelled_at, r.cancel_reason, r.cancel_handled_at;
 end if;
 -- an explicit reason is kept
 update sessions set status='requested', cancel_reason=null where id=sid;
 update sessions set status='cancelled', cancel_reason='expired' where id=sid;
 if (select cancel_reason from sessions where id=sid)<>'expired' then raise exception 'explicit reason overwritten'; end if;
end $$;
rollback;

-- Scenario 3: a student's second request for the same subject near the same time is refused with the first one's id
begin;
do $$
declare a uuid; subj uuid; first uuid; msg text;
begin
 select id into a from profiles where role='student' order by id limit 1;
 insert into subjects(student_id,title) values(a,'Dup test') returning id into subj;
 perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
 perform set_config('request.jwt.claim.sub', a::text, true);
 insert into sessions(student_id,subject_id,starts_at,duration,status) values(a,subj,now()+interval '2 days',60,'requested') returning id into first;
 begin
  insert into sessions(student_id,subject_id,starts_at,duration,status) values(a,subj,now()+interval '2 days 1 hour',60,'requested');
  raise exception 'duplicate accepted';
 exception when others then msg := sqlerrm;
 end;
 if msg <> 'duplicate_request:'||first then raise exception 'wrong error: %', msg; end if;
 -- the second request's note joins the first
 perform merge_request_note(first, 'Chapter 4 please');
 perform merge_request_note(first, 'Chapter 4 please');
 if (select request_note from sessions where id=first) <> 'Chapter 4 please' then raise exception 'note not merged once: %', (select request_note from sessions where id=first); end if;
 -- another time far away, or a group class, is a new request
 insert into sessions(student_id,subject_id,starts_at,duration,status) values(a,subj,now()+interval '5 days',60,'requested');
 insert into sessions(student_id,subject_id,starts_at,duration,status,is_group,group_size) values(a,subj,now()+interval '2 days',60,'requested',true,2);
 -- a cancelled request does not block booking the same time again
 update sessions set status='cancelled' where id=first;
 insert into sessions(student_id,subject_id,starts_at,duration,status) values(a,subj,now()+interval '2 days',60,'requested');
end $$;
rollback;
