alter table public.whatsapp_inbox add column phone_number_id text;
alter table public.session_coordination_jobs
 add column sender_phone_id text,
 add column delivery_state text not null default 'unknown',
 add column whatsapp_error text,
 add column email_sent_at timestamptz,
 add column retry_after timestamptz;
create table public.whatsapp_delivery_receipts (
 wa_message_id text not null, status text not null check(status in ('sent','delivered','read','failed')),
 event_at timestamptz not null, recipient_number text, phone_number_id text,
 error_code integer, error_text text, created_at timestamptz not null default now(),
 primary key(wa_message_id,status,event_at)
);
revoke all on public.whatsapp_delivery_receipts from public,anon,authenticated;
grant all on public.whatsapp_delivery_receipts to service_role;
grant select on public.whatsapp_delivery_receipts to authenticated;
alter table public.whatsapp_delivery_receipts enable row level security;
create policy delivery_admin_read on public.whatsapp_delivery_receipts for select to authenticated using(public.is_admin());

create or replace function public.reconcile_schedule_delivery(p_job uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare j session_coordination_jobs; r whatsapp_delivery_receipts; failure boolean;
begin
 select * into j from session_coordination_jobs where id=p_job for update;
 if not found or j.wa_message_id is null then return '{}'::jsonb; end if;
 select * into r from whatsapp_delivery_receipts where wa_message_id=j.wa_message_id
 order by case status when 'read' then 4 when 'delivered' then 3 when 'failed' then 2 else 1 end desc,event_at desc limit 1;
 if not found then return '{}'::jsonb; end if;
 failure:=r.status='failed' and j.delivery_state is distinct from 'failed';
 update session_coordination_jobs set delivery_state=r.status,
 whatsapp_error=case when r.status='failed' then concat(r.error_code,': ',r.error_text) else null end,
 retry_after=case when r.status='failed' and r.error_code=131047 then now()+interval '15 minutes' else null end
 where id=j.id;
 return jsonb_build_object('new_failure',failure,'session_id',j.session_id,'status',r.status,'error',r.error_text,'error_code',r.error_code);
end $$;
create or replace function public.record_whatsapp_delivery(p_id text,p_status text,p_at timestamptz,p_recipient text,p_phone text,p_code integer default null,p_error text default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare job_id uuid;
begin
 insert into whatsapp_delivery_receipts(wa_message_id,status,event_at,recipient_number,phone_number_id,error_code,error_text)
 values(p_id,p_status,p_at,p_recipient,p_phone,p_code,left(p_error,1000)) on conflict do nothing;
 select id into job_id from session_coordination_jobs where wa_message_id=p_id limit 1;
 if job_id is null then return '{}'::jsonb; end if;
 return reconcile_schedule_delivery(job_id);
end $$;
revoke all on function public.reconcile_schedule_delivery(uuid),public.record_whatsapp_delivery(text,text,timestamptz,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.reconcile_schedule_delivery(uuid),public.record_whatsapp_delivery(text,text,timestamptz,text,text,integer,text) to service_role;
