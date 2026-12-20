begin;
do $$
declare st uuid; tut uuid; adm uuid; sid uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); r jsonb; state text; blocked boolean; at_time timestamptz:=now()+interval '110 days';
begin
 select id into st from profiles where role='student' limit 1;
 select id into tut from profiles where role='tutor' limit 1;
 select id into adm from profiles where role='admin' limit 1;
 update profiles set trial_used=false where id=st;
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status) values(sid,st,tut,at_time,60,'requested');
 perform coordinate_session(sid,st,0,'start');
 perform coordinate_session(sid,tut,1,'accept');
 foreach state in array array['none','awaiting_price','link_sent','proof_submitted','rejected','pay_later','free','paid','trial'] loop
   update sessions set payment_state=state, payment_amount=0, owed_hours=null, free_reason=null, is_trial=false,trial_minutes=0 where id=sid;
   r:=coordinate_session(sid,adm,1,'resolve',at_time);
   if r->>'error' is distinct from 'payment_choice_required' then raise exception 'unguarded state %: %',state,r; end if;
 end loop;
 -- Manual override is agreement only.
 update sessions set payment_state='none' where id=sid;
 r:=coordinate_session(sid,adm,1,'set_time',at_time+interval '1 day');
 if r->>'action'<>'agreed' or (select schedule_state from sessions where id=sid)<>'awaiting_admin' then raise exception 'manual override confirmed'; end if;
 update sessions set payment_state='pay_later',owed_hours=1 where id=sid;
 r:=coordinate_session(sid,adm,1,'resolve',at_time+interval '1 day');
 if r->>'action'<>'accept' then raise exception 'explicit debt refused %',r; end if;
 -- Confirmation rechecks payment, even after approval.
 update sessions set payment_state='none',owed_hours=null where id=sid;
 blocked:=false;
 begin perform claim_session_confirmation(sid,1); exception when others then blocked:=sqlerrm like '%payment_choice_required%'; end;
 if not blocked then raise exception 'claim bypass'; end if;
 update sessions set payment_state='free',free_reason='Scholarship' where id=sid;
 if not claim_session_confirmation(sid,1) then raise exception 'valid choice claim refused'; end if;
 update sessions set schedule_state='confirmed' where id=sid;
 -- Legacy confirmed sessions remain usable without a retroactive payment choice.
 update sessions set payment_state='none',free_reason=null where id=sid;
 update sessions set notes='legacy confirmed session still editable' where id=sid;

 -- Trial selection is not consumption. Cancellation before a Zoom event preserves eligibility.
 update sessions set status='cancelled' where id=sid;
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status,is_trial,trial_minutes,payment_state)
 values(other,st,tut,at_time+interval '5 days',60,'requested',true,20,'trial');
 if mark_trial_started(other) then raise exception 'trial consumed without Zoom'; end if;
 if (select trial_used from profiles where id=st) then raise exception 'trial consumed at selection'; end if;
 update sessions set status='cancelled' where id=other;
 insert into session_events(dedupe_key,session_id,meeting_id,kind,role,at) values('trial-cancelled',other,'trial-test','meeting.started','system',now());
 if mark_trial_started(other) then raise exception 'cancelled trial consumed'; end if;
 update sessions set status='requested' where id=other;
 if not mark_trial_started(other) then raise exception 'Zoom start failed to consume trial'; end if;
 if not (select trial_used from profiles where id=st) or (select trial_started_at from sessions where id=other) is null then raise exception 'actual start missing'; end if;
 if mark_trial_started(other) then raise exception 'duplicate Zoom consumes twice'; end if;

 -- Tutors cannot see their internal trial setting; students cannot set their trial-used flag.
 perform set_config('request.jwt.claims',json_build_object('sub',tut,'role','authenticated')::text,true);
 set local role authenticated;
 if exists(select 1 from tutors) then raise exception 'tutor sees internal settings'; end if;
 reset role;
 perform set_config('request.jwt.claims',json_build_object('sub',st,'role','authenticated')::text,true);
 set local role authenticated;
 blocked:=false;
 begin update profiles set trial_used=false where id=st; exception when others then blocked:=true; end;
 if not blocked then raise exception 'student changed trial flag'; end if;
 reset role;
end $$;
rollback;
