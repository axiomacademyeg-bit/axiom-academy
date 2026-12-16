-- CTWA attribution is server-only; never attach clicks to existing bookings retroactively.
create table public.whatsapp_ad_clicks (
 id uuid primary key default gen_random_uuid(), wa_message_id text not null unique,
 contact_hash text not null, ctwa_clid text not null check(length(ctwa_clid) between 1 and 2048),
 click_hash text not null, received_at timestamptz not null default now(), message_at timestamptz not null,
 phone_number_id text not null check(phone_number_id='__WA_PHONE_ID__'),
 waba_id text not null check(waba_id='__WA_WABA_ID__'),
 unique(contact_hash,click_hash)
);
create index on public.whatsapp_ad_clicks(contact_hash,message_at desc);
create table public.session_ad_attribution (
 session_id uuid primary key references public.sessions(id) on delete cascade,
 student_id uuid not null references public.profiles(id), click_id uuid not null references public.whatsapp_ad_clicks(id),
 bound_at timestamptz not null default now()
);
create table public.whatsapp_conversion_settings (
 id boolean primary key default true check(id), enabled boolean not null default false,
 dataset_id text not null default '1725154105992335' check(dataset_id='1725154105992335'),
 waba_id text not null default '__WA_WABA_ID__' check(waba_id='__WA_WABA_ID__')
);
insert into public.whatsapp_conversion_settings(id) values(true);
create table public.whatsapp_conversion_suppressions(contact_hash text primary key);
-- First paid outcome is consumed even without attribution, preventing a later booking becoming "first".
-- No FK to sessions/payments: this deduplication tombstone must survive deletion of operational rows.
create table public.whatsapp_first_paid (
 contact_key text primary key, student_id uuid not null unique, session_id uuid, payment_id uuid,
 confirmed_at timestamptz not null, amount numeric not null, currency text not null
);
create table public.whatsapp_purchase_outbox (
 id uuid primary key default gen_random_uuid(), contact_key text not null unique references public.whatsapp_first_paid(contact_key),
 session_id uuid not null, click_id uuid not null references public.whatsapp_ad_clicks(id),
 event_id text not null unique, event_time timestamptz not null, amount numeric not null check(amount>0), currency text not null,
 state text not null default 'pending' check(state in ('pending','sending','accepted','retry','unknown','blocked','expired','suppressed')),
 attempts integer not null default 0, next_attempt_at timestamptz not null default now(),
 claimed_at timestamptz, claim_token uuid, error_code integer, error_subcode integer, accepted_at timestamptz
);
-- Legacy manual payments have no booking relationship. Optional explicit link makes offline payments attributable.
alter table public.payments add column session_id uuid references public.sessions(id) on delete set null;

create function public.ctwa_contact_hash(p_phone text) returns text language sql immutable set search_path=public,extensions as $$
 select encode(digest(regexp_replace(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'),'^00',''),'sha256'),'hex')
$$;
create function public.capture_whatsapp_ad_click(p_message_id text,p_phone text,p_click text,p_at timestamptz,p_phone_id text,p_waba text)
returns void language plpgsql security definer set search_path=public,extensions as $$
begin
 if p_phone_id is null or p_waba is null or p_phone is null or p_click is null or p_phone_id <> '__WA_PHONE_ID__' or p_waba <> '__WA_WABA_ID__' or p_message_id is null
 or p_phone !~ '^[1-9][0-9]{7,14}$' or length(p_click) not between 1 and 2048
 or p_at is null or p_at > now()+interval '5 minutes' then return; end if;
 insert into whatsapp_ad_clicks(wa_message_id,contact_hash,ctwa_clid,click_hash,message_at,phone_number_id,waba_id)
 values(p_message_id,ctwa_contact_hash(p_phone),p_click,encode(digest(p_click,'sha256'),'hex'),p_at,p_phone_id,p_waba)
 on conflict do nothing;
end $$;
create function public.bind_session_ad_click(p_session uuid,p_phone text) returns boolean
language plpgsql security definer set search_path=public,extensions as $$
declare s sessions; c uuid; h text := ctwa_contact_hash(p_phone);
begin
 select * into s from sessions where id=p_session for update;
 if s.id is null or s.is_test or s.created_at < now()-interval '5 minutes' or s.payment_state='paid'
 or not exists(select 1 from profiles where id=s.student_id and role='student' and ctwa_contact_hash(phone)=h)
 or (select count(*) from profiles where role='student' and ctwa_contact_hash(phone)=h)<>1 then return false; end if;
 select id into c from whatsapp_ad_clicks where contact_hash=h and message_at<=s.created_at
 and message_at>=s.created_at-interval '7 days' order by message_at desc,id limit 1;
 -- Equal timestamps for distinct clicks are ambiguous; never guess.
 if c is null or (select count(*) from whatsapp_ad_clicks where contact_hash=h and message_at=(select message_at from whatsapp_ad_clicks where id=c))<>1 then return false; end if;
 insert into session_ad_attribution(session_id,student_id,click_id) values(s.id,s.student_id,c) on conflict do nothing;
 return true;
end $$;

create function public.ctwa_record_first_paid(p_student uuid,p_session uuid,p_payment uuid,p_at timestamptz,p_amount numeric,p_currency text)
returns void language plpgsql security definer set search_path=public,extensions as $$
declare k text; c uuid; inserted boolean;
begin
 if p_amount is null or p_amount<=0 or p_amount in ('NaN'::numeric,'Infinity'::numeric) or p_currency is null or p_currency !~ '^[A-Z]{3}$' or p_at is null then return; end if;
 select case when regexp_replace(coalesce(phone,''),'[^0-9]','','g') ~ '^(00)?[1-9][0-9]{7,14}$'
 then ctwa_contact_hash(phone) else 'profile:'||id::text end into k from profiles where id=p_student;
 if k is null then return; end if;
 perform pg_advisory_xact_lock(hashtextextended(k,71));
 insert into whatsapp_first_paid values(k,p_student,p_session,p_payment,p_at,p_amount,p_currency) on conflict do nothing;
 inserted:=found;
 if not inserted or p_session is null then return; end if;
 select a.click_id into c from session_ad_attribution a join whatsapp_ad_clicks w on w.id=a.click_id
 where a.session_id=p_session and a.student_id=p_student and w.contact_hash=k;
 if c is null or exists(select 1 from whatsapp_conversion_suppressions where contact_hash=k) then return; end if;
 insert into whatsapp_purchase_outbox(contact_key,session_id,click_id,event_id,event_time,amount,currency)
 values(k,p_session,c,'pa-wa-first-paid-'||p_session::text,p_at,p_amount,p_currency) on conflict do nothing;
end $$;
create function public.ctwa_session_paid() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.payment_state='paid' and old.payment_state is distinct from 'paid' and not new.is_test
 and new.status<>'cancelled' and new.payment_verified_by is not null and exists(select 1 from profiles where id=new.payment_verified_by and role='admin') then
 perform ctwa_record_first_paid(new.student_id,new.id,null,new.paid_at,new.payment_amount,new.payment_currency);
 end if;
 return new;
end $$;
create trigger ctwa_session_paid after update on public.sessions for each row execute function public.ctwa_session_paid();
create function public.ctwa_manual_paid() returns trigger language plpgsql security definer set search_path=public as $$
declare s sessions;
begin
 if new.status<>'paid' or (tg_op='UPDATE' and old.status='paid') then return new; end if;
 if new.session_id is not null then
 select * into s from sessions where id=new.session_id for update;
 if s.student_id<>new.student_id then raise exception 'payment student must match session'; end if;
 if s.is_test or s.status='cancelled' then return new; end if;
 end if;
 perform ctwa_record_first_paid(new.student_id,new.session_id,new.id,new.paid_at,new.amount,trim(new.currency));
 return new;
end $$;
create trigger ctwa_manual_paid after insert or update on public.payments for each row execute function public.ctwa_manual_paid();
-- Conservative baseline for old paid records; never backfill conversions or infer bookings from package text.
do $$ declare r record; begin
 for r in select student_id,id,paid_at,amount,trim(currency) currency from payments where status='paid' order by paid_at asc nulls first loop
 perform ctwa_record_first_paid(r.student_id,null,r.id,coalesce(r.paid_at,now()),r.amount,r.currency); end loop;
 for r in select * from sessions where payment_state='paid' and not is_test order by paid_at asc nulls first loop
 perform ctwa_record_first_paid(r.student_id,null,null,coalesce(r.paid_at,now()),r.payment_amount,r.payment_currency); end loop;
end $$;

create function public.claim_whatsapp_purchase() returns setof public.whatsapp_purchase_outbox
language plpgsql security definer set search_path=public as $$
begin
 -- A crashed sender might have reached Meta. Business Messaging has no deduplication guarantee.
 update whatsapp_purchase_outbox set state='unknown' where state='sending' and claimed_at<now()-interval '5 minutes';
 update whatsapp_purchase_outbox set state='expired' where state in ('pending','retry') and event_time<now()-interval '7 days';
 update whatsapp_purchase_outbox o set state='suppressed' where state in ('pending','retry') and exists(select 1 from whatsapp_conversion_suppressions s where s.contact_hash=o.contact_key);
 if not exists(select 1 from whatsapp_conversion_settings where enabled) then return; end if;
 return query update whatsapp_purchase_outbox set state='sending',claimed_at=now(),claim_token=gen_random_uuid(),attempts=attempts+1
 where id=(select id from whatsapp_purchase_outbox where state in ('pending','retry') and next_attempt_at<=now() order by event_time for update skip locked limit 1) returning *;
end $$;
-- Attribution and delivery metadata are not readable by anon, students, tutors, or ordinary authenticated admins.
do $$ declare t text; begin
 foreach t in array array['whatsapp_ad_clicks','session_ad_attribution','whatsapp_conversion_settings','whatsapp_conversion_suppressions','whatsapp_first_paid','whatsapp_purchase_outbox'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
do $$ declare f record; begin
 for f in select oid::regprocedure sig from pg_proc where pronamespace='public'::regnamespace and proname in
 ('ctwa_contact_hash','capture_whatsapp_ad_click','bind_session_ad_click','ctwa_record_first_paid','ctwa_session_paid','ctwa_manual_paid','claim_whatsapp_purchase') loop
 execute format('revoke all on function %s from public,anon,authenticated',f.sig);
 execute format('grant execute on function %s to service_role',f.sig);
 end loop;
end $$;
