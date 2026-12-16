-- Separate each admin's CRM conversation from WhatsApp and consume approvals once.
alter table public.assistant_log
  add column conversation_key text not null default 'whatsapp',
  add column consumed_at timestamptz;
create index assistant_log_conversation_created on public.assistant_log (conversation_key, created_at desc);

create function public.claim_crm_assistant_approval(proposal_id uuid, conversation text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare proposal public.assistant_log;
begin
  select * into proposal from public.assistant_log
    where id = proposal_id and conversation_key = conversation and role = 'assistant'
    for update;
  if not found or proposal.pending is null or proposal.consumed_at is not null
    or proposal.created_at < now() - interval '30 minutes'
    or exists (select 1 from public.assistant_log where conversation_key = conversation
      and role = 'assistant' and created_at > proposal.created_at) then
    return null;
  end if;
  update public.assistant_log set consumed_at = now() where id = proposal.id;
  return proposal.pending;
end;
$$;
revoke all on function public.claim_crm_assistant_approval(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_crm_assistant_approval(uuid, text) to service_role;
