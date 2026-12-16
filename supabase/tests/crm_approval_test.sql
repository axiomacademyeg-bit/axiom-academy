-- No external actions; all test rows are rolled back.
begin;
do $$
declare proposal uuid; other uuid; result jsonb;
begin
  if has_function_privilege('authenticated', 'public.claim_crm_assistant_approval(uuid,text)', 'execute') then
    raise exception 'FAIL: authenticated clients must not claim approvals directly';
  end if;
  insert into public.assistant_log (role, body, pending, conversation_key)
    values ('assistant', 'test', '[{"tool":"test"}]', 'test:crm-approval') returning id into proposal;
  result := public.claim_crm_assistant_approval(proposal, 'test:wrong-conversation');
  if result is not null then raise exception 'FAIL: cross-conversation claim'; end if;
  result := public.claim_crm_assistant_approval(proposal, 'test:crm-approval');
  if result is null then raise exception 'FAIL: valid approval rejected'; end if;
  result := public.claim_crm_assistant_approval(proposal, 'test:crm-approval');
  if result is not null then raise exception 'FAIL: duplicate claim'; end if;
  insert into public.assistant_log (role, body, pending, conversation_key, created_at)
    values ('assistant', 'expired', '[{"tool":"test"}]', 'test:crm-expired', now() - interval '31 minutes') returning id into other;
  if public.claim_crm_assistant_approval(other, 'test:crm-expired') is not null then raise exception 'FAIL: expired approval'; end if;
  insert into public.assistant_log (role, body, pending, conversation_key, created_at)
    values ('assistant', 'old', '[{"tool":"test"}]', 'test:crm-stale', now() - interval '1 minute') returning id into proposal;
  insert into public.assistant_log (role, body, conversation_key) values ('assistant', 'new response', 'test:crm-stale');
  if public.claim_crm_assistant_approval(proposal, 'test:crm-stale') is not null then raise exception 'FAIL: superseded approval'; end if;
end $$;
rollback;
