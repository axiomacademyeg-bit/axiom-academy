-- Repair only timer escalations produced by the old maintenance job. Preserve explicit
-- conflicts, round-limit escalations, staff edits and failed Zoom finalizations.
with recovered as (
 update public.session_coordination c set state='open', updated_at=now()
 from public.sessions s
 where s.id=c.session_id and s.status='scheduled' and s.schedule_state='needs_admin'
 and s.tutor_id=c.tutor_id and s.student_id=c.student_id and c.state='needs_admin'
 and exists(select 1 from public.session_coordination_jobs j where j.session_id=c.session_id and j.revision=c.revision and j.kind='admin')
 and not exists(select 1 from public.session_coordination_events e where e.session_id=c.session_id and e.revision=c.revision and e.kind in ('escalate','manual_agreement'))
 and not exists(select 1 from public.session_coordination_jobs j where j.session_id=c.session_id and j.revision in (c.revision,c.revision-1) and j.kind='finish')
 returning c.session_id,c.rounds,c.revision
), restored as (
 update public.sessions s set schedule_state=case when r.rounds=0 then 'awaiting_tutor' else 'negotiating' end
 from recovered r where s.id=r.session_id returning s.id
)
insert into public.session_coordination_events(session_id,revision,kind,payload)
select r.session_id,r.revision,'timer_recovery','{"reason":"Urgent or inactive bookings remain open for participant replies"}'::jsonb
from recovered r join restored s on s.id=r.session_id;

-- Resume a recent unanswered rescheduling request through the production outbox.
alter table public.session_coordination_jobs drop constraint session_coordination_jobs_kind_check;
alter table public.session_coordination_jobs add constraint session_coordination_jobs_kind_check
 check(kind in ('offer','finish','admin','clarify'));

insert into public.session_coordination_events(session_id,revision,actor,kind,payload)
select c.session_id,c.revision,i.profile_id,'reply',jsonb_build_object('text',left(i.body,2000),'received_at',i.received_at,'source_wa_message_id',i.wa_message_id,'action','clarify')
from public.session_coordination c
join lateral (
 select i.* from public.whatsapp_inbox i
 where i.profile_id=case when c.expected_party='tutor' then c.tutor_id else c.student_id end
 and i.kind='text' and i.body is not null and i.received_at>now()-interval '1 hour'
 and i.received_at>(select max(e.created_at) from public.session_coordination_events e where e.session_id=c.session_id and e.kind='started')
 order by i.received_at desc limit 1
) i on true
where c.state='open' and exists(select 1 from public.session_coordination_events e where e.session_id=c.session_id and e.revision=c.revision and e.kind='timer_recovery')
and i.body ~* '(بعد.*بكر|غد|tomorrow|change|نخلي|موعد|ميعاد)';

insert into public.session_coordination_jobs(session_id,revision,kind)
select c.session_id,c.revision,'clarify' from public.session_coordination c
where c.state='open' and exists(select 1 from public.session_coordination_events e
 where e.session_id=c.session_id and e.revision=c.revision and e.kind='reply' and e.payload ? 'source_wa_message_id'
 and e.created_at>now()-interval '5 minutes')
on conflict(session_id,revision,kind) do nothing;
