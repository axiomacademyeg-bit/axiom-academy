begin;
do $$
declare sid uuid:=gen_random_uuid(); sid2 uuid:=gen_random_uuid(); sid3 uuid:=gen_random_uuid(); student uuid; tutor uuid; owner uuid; r jsonb; c session_coordination; soon timestamptz:=now()+interval '6 minutes'; far timestamptz:=now()+interval '25 days';
begin
 select id into student from profiles where role='student' limit 1;
 select id into tutor from profiles where role='tutor' limit 1;
 select id into owner from profiles where role='admin' limit 1;
 -- Accepting a time minutes away is an agreement the admin sees and can approve.
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status) values(sid,student,tutor,now()+interval '3 hours',60,'requested');
 perform coordinate_session(sid,student,0,'start');
 perform coordinate_session(sid,tutor,1,'propose',now()+interval '11 minutes');
 update session_coordination set proposed_at=soon where session_id=sid;
 r:=coordinate_session(sid,student,2,'accept');
 select * into c from session_coordination where session_id=sid;
 if r->>'action'<>'agreed' or c.state<>'agreed' or c.agreed_at is null then raise exception 'late acceptance hidden: % %', r, c.state; end if;
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid;
 r:=coordinate_session(sid,owner,2,'resolve',soon);
 if r->>'action'<>'accept' or (select schedule_state from sessions where id=sid)<>'applying' then raise exception 'admin approval refused: %', r; end if;
 -- Zoom failed: the agreement stays, so approving again is enough.
 update session_coordination set state='needs_admin', revision=3 where session_id=sid;
 select * into c from session_coordination where session_id=sid;
 if c.agreed_at is null or c.review_reason<>'finish_failed' then raise exception 'agreement lost after a failed finish'; end if;
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid;
 r:=coordinate_session(sid,owner,3,'resolve',soon);
 if r->>'action'<>'accept' then raise exception 'retry refused: %', r; end if;
 -- The time passed before the answer.
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status) values(sid2,student,tutor,far,60,'requested');
 perform coordinate_session(sid2,student,0,'start');
 update session_coordination set proposed_at=now()-interval '1 minute' where session_id=sid2;
 insert into session_coordination_jobs(session_id,revision,kind,status) values(sid2,1,'admin','sent');
 r:=coordinate_session(sid2,tutor,1,'accept');
 select * into c from session_coordination where session_id=sid2;
 if c.state<>'needs_admin' or c.agreed_at is null or c.review_reason<>'time_passed' then raise exception 'passed time not explained'; end if;
 if not exists(select 1 from session_coordination_events where session_id=sid2 and kind='accept' and actor=tutor) then raise exception 'acceptance missing from history'; end if;
 if (select status from session_coordination_jobs where session_id=sid2 and kind='admin')<>'pending' then raise exception 'admin not alerted again'; end if;
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid2;
 r:=coordinate_session(sid2,owner,1,'resolve',now()-interval '1 minute');
 if r->>'error'<>'time_passed' then raise exception 'passed time not refused: %', r; end if;
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid2;
 r:=coordinate_session(sid2,owner,1,'resolve',far);
 if r->>'action'<>'accept' then raise exception 'admin time refused: %', r; end if;
 -- A clash is named, and nothing changes.
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status) values(sid3,student,tutor,far+interval '5 days',60,'requested');
 perform coordinate_session(sid3,student,0,'start');
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid3;
 r:=coordinate_session(sid3,owner,1,'resolve',far+interval '30 minutes');
 if r->>'error'<>'clash' or (select state from session_coordination where session_id=sid3)<>'open' then raise exception 'clash not named: %', r; end if;
 -- A new proposal needs a new agreement.
 update session_coordination set agreed_at=now() where session_id=sid3;
 perform coordinate_session(sid3,tutor,1,'propose',far+interval '6 days');
 if (select agreed_at from session_coordination where session_id=sid3) is not null then raise exception 'old agreement kept'; end if;
 -- The admin sets the time by hand: the agreement is recorded and kept (the trigger must not clear it).
 select revision into c.revision from session_coordination where session_id=sid3;
 r:=coordinate_session(sid3,owner,c.revision,'set_time',far+interval '8 days');
 select * into c from session_coordination where session_id=sid3;
 if r->>'action'<>'agreed' or c.state<>'agreed' or c.agreed_at is null or c.proposed_at<>far+interval '8 days' then raise exception 'manual time not agreed: % %', r, c.agreed_at; end if;
end $$;
rollback;
