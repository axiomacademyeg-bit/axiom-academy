begin;
set local role icp_agent;
do $$
begin
  if current_user <> 'icp_agent' then raise exception 'Wrong role'; end if;
  if has_table_privilege(current_user,'public.leads','SELECT')
     or has_table_privilege(current_user,'public.profiles','SELECT')
     or has_table_privilege(current_user,'public.sessions','UPDATE')
     or pg_has_role(current_user,'service_role','MEMBER')
     or pg_has_role(current_user,'postgres','MEMBER') then
    raise exception 'ICP role can access website data or escalate';
  end if;
  begin
    perform id from public.leads limit 0;
    raise exception 'Website leads were accessible';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.icp_claim_outreach(gen_random_uuid());
    raise exception 'Agent can claim delivery';
  exception when insufficient_privilege then null;
  end;
end $$;
insert into public.icp_prospects(full_name,social_url,discipline_category,study_stage,icp_score,tier,generated_hook)
values ('ICP isolation test','https://example.invalid/icp-isolation-test','ENGINEERING','UNDERGRADUATE',80,'TIER_A','Mentorship test');
insert into public.icp_outreach_queue(prospect_id,subject,email_text,dm_text)
select id,'Test','Test','Test' from public.icp_prospects where social_url='https://example.invalid/icp-isolation-test';
do $$ begin
  begin
    update public.icp_outreach_queue set outreach_state='approved';
    raise exception 'Agent approved own outreach';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$ declare queue_id uuid; claimed integer; begin
  select q.id into queue_id from public.icp_outreach_queue q join public.icp_prospects p on p.id=q.prospect_id
    where p.social_url='https://example.invalid/icp-isolation-test';
  select count(*) into claimed from public.icp_claim_outreach(queue_id);
  if claimed <> 0 then raise exception 'Unapproved item claimed'; end if;
  update public.icp_outreach_queue set recipient_email='test@example.invalid',consent_marketing=true,
    consent_recorded_at=now(),approved_at=now(),approved_by='SQL regression test',outreach_state='approved' where id=queue_id;
  select count(*) into claimed from public.icp_claim_outreach(queue_id);
  if claimed <> 1 then raise exception 'Approved item not claimed'; end if;
  select count(*) into claimed from public.icp_claim_outreach(queue_id);
  if claimed <> 0 then raise exception 'Item claimed twice'; end if;
end $$;
set local role icp_agent;
do $$ begin
  update public.icp_outreach_queue set email_text='Unexpected change' where outreach_state='sending';
  if found then raise exception 'Agent changed approved draft'; end if;
end $$;
reset role;
rollback;
select 'ICP isolation and approval tests passed; all fixture data rolled back' as result;

-- Non-login execution role and fixed RPCs; no database password is distributed.
begin;
do $$ declare health jsonb; first_row jsonb; second_row jsonb; p jsonb; d jsonb; begin
  health := public.icp_agent_health();
  if health->>'role' <> 'icp_agent' or (health->>'can_login')::boolean
     or (health->>'can_read_website_leads')::boolean then
    raise exception 'Scoped RPC role isolation failed';
  end if;
  p := jsonb_build_object('full_name','RPC isolation test','social_url','https://example.invalid/icp-rpc-test',
    'discipline_category','ENGINEERING','study_stage','UNDERGRADUATE','detected_pain_points','[]'::jsonb,
    'icp_score',80,'tier','TIER_A','generated_hook','Mentorship test');
  d := jsonb_build_object('subject','Test','email_text','Draft','dm_text','Draft');
  first_row := public.icp_upsert_prospect(p,d);
  second_row := public.icp_upsert_prospect(p,d);
  if first_row->>'queue_id' <> second_row->>'queue_id' or second_row->>'outreach_state' <> 'queued' then
    raise exception 'RPC deduplication or queue state failed';
  end if;
  update public.icp_outreach_queue set outreach_state='suppressed' where id=(first_row->>'queue_id')::uuid;
  second_row := public.icp_upsert_prospect(p,jsonb_build_object('subject','Changed','email_text','Changed','dm_text','Changed'));
  if second_row->>'outreach_state' <> 'suppressed' or
     (select subject from public.icp_outreach_queue where id=(first_row->>'queue_id')::uuid) <> 'Test' then
    raise exception 'RPC resurrected suppressed outreach or changed approved content';
  end if;
end $$;
set local role anon;
do $$ begin
  begin
    perform public.icp_agent_health();
    raise exception 'Anonymous caller can access ICP RPC';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
select 'Scoped gateway role and RPC tests passed; all test data rolled back' as result;
