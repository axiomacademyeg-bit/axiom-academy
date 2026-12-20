begin;
do $$
declare sid uuid:=gen_random_uuid(); student uuid; tutor uuid; owner uuid; r jsonb; rev integer;
begin
 select id into student from profiles where role='student' limit 1;
 select id into tutor from profiles where role='tutor' limit 1;
 select id into owner from profiles where role='admin' limit 1;
 if student is null or tutor is null or owner is null then raise exception 'approval test fixtures missing'; end if;
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status)
 values(sid,student,tutor,now()+interval '71 days',60,'requested');
 perform coordinate_session(sid,student,0,'start');
 -- Even the old transaction-local bypass flag must not grant approval.
 perform set_config('academy.admin_approved','1',true);
 r:=coordinate_session(sid,tutor,1,'accept');
 if r->>'action'<>'agreed' then raise exception 'tutor agreement did not await admin'; end if;
 if (select status<>'requested' or schedule_state<>'awaiting_admin' or admin_approval_status<>'PENDING' or zoom_link is not null from sessions where id=sid)
 then raise exception 'unapproved session was finalized'; end if;
 if exists(select 1 from session_coordination_jobs where session_id=sid and kind='finish') then raise exception 'finish job created without approval'; end if;
 if not exists(select 1 from session_coordination_jobs where session_id=sid and kind='approval') then raise exception 'admin request missing'; end if;
 r:=coordinate_session(sid,tutor,1,'accept');
 if r->>'error'<>'stale_offer' then raise exception 'duplicate tutor acceptance was not rejected'; end if;
 if claim_session_confirmation(sid,1) then raise exception 'unapproved Zoom claim succeeded'; end if;
 begin
  update sessions set status='scheduled' where id=sid;
  raise exception 'direct scheduling bypassed gate';
 exception when insufficient_privilege then null; end;
 begin
  update sessions set schedule_state='confirmed',zoom_link='https://zoom.us/j/test' where id=sid;
  raise exception 'direct link write bypassed gate';
 exception when insufficient_privilege then null; end;
 begin
  update sessions set admin_approval_status='APPROVED',admin_approved_by=owner,admin_approved_at=now(),admin_approval_revision=1 where id=sid;
  raise exception 'row update forged admin approval';
 exception when insufficient_privilege then null; end;
 r:=coordinate_session(sid,tutor,1,'resolve',now()+interval '71 days');
 if r->>'error'<>'invalid_resolution' then raise exception 'tutor approved own session'; end if;
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid;
 r:=coordinate_session(sid,owner,99,'resolve',now()+interval '71 days');
 if r->>'error'<>'invalid_resolution' then raise exception 'stale approval was accepted'; end if;
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid;
 r:=coordinate_session(sid,owner,1,'resolve',now()+interval '71 days');
 if r->>'action'<>'accept' then raise exception 'explicit owner approval did not schedule'; end if;
 if (select admin_approval_status<>'APPROVED' or admin_approved_by<>owner or admin_approval_revision<>1 or status<>'scheduled' from sessions where id=sid)
 then raise exception 'approval audit evidence missing'; end if;
 if not claim_session_confirmation(sid,1) or claim_session_confirmation(sid,1) then raise exception 'confirmation claim not exactly once'; end if;
 update sessions set payment_state='free', free_reason='Approval test fixture' where id=sid;
 r:=coordinate_session(sid,owner,1,'resolve',now()+interval '71 days');
 if r->>'error'<>'invalid_resolution' then raise exception 'duplicate approval scheduled again'; end if;
 update sessions set zoom_link='https://zoom.us/j/test',schedule_state='confirmed' where id=sid;
 update sessions set starts_at=starts_at+interval '1 day' where id=sid;
 if (select admin_approval_status<>'PENDING' or zoom_link is not null or admin_approved_by is not null or schedule_state='confirmed' from sessions where id=sid)
 then raise exception 'slot edit retained stale approval'; end if;
 if claim_session_confirmation(sid,1) then raise exception 'old approval survived slot edit'; end if;
 if has_function_privilege('authenticated','public.claim_session_confirmation(uuid,integer)','EXECUTE') then raise exception 'unsafe confirmation claim grant'; end if;
end $$;
rollback;
