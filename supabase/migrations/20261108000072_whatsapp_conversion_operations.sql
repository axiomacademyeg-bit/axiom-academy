-- Complete conversion operations without exposing raw attribution or inventing test sales.
create table public.whatsapp_conversion_checks (
 id boolean primary key default true check(id), checked_at timestamptz not null,
 token_digest text not null, token_valid boolean not null, permissions_valid boolean not null,
 phone_valid boolean not null, dataset_linked boolean not null, error_codes integer[] not null default '{}'
);
create table public.whatsapp_capture_health (
 phone_number_id text primary key check(phone_number_id='__WA_PHONE_ID__'),
 observed_waba_id text, last_inbound_at timestamptz not null, last_referral_at timestamptz
);
create table public.whatsapp_conversion_audit (
 id uuid primary key default gen_random_uuid(), actor_id uuid not null references public.profiles(id),
 action text not null, event_id uuid, created_at timestamptz not null default now()
);
alter table public.whatsapp_conversion_settings
 add column verification_event_id uuid references public.whatsapp_purchase_outbox(id),
 add column verification_test_code text,
 add column verification_seen_at timestamptz,
 add column verification_seen_by uuid references public.profiles(id);
alter table public.whatsapp_ad_clicks alter column ctwa_clid drop not null;

-- Metadata only, no sender, message ID/body, click ID or token. Written after signature verification.
create function public.observe_whatsapp_capture(p_waba text,p_referral boolean) returns void
language plpgsql security definer set search_path=public as $$
begin
 if p_waba is null or p_waba !~ '^[0-9]{5,30}$' then return; end if;
 insert into whatsapp_capture_health(phone_number_id,observed_waba_id,last_inbound_at,last_referral_at)
 values('__WA_PHONE_ID__',p_waba,now(),case when p_referral then now() end)
 on conflict(phone_number_id) do update set observed_waba_id=excluded.observed_waba_id,last_inbound_at=now(),
 last_referral_at=case when p_referral then now() else whatsapp_capture_health.last_referral_at end;
end $$;

-- One transaction: a successfully created chat booking cannot lose attribution between HTTP writes.
create function public.create_attributed_chat_session(p_student uuid,p_phone text,p_subject uuid,p_start timestamptz,p_minutes integer,p_note text,p_timezone text default null)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare s sessions;
begin
 if not exists(select 1 from profiles where id=p_student and role='student' and ctwa_contact_hash(phone)=ctwa_contact_hash(p_phone))
 then raise exception 'chat student phone mismatch'; end if;
 if p_start is null or p_minutes is null or p_minutes not between 15 and 480 or length(coalesce(p_note,''))>2000
 or (p_subject is not null and not exists(select 1 from subjects where id=p_subject and student_id=p_student))
 then raise exception 'invalid chat session'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_student::text,72));
 select * into s from sessions where student_id=p_student and status in ('requested','scheduled')
 and starts_at between p_start-interval '1 hour' and p_start+interval '1 hour' limit 1;
 if s.id is not null then return jsonb_build_object('duplicate',true); end if;
 insert into sessions(student_id,subject_id,starts_at,duration,status,request_note,student_timezone)
 values(p_student,p_subject,p_start,p_minutes,'requested',p_note,p_timezone) returning * into s;
 perform bind_session_ad_click(s.id,p_phone);
 return jsonb_build_object('id',s.id,'ref',s.ref,'student_id',s.student_id,'subject_id',s.subject_id,'duplicate',false);
end $$;

create function public.whatsapp_purchase_eligible(p_event uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from whatsapp_purchase_outbox e join whatsapp_first_paid f on f.contact_key=e.contact_key
 join sessions s on s.id=e.session_id join session_ad_attribution a on a.session_id=s.id and a.click_id=e.click_id
 join whatsapp_ad_clicks c on c.id=e.click_id
 where e.id=p_event and f.session_id=s.id and f.student_id=s.student_id and a.student_id=s.student_id
 and c.ctwa_clid is not null and c.contact_hash=f.contact_key and not s.is_test and s.status<>'cancelled'
 and not exists(select 1 from whatsapp_conversion_suppressions where contact_hash=e.contact_key)
 and ((f.payment_id is null and s.payment_state='paid' and s.payment_verified_by is not null and s.payment_amount=e.amount and s.payment_currency=e.currency)
 or exists(select 1 from payments p where p.id=f.payment_id and p.session_id=s.id and p.student_id=s.student_id
 and p.status='paid' and p.amount=e.amount and trim(p.currency)=e.currency)))
$$;

create function public.maintain_whatsapp_conversions() returns void language plpgsql security definer set search_path=public as $$
begin
 update whatsapp_purchase_outbox set state='unknown' where state='sending' and claimed_at<now()-interval '5 minutes';
 update whatsapp_purchase_outbox set state='expired' where state in ('pending','retry','blocked') and event_time<now()-interval '7 days';
 update whatsapp_purchase_outbox o set state='suppressed' where state in ('pending','retry','blocked')
 and exists(select 1 from whatsapp_conversion_suppressions s where s.contact_hash=o.contact_key);
 -- Expired raw ad identifiers have no delivery purpose; retain only deduplication tombstones/relationships.
 update whatsapp_ad_clicks set ctwa_clid=null where received_at<now()-interval '90 days' and ctwa_clid is not null;
 update whatsapp_purchase_outbox o set state='expired' where state in ('pending','retry','blocked')
 and exists(select 1 from whatsapp_ad_clicks c where c.id=o.click_id and c.ctwa_clid is null);
 update whatsapp_purchase_outbox set state='suppressed' where state in ('pending','retry','blocked') and not whatsapp_purchase_eligible(id);
end $$;

create function public.whatsapp_conversion_action(p_actor uuid,p_action text,p_event uuid default null,p_test_code text default null,p_confirm_seen boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare cfg whatsapp_conversion_settings; e whatsapp_purchase_outbox;
begin
 if not exists(select 1 from profiles where id=p_actor and role='admin' and admin_role='OWNER') then return jsonb_build_object('error','owner_required'); end if;
 select * into cfg from whatsapp_conversion_settings where id for update;
 if p_action='pause' then update whatsapp_conversion_settings set enabled=false where id;
 elsif p_action in ('retry','verify_send','enable') then
 if not exists(select 1 from whatsapp_conversion_checks where checked_at>now()-interval '1 hour' and token_valid and permissions_valid and phone_valid and dataset_linked)
 then return jsonb_build_object('error','connection_not_verified'); end if;
 if p_action='enable' then
 if cfg.verification_seen_at is null or not exists(select 1 from whatsapp_purchase_outbox where id=cfg.verification_event_id and state='accepted')
 then return jsonb_build_object('error','events_manager_verification_required'); end if;
 update whatsapp_conversion_settings set enabled=true,verification_test_code=null where id;
 else
 select * into e from whatsapp_purchase_outbox where id=p_event for update;
 if e.id is null or e.state not in ('pending','retry','blocked') then return jsonb_build_object('error','event_not_safely_retryable'); end if;
 if e.event_time<now()-interval '7 days' or not exists(select 1 from whatsapp_ad_clicks where id=e.click_id and ctwa_clid is not null)
 or exists(select 1 from whatsapp_conversion_suppressions where contact_hash=e.contact_key)
 then return jsonb_build_object('error','event_ineligible'); end if;
 -- A verification send can only use an actual retained, confirmed paid booking, never a fixture.
 if not whatsapp_purchase_eligible(p_event) then return jsonb_build_object('error','confirmed_payment_required'); end if;
 if p_action='verify_send' then
 if p_test_code is not null and p_test_code !~ '^[A-Za-z0-9_:-]{1,100}$' then return jsonb_build_object('error','invalid_test_code'); end if;
 if cfg.verification_event_id is not null and cfg.verification_event_id<>p_event and exists(select 1 from whatsapp_purchase_outbox where id=cfg.verification_event_id and state in ('sending','unknown'))
 then return jsonb_build_object('error','verification_in_flight'); end if;
 update whatsapp_conversion_settings set verification_event_id=p_event,verification_test_code=p_test_code,verification_seen_at=null,verification_seen_by=null where id;
 end if;
 update whatsapp_purchase_outbox set state='retry',next_attempt_at=now() where id=p_event;
 end if;
 elsif p_action='verify_seen' then
 if p_confirm_seen is not true or p_event is distinct from cfg.verification_event_id
 or not exists(select 1 from whatsapp_purchase_outbox where id=p_event and state='accepted')
 then return jsonb_build_object('error','accepted_event_confirmation_required'); end if;
 update whatsapp_conversion_settings set verification_seen_at=now(),verification_seen_by=p_actor where id;
 else return jsonb_build_object('error','invalid_action'); end if;
 insert into whatsapp_conversion_audit(actor_id,action,event_id) values(p_actor,p_action,p_event);
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.claim_whatsapp_purchase() returns setof public.whatsapp_purchase_outbox
language plpgsql security definer set search_path=public as $$
begin
 perform maintain_whatsapp_conversions();
 if not exists(select 1 from whatsapp_conversion_checks where checked_at>now()-interval '1 hour' and token_valid and permissions_valid and phone_valid and dataset_linked) then return; end if;
 return query update whatsapp_purchase_outbox set state='sending',claimed_at=now(),claim_token=gen_random_uuid(),attempts=attempts+1
 where id=(select o.id from whatsapp_purchase_outbox o cross join whatsapp_conversion_settings c
 where o.state in ('pending','retry') and o.next_attempt_at<=now() and (c.enabled or c.verification_event_id=o.id)
 order by o.event_time for update of o skip locked limit 1) returning *;
end $$;
-- Minimize who can inspect health/controls. All entry points verify the owner before using these RPCs.
do $$ declare t text; f record; begin
 foreach t in array array['whatsapp_conversion_checks','whatsapp_capture_health','whatsapp_conversion_audit'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 end loop;
 for f in select oid::regprocedure sig from pg_proc where pronamespace='public'::regnamespace and proname in
 ('whatsapp_purchase_eligible','observe_whatsapp_capture','create_attributed_chat_session','maintain_whatsapp_conversions','whatsapp_conversion_action') loop
 execute format('revoke all on function %s from public,anon,authenticated',f.sig);
 execute format('grant execute on function %s to service_role',f.sig);
 end loop;
end $$;
