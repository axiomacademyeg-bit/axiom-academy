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

-- Scenario 48: a student deletes their account with classes booked
begin;
do $$
declare s uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); t uuid := gen_random_uuid();
 subj uuid; solo uuid := gen_random_uuid(); grp uuid := gen_random_uuid(); past uuid := gen_random_uuid(); n record;
begin
 perform set_config('request.jwt.claims', '{}', true); perform set_config('request.jwt.claim.sub', '', true);
 insert into auth.users (id) values (s), (s2), (t);
 insert into public.profiles (id, role, full_name) values (s, 'student', 'Leaving'), (s2, 'student', 'Classmate'), (t, 'tutor', 'Tutor')
   on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
 insert into subjects(student_id,title) values(s,'Thermo') returning id into subj;
 set local session_replication_role = replica;   -- seed approved, confirmed classes as they exist live
 insert into sessions(id,student_id,tutor_id,subject_id,starts_at,duration,status,zoom_meeting_id,admin_approval_status,lifecycle_state) values(solo,s,t,subj,now()+interval '2 days',60,'scheduled','999001','APPROVED','CONFIRMED');
 insert into sessions(id,student_id,tutor_id,subject_id,starts_at,duration,status,is_group,group_size,admin_approval_status,lifecycle_state) values(grp,s,t,subj,now()+interval '3 days',60,'scheduled',true,3,'APPROVED','CONFIRMED');
 insert into session_participants(session_id,student_id,joined_at) values(grp,s,now()-interval '1 hour'),(grp,s2,now());
 insert into sessions(id,student_id,tutor_id,subject_id,starts_at,duration,status) values(past,s,t,subj,now()-interval '5 days',60,'completed');
 set local session_replication_role = origin;
 perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
 perform set_config('request.jwt.claim.sub', s::text, true);
 perform delete_my_account();
 if exists(select 1 from auth.users where id=s) then raise exception 'account not deleted'; end if;
 -- the solo class is gone, its Zoom meeting queued for deletion, and a notice waits for the tutor
 if exists(select 1 from sessions where id=solo) then raise exception 'solo class survived'; end if;
 if not exists(select 1 from zoom_revocations where meeting_id='999001' and status='pending') then raise exception 'zoom not queued'; end if;
 select * into n from account_deletion_notices where session_id=solo;
 if n.kind<>'cancelled' or n.tutor_id<>t or n.subject<>'Thermo' or n.student_name<>'Leaving' then raise exception 'bad solo notice: %', row_to_json(n); end if;
 -- the group class stays, now organised by the classmate
 if (select student_id from sessions where id=grp) is distinct from s2 then raise exception 'group class not handed over'; end if;
 if not exists(select 1 from account_deletion_notices where session_id=grp and kind='handed_over' and new_owner=s2) then raise exception 'no hand-over notice'; end if;
 -- past classes make no notice
 if exists(select 1 from account_deletion_notices where session_id=past) then raise exception 'notice for a past class'; end if;
end $$;
rollback;

-- Scenario 45: a student rates their own finished class only; changing a rating re-opens the admin alert
begin;
do $$
declare s uuid := gen_random_uuid(); other uuid := gen_random_uuid(); done uuid := gen_random_uuid(); open_ uuid := gen_random_uuid(); theirs uuid := gen_random_uuid(); ok boolean;
begin
 perform set_config('request.jwt.claims', '{}', true); perform set_config('request.jwt.claim.sub', '', true);
 insert into auth.users (id) values (s), (other);
 insert into public.profiles (id, role, full_name) values (s, 'student', 'Rater'), (other, 'student', 'Other') on conflict (id) do update set role = excluded.role;
 set local session_replication_role = replica;
 insert into sessions(id,student_id,starts_at,duration,status) values (done,s,now()-interval '2 days',60,'completed'),(open_,s,now()+interval '2 days',60,'requested'),(theirs,other,now()-interval '2 days',60,'completed');
 set local session_replication_role = origin;
 perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
 perform set_config('request.jwt.claim.sub', s::text, true);
 set local role authenticated;
 insert into session_ratings(session_id,student_id,stars) values (done,s,2);
 begin insert into session_ratings(session_id,student_id,stars) values (open_,s,5); ok := false; exception when others then ok := true; end;
 if not ok then raise exception 'rated a class that has not happened'; end if;
 begin insert into session_ratings(session_id,student_id,stars) values (theirs,s,1); ok := false; exception when others then ok := true; end;
 if not ok then raise exception 'rated another student''s class'; end if;
 begin insert into session_ratings(session_id,student_id,stars,alerted_at) values (theirs,s,1,now()); ok := false; exception when others then ok := true; end;
 if not ok then raise exception 'student set alerted_at'; end if;
 reset role;
 update session_ratings set alerted_at = now() where session_id = done;
 update session_ratings set comment = 'the tutor was late' where session_id = done;
 if (select alerted_at from session_ratings where session_id = done) is not null then raise exception 'a changed rating did not re-alert'; end if;
end $$;
rollback;

-- Scenario 46: "same tutor again" keeps a tutor who taught the student; any other tutor is quietly dropped
begin;
do $$
declare s uuid := gen_random_uuid(); t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); past uuid := gen_random_uuid(); a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
begin
 perform set_config('request.jwt.claims', '{}', true); perform set_config('request.jwt.claim.sub', '', true);
 insert into auth.users (id) values (s), (t1), (t2);
 insert into public.profiles (id, role, full_name) values (s, 'student', 'Again'), (t1, 'tutor', 'Taught'), (t2, 'tutor', 'Stranger') on conflict (id) do update set role = excluded.role;
 set local session_replication_role = replica;
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status,finished_at) values (past,s,t1,now()-interval '3 days',60,'completed',now()-interval '3 days');
 set local session_replication_role = origin;
 insert into sessions(id,student_id,starts_at,duration,status,preferred_tutor_id) values (a,s,now()+interval '4 days',60,'requested',t1);
 insert into sessions(id,student_id,starts_at,duration,status,preferred_tutor_id) values (b,s,now()+interval '5 days',60,'requested',t2);
 if (select preferred_tutor_id from sessions where id=a) is distinct from t1 then raise exception 'tutor who taught the student was dropped'; end if;
 if (select preferred_tutor_id from sessions where id=b) is not null then raise exception 'a tutor who never taught the student was kept'; end if;
end $$;
rollback;
