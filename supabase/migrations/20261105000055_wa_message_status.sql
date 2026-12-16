-- Meta's delivery status for button and operational messages (sent → delivered → read, or failed), so an accepted
-- message that never arrives is visible. One admin alert per failed message.
create table public.wa_message_status (
 wa_message_id text primary key,
 kind text not null check(kind in ('button','operational')),                 -- button | operational
 to_number text,
 detail text,
 status text not null default 'accepted' check(status in ('accepted','sent','failed','delivered','read')),
 error_code integer,
 error text,
 updated_at timestamptz not null default now(),
 alerted_at timestamptz,
 created_at timestamptz not null default now()
);
create index on public.wa_message_status(status, created_at);
alter table public.wa_message_status enable row level security;
revoke all on public.wa_message_status from public, anon, authenticated;
grant all on public.wa_message_status to service_role;
grant select on public.wa_message_status to authenticated;
create policy wa_message_status_admin on public.wa_message_status for select to authenticated using (public.is_admin());

-- A row lock makes concurrent receipts and alert claims atomic. Delivered/read outrank a failure.
create function public.advance_wa_message_status(p_id text, p_status text, p_code integer default null, p_error text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r wa_message_status; old_rank integer; new_rank integer;
begin
 if p_status is null or p_status not in ('sent','failed','delivered','read') then return '{}'::jsonb; end if;
 select * into r from wa_message_status where wa_message_id=p_id for update;
 if not found then return '{}'::jsonb; end if;
 old_rank:=case r.status when 'read' then 4 when 'delivered' then 3 when 'failed' then 2 when 'sent' then 1 else 0 end;
 new_rank:=case p_status when 'read' then 4 when 'delivered' then 3 when 'failed' then 2 else 1 end;
 if new_rank < old_rank then return '{}'::jsonb; end if;
 update wa_message_status set status=p_status,
  error_code=case when p_status='failed' then p_code else null end,
  error=case when p_status='failed' then left(p_error,500) else null end,
  updated_at=now(),
  alerted_at=case when p_status='failed' then coalesce(alerted_at,now()) else alerted_at end
 where wa_message_id=p_id;
 return jsonb_build_object('new_failure',p_status='failed' and r.alerted_at is null,
  'kind',r.kind,'to_number',r.to_number,'detail',r.detail);
end $$;
revoke all on function public.advance_wa_message_status(text,text,integer,text) from public,anon,authenticated;
grant execute on function public.advance_wa_message_status(text,text,integer,text) to service_role;
