-- Existing appointments keep working; only newly assigned appointments enter coordination.
alter table public.sessions add column schedule_state text not null default 'confirmed'
  check (schedule_state in ('confirmed','awaiting_tutor','negotiating','applying','needs_admin'));
create table public.session_coordination (
 session_id uuid primary key references public.sessions(id) on delete cascade,
 tutor_id uuid not null references public.profiles(id), student_id uuid not null references public.profiles(id),
 proposed_at timestamptz not null, expected_party text not null check(expected_party in ('tutor','student')),
 revision integer not null default 1, rounds integer not null default 0,
 state text not null default 'open' check(state in ('open','applying','done','needs_admin')),
 updated_at timestamptz not null default now()
);
create table public.session_coordination_events (
 id bigint generated always as identity primary key,
 session_id uuid not null references public.sessions(id) on delete cascade,
 revision integer not null, actor uuid references public.profiles(id), kind text not null,
 payload jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.session_coordination_jobs (
 id uuid primary key default gen_random_uuid(), session_id uuid not null references public.sessions(id) on delete cascade,
 revision integer not null, kind text not null check(kind in ('offer','finish','admin')),
 status text not null default 'pending' check(status in ('pending','processing','sent','failed')),
 wa_message_id text, error text, created_at timestamptz not null default now(), unique(session_id,revision,kind)
);
revoke all on public.session_coordination,public.session_coordination_events,public.session_coordination_jobs from public,anon,authenticated;
grant all on public.session_coordination,public.session_coordination_events,public.session_coordination_jobs to service_role;
grant usage,select on sequence public.session_coordination_events_id_seq to service_role;
grant select on public.session_coordination,public.session_coordination_events to authenticated;
alter table public.session_coordination enable row level security;
alter table public.session_coordination_events enable row level security;
alter table public.session_coordination_jobs enable row level security;
create policy coordination_read on public.session_coordination for select to authenticated using(public.is_admin() or student_id=auth.uid());
create policy coordination_events_read on public.session_coordination_events for select to authenticated using(public.is_admin());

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
  insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision)
   values(s.id,s.tutor_id,s.student_id,s.starts_at,'tutor',coalesce(c.revision,0)+1)
   on conflict(session_id) do update set tutor_id=excluded.tutor_id,student_id=excluded.student_id,proposed_at=excluded.proposed_at,expected_party='tutor',revision=excluded.revision,rounds=0,state='open',updated_at=now();
  update sessions set schedule_state='awaiting_tutor' where id=s.id;
  return jsonb_build_object('ok',true);
 end if;
 if c.session_id is null or c.state<>'open' or c.revision<>p_revision or c.tutor_id is distinct from s.tutor_id or s.status<>'scheduled' then return jsonb_build_object('ok',false,'error','stale_offer'); end if;
 party:=case when p_actor=c.tutor_id then 'tutor' when p_actor=c.student_id then 'student' end;
 if party is distinct from c.expected_party then return jsonb_build_object('ok',false,'error','wrong_party'); end if;
 if p_action='accept' then
  -- Serialize all acceptances involving either participant, across different sessions.
  for lock_id in select x from unnest(array[c.tutor_id::text,c.student_id::text]) x order by x loop
   perform pg_advisory_xact_lock(hashtextextended(lock_id,0));
  end loop;
  if c.proposed_at<now()+interval '10 minutes' or exists(select 1 from sessions x where x.id<>s.id and x.status='scheduled' and (x.tutor_id=c.tutor_id or x.student_id=c.student_id) and tstzrange(x.starts_at,x.starts_at+make_interval(mins=>x.duration),'[)') && tstzrange(c.proposed_at,c.proposed_at+make_interval(mins=>s.duration),'[)')) then
   p_action:='escalate';
  else
   update sessions set starts_at=c.proposed_at,schedule_state='applying',reminder_sent_at=null where id=s.id;
   update session_coordination set state='applying',updated_at=now() where session_id=s.id;
   insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision,'finish') on conflict do nothing;
  end if;
 elsif p_action='propose' then
  if p_at is null or p_at<now()+interval '30 minutes' or p_at>now()+interval '180 days' then return jsonb_build_object('ok',false,'error','invalid_time'); end if;
  if c.rounds>=2 then p_action:='escalate';
  else
   update session_coordination set proposed_at=p_at,expected_party=case party when 'tutor' then 'student' else 'tutor' end,revision=revision+1,rounds=rounds+1,updated_at=now() where session_id=s.id;
   update sessions set schedule_state='negotiating' where id=s.id;
   insert into session_coordination_jobs(session_id,revision,kind) values(s.id,c.revision+1,'offer') on conflict do nothing;
  end if;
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
revoke all on function public.coordinate_session(uuid,uuid,integer,text,timestamptz) from public,anon,authenticated;
grant execute on function public.coordinate_session(uuid,uuid,integer,text,timestamptz) to service_role;
