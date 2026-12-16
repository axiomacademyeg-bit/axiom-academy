-- Participants negotiate on their own; the owner approves the agreed time before it is booked.
alter table public.session_coordination drop constraint session_coordination_state_check;
alter table public.session_coordination add constraint session_coordination_state_check check(state in ('open','agreed','applying','done','needs_admin'));
alter table public.session_coordination_jobs drop constraint session_coordination_jobs_kind_check;
alter table public.session_coordination_jobs add constraint session_coordination_jobs_kind_check
 check(kind in ('offer','finish','admin','clarify','ask','approval'));
create or replace function public.coordinate_session(p_session uuid,p_actor uuid,p_revision integer,p_action text,p_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c session_coordination; s sessions; party text; newstate text; lock_id text;
begin
 select * into s from sessions where id=p_session for update;
 if not found then raise exception 'session_not_found'; end if;
 select * into c from session_coordination where session_id=p_session for update;
 if p_action='start' then
  if s.tutor_id is null or s.status<>'scheduled' or s.starts_at<=now() then return jsonb_build_object('ok',false,'error','invalid_session'); end if;
  if c.session_id is not null and c.tutor_id=s.tutor_id and c.proposed_at=s.starts_at and c.state in ('open','done') then return jsonb_build_object('ok',true); end if;
  insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision,student_consented)
   values(s.id,s.tutor_id,s.student_id,s.starts_at,'tutor',coalesce(c.revision,0)+1,coalesce(p_actor=s.student_id,false))
   on conflict(session_id) do update set tutor_id=excluded.tutor_id,student_id=excluded.student_id,proposed_at=excluded.proposed_at,expected_party='tutor',revision=excluded.revision,rounds=0,state='open',student_consented=coalesce(excluded.student_consented,false),updated_at=now();
  update sessions set schedule_state='awaiting_tutor' where id=s.id;
  -- A new booking between the same pair replaces their older unfinished negotiation.
  with old as (update session_coordination set state='done',updated_at=now() where student_id=s.student_id and tutor_id=s.tutor_id and session_id<>s.id and state in ('open','needs_admin') returning session_id,revision)
  insert into session_coordination_events(session_id,revision,kind,payload) select session_id,revision,'superseded',jsonb_build_object('by',s.id) from old;
  insert into session_coordination_events(session_id,revision,actor,kind,payload) select s.id,revision,p_actor,'started',jsonb_build_object('proposed_at',s.starts_at) from session_coordination where session_id=s.id;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='resolve' then
  if not exists(select 1 from profiles where id=p_actor and role='admin') or c.session_id is null or c.revision<>p_revision or c.tutor_id is distinct from s.tutor_id or s.status<>'scheduled' or c.state not in ('open','needs_admin','agreed') or p_at is null or p_at>now()+interval '180 days' then
   return jsonb_build_object('ok',false,'error','invalid_resolution');
  end if;
  update session_coordination set proposed_at=p_at,state='open',expected_party='tutor',student_consented=true where session_id=s.id;
  perform set_config('academy.admin_approved','1',true);
  newstate:=coordinate_session(s.id,c.tutor_id,c.revision,'accept')->>'action';
  perform set_config('academy.admin_approved','',true);
  insert into session_coordination_events(session_id,revision,actor,kind,payload) values(s.id,c.revision,p_actor,'manual_agreement',jsonb_build_object('proposed_at',p_at,'result',newstate));
  return jsonb_build_object('ok',true,'action',newstate);
 end if;
 if c.session_id is null or c.state<>'open' or c.revision<>p_revision or c.tutor_id is distinct from s.tutor_id or s.status<>'scheduled' then return jsonb_build_object('ok',false,'error','stale_offer'); end if;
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
   if coalesce(current_setting('academy.admin_approved',true),'')<>'1' then
    -- Both sides agreed: the owner approves before anything is booked.
    update session_coordination set state='agreed',updated_at=now() where session_id=s.id;
    insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision,'approval') on conflict do nothing;
    insert into session_coordination_events(session_id,revision,actor,kind,payload) values(s.id,c.revision,p_actor,'agreed',jsonb_build_object('proposed_at',c.proposed_at));
    return jsonb_build_object('ok',true,'action','agreed');
   end if;
   update sessions set starts_at=c.proposed_at,schedule_state='applying',reminder_sent_at=null where id=s.id;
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
delete from public.assistant_state where key='scheduling_auto';
