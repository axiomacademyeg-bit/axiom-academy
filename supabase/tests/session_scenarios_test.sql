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
