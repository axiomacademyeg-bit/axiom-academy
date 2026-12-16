-- Approval is recorded only by coordinate_session(resolve), never by tutor acceptance or row edits.
alter table public.sessions
 add column admin_approval_status text not null default 'PENDING' check(admin_approval_status in ('PENDING','APPROVED')),
 add column admin_approved_by uuid references public.profiles(id),
 add column admin_approved_at timestamptz,
 add column admin_approval_revision integer,
 add column confirmation_claimed_at timestamptz;
alter table public.sessions drop constraint sessions_schedule_state_check;
alter table public.sessions add constraint sessions_schedule_state_check
 check(schedule_state in ('confirmed','awaiting_tutor','negotiating','applying','needs_admin','awaiting_admin'));
alter table public.sessions alter column status set default 'requested';
alter table public.sessions alter column schedule_state set default 'awaiting_tutor';

-- Preserve only verifiable approvals for the current revision/slot. Never infer approval from a Zoom link.
update public.sessions s set admin_approval_status='APPROVED',admin_approved_by=e.actor,
 admin_approved_at=e.created_at,admin_approval_revision=e.revision
from public.session_coordination c, public.session_coordination_events e, public.profiles p
where c.session_id=s.id and e.session_id=s.id and e.revision=c.revision
 and e.kind='manual_agreement' and e.payload->>'result'='accept'
 and (e.payload->>'proposed_at')::timestamptz=s.starts_at
 and p.id=e.actor and p.role='admin' and c.state in ('applying','done');
-- Quarantine unapproved appointments. Existing Zoom meetings are not deleted or ended.
-- Their ids/URLs remain in session_meetings for incident investigation.
update public.sessions set schedule_state=case when schedule_state='confirmed' or schedule_state='applying' then 'needs_admin' else schedule_state end,
 zoom_link=null,tutor_zoom_link=null,zoom_meeting_id=null,zoom_passcode=null
where admin_approval_status='PENDING' and status in ('requested','scheduled');

create function public.enforce_session_admin_approval() returns trigger
language plpgsql security definer set search_path=public as $$
declare recording_approval boolean; changed_slot boolean:=false;
begin
 recording_approval:=exists(select 1 from profiles where role='admin' and id::text=current_setting('academy.approving_admin',true));
 if tg_op='UPDATE' then
  changed_slot:=(new.starts_at,new.duration,new.tutor_id,new.student_id,new.subject_id) is distinct from
   (old.starts_at,old.duration,old.tutor_id,old.student_id,old.subject_id);
  if changed_slot and old.schedule_state='applying' and old.confirmation_claimed_at is not null and not recording_approval then
   raise exception 'confirmation_in_progress' using errcode='42501';
  end if;
  if (new.admin_approval_status,new.admin_approved_by,new.admin_approved_at,new.admin_approval_revision) is distinct from
   (old.admin_approval_status,old.admin_approved_by,old.admin_approved_at,old.admin_approval_revision)
   and new.admin_approval_status='APPROVED' and not recording_approval then
   raise exception 'admin_approval_must_be_explicit' using errcode='42501';
  end if;
 elsif new.admin_approval_status='APPROVED' and not recording_approval then
  raise exception 'admin_approval_must_be_explicit' using errcode='42501';
 end if;
 if changed_slot and not recording_approval then
  new.admin_approval_status:='PENDING'; new.admin_approved_by:=null; new.admin_approved_at:=null; new.admin_approval_revision:=null;
  new.confirmation_claimed_at:=null; new.zoom_link:=null;new.tutor_zoom_link:=null;new.zoom_meeting_id:=null;new.zoom_passcode:=null;
  new.schedule_state:='needs_admin';
 end if;
 if new.admin_approval_status='APPROVED' and (new.admin_approved_by is null or new.admin_approved_at is null or new.admin_approval_revision is null) then
  raise exception 'admin_approval_evidence_required' using errcode='42501';
 end if;
 if new.admin_approval_status<>'APPROVED' and
  (new.zoom_link is not null or new.tutor_zoom_link is not null or new.zoom_meeting_id is not null or new.schedule_state in ('applying','confirmed')
   or (new.status='scheduled' and (tg_op='INSERT' or old.status is distinct from 'scheduled'))) then
  raise exception 'admin_approval_required' using errcode='42501';
 end if;
 return new;
end $$;
-- Run after the existing invalidation trigger, including for service-role writes.
create trigger zz_enforce_session_admin_approval before insert or update on public.sessions
for each row execute function public.enforce_session_admin_approval();

-- Negotiations remain requests until explicit approval schedules them.
create or replace function public.invalidate_session_coordination() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if new.status not in ('requested','scheduled') then
  update session_coordination set state='done',updated_at=now() where session_id=new.id and state<>'done';
 elsif (new.starts_at,new.duration,new.tutor_id,new.student_id,new.subject_id) is distinct from
       (old.starts_at,old.duration,old.tutor_id,old.student_id,old.subject_id)
       and coalesce(current_setting('academy.approving_admin',true),'')='' then
  update session_coordination set state='needs_admin',revision=revision+1,updated_at=now() where session_id=new.id;
  if found then new.schedule_state:='needs_admin'; end if;
 end if;
 return new;
end $$;

create or replace function public.coordinate_session(p_session uuid,p_actor uuid,p_revision integer,p_action text,p_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c session_coordination; s sessions; party text; newstate text; lock_id text;
begin
 if auth.uid() is not null and p_actor is distinct from auth.uid() then return jsonb_build_object('ok',false,'error','wrong_actor'); end if;
 select * into s from sessions where id=p_session for update;
 if not found then raise exception 'session_not_found'; end if;
 select * into c from session_coordination where session_id=p_session for update;
 if p_action='start' then
  if s.tutor_id is null or s.status not in ('requested','scheduled') or s.starts_at<=now() then return jsonb_build_object('ok',false,'error','invalid_session'); end if;
  if c.session_id is not null and c.tutor_id=s.tutor_id and c.proposed_at=s.starts_at and c.state in ('open','agreed','applying','done') then return jsonb_build_object('ok',true); end if;
  insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision,student_consented)
   values(s.id,s.tutor_id,s.student_id,s.starts_at,'tutor',coalesce(c.revision,0)+1,coalesce(p_actor=s.student_id,false))
   on conflict(session_id) do update set tutor_id=excluded.tutor_id,student_id=excluded.student_id,proposed_at=excluded.proposed_at,expected_party='tutor',revision=excluded.revision,rounds=0,state='open',student_consented=coalesce(excluded.student_consented,false),updated_at=now();
  update sessions set schedule_state='awaiting_tutor',admin_approval_status='PENDING',admin_approved_by=null,admin_approved_at=null,admin_approval_revision=null,confirmation_claimed_at=null,zoom_link=null,tutor_zoom_link=null,zoom_meeting_id=null,zoom_passcode=null where id=s.id;
  -- A new booking between the same pair replaces their older unfinished negotiation.
  with old as (update session_coordination set state='done',updated_at=now() where student_id=s.student_id and tutor_id=s.tutor_id and session_id<>s.id and state in ('open','needs_admin') returning session_id,revision)
  insert into session_coordination_events(session_id,revision,kind,payload) select session_id,revision,'superseded',jsonb_build_object('by',s.id) from old;
  insert into session_coordination_events(session_id,revision,actor,kind,payload) select s.id,revision,p_actor,'started',jsonb_build_object('proposed_at',s.starts_at) from session_coordination where session_id=s.id;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='resolve' then
  if not exists(select 1 from profiles where id=p_actor and role='admin') or c.session_id is null or c.revision<>p_revision or c.tutor_id is distinct from s.tutor_id or s.status not in ('requested','scheduled') or c.state not in ('open','needs_admin','agreed') or p_at is null or p_at>now()+interval '180 days' then
   return jsonb_build_object('ok',false,'error','invalid_resolution');
  end if;
  if c.state='agreed' and p_at is distinct from c.proposed_at then return jsonb_build_object('ok',false,'error','stale_agreement'); end if;
  update session_coordination set proposed_at=p_at,state='open',expected_party='tutor',student_consented=true where session_id=s.id;
  perform set_config('academy.approving_admin',p_actor::text,true);
  newstate:=coordinate_session(s.id,c.tutor_id,c.revision,'accept')->>'action';
  perform set_config('academy.approving_admin','',true);
  insert into session_coordination_events(session_id,revision,actor,kind,payload) values(s.id,c.revision,p_actor,'manual_agreement',jsonb_build_object('proposed_at',p_at,'result',newstate));
  return jsonb_build_object('ok',true,'action',newstate);
 end if;
 if c.session_id is null or c.state<>'open' or c.revision<>p_revision or c.tutor_id is distinct from s.tutor_id or s.status not in ('requested','scheduled') then return jsonb_build_object('ok',false,'error','stale_offer'); end if;
 party:=case when p_actor=c.tutor_id then 'tutor' when p_actor=c.student_id then 'student' end;
 if party is null or (party is distinct from c.expected_party and p_action<>'propose') then return jsonb_build_object('ok',false,'error','wrong_party'); end if;
 if p_action='accept' and party='tutor' and not c.student_consented then
  update session_coordination set expected_party='student',revision=revision+1,updated_at=now() where session_id=s.id;
  update sessions set schedule_state='negotiating' where id=s.id;
  insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision+1,'offer') on conflict do nothing;
 elsif p_action='accept' then
  -- Serialize all acceptances involving either participant, across different sessions.
  for lock_id in select x from unnest(array[c.tutor_id::text,c.student_id::text]) x order by x loop
   perform pg_advisory_xact_lock(hashtextextended(lock_id,0));
  end loop;
  if c.proposed_at<now()+interval '10 minutes' or exists(select 1 from sessions x where x.id<>s.id and x.status='scheduled' and (x.tutor_id=c.tutor_id or x.student_id=c.student_id) and tstzrange(x.starts_at,x.starts_at+make_interval(mins=>x.duration),'[)') && tstzrange(c.proposed_at,c.proposed_at+make_interval(mins=>s.duration),'[)')) then
   p_action:='escalate';
  else
   if not exists(select 1 from profiles where id::text=current_setting('academy.approving_admin',true) and role='admin') then
    -- Both sides agreed: the owner approves before anything is booked.
    update session_coordination set state='agreed',updated_at=now() where session_id=s.id;
    update sessions set schedule_state='awaiting_admin' where id=s.id;
    insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision,'approval') on conflict do nothing;
    insert into session_coordination_events(session_id,revision,actor,kind,payload) values(s.id,c.revision,p_actor,'agreed',jsonb_build_object('proposed_at',c.proposed_at));
    return jsonb_build_object('ok',true,'action','agreed');
   end if;
   update sessions set status='scheduled',starts_at=c.proposed_at,schedule_state='applying',reminder_sent_at=null,
    admin_approval_status='APPROVED',admin_approved_by=current_setting('academy.approving_admin')::uuid,admin_approved_at=now(),admin_approval_revision=c.revision,confirmation_claimed_at=null,zoom_link=null,tutor_zoom_link=null,zoom_meeting_id=null,zoom_passcode=null where id=s.id;
   update session_coordination set state='applying',updated_at=now() where session_id=s.id;
   insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision,'finish') on conflict do nothing;
  end if;
 elsif p_action='propose' then
  if p_at is null or p_at<now()+interval '10 minutes' or p_at>now()+interval '180 days' then return jsonb_build_object('ok',false,'error','invalid_time'); end if;
  if c.rounds>=4 then p_action:='escalate';
  else
   update session_coordination set proposed_at=p_at,expected_party=case party when 'tutor' then 'student' else 'tutor' end,revision=revision+1,rounds=rounds+1,student_consented=(party='student'),updated_at=now() where session_id=s.id;
   update sessions set schedule_state='negotiating' where id=s.id;
   insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision+1,'offer') on conflict do nothing;
  end if;
 elsif p_action='reject' and party='student' then
  update session_coordination set expected_party='tutor',revision=revision+1,student_consented=false,updated_at=now() where session_id=s.id;
  update sessions set schedule_state='negotiating' where id=s.id;
  insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision+1,'ask') on conflict do nothing;
 elsif p_action='reject' then
  update sessions set schedule_state='negotiating' where id=s.id;
 else return jsonb_build_object('ok',false,'error','invalid_action');
 end if;
 if p_action='escalate' then
  update session_coordination set state='needs_admin',updated_at=now() where session_id=s.id;
  update sessions set schedule_state='needs_admin' where id=s.id;
  insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision,'admin') on conflict do nothing;
 end if;
 insert into session_coordination_events(session_id,revision,actor,kind,payload) values(s.id,c.revision,p_actor,p_action,jsonb_build_object('proposed_at',p_at));
 return jsonb_build_object('ok',true,'action',p_action);
end $$;

create function public.claim_session_confirmation(p_session uuid,p_revision integer) returns boolean
language plpgsql security definer set search_path=public as $$
begin
 update sessions s set confirmation_claimed_at=now()
 where s.id=p_session and s.admin_approval_status='APPROVED' and s.admin_approval_revision=p_revision
 and s.status='scheduled' and s.schedule_state='applying' and s.confirmation_claimed_at is null
 and exists(select 1 from session_coordination c where c.session_id=s.id and c.revision=p_revision
  and c.state='applying' and c.proposed_at=s.starts_at and c.tutor_id=s.tutor_id and c.student_id=s.student_id);
 return found;
end $$;
revoke all on function public.enforce_session_admin_approval(),public.claim_session_confirmation(uuid,integer) from public,anon,authenticated;
grant execute on function public.claim_session_confirmation(uuid,integer) to service_role;
