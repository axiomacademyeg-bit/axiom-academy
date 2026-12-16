-- No raw database credential leaves the server. The non-login role owns only
-- fixed, ICP-specific RPCs, and cannot access operational application tables.
alter role icp_agent nologin password null;

create function public.icp_upsert_prospect(prospect jsonb, draft jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare saved public.icp_prospects; queued public.icp_outreach_queue;
begin
  insert into public.icp_prospects
    (full_name,social_url,university,discipline_category,study_stage,
     detected_pain_points,icp_score,tier,generated_hook)
  values (prospect->>'full_name',prospect->>'social_url',prospect->>'university',
    prospect->>'discipline_category',prospect->>'study_stage',
    prospect->'detected_pain_points',(prospect->>'icp_score')::integer,
    prospect->>'tier',prospect->>'generated_hook')
  on conflict (social_url) do update set
    full_name=excluded.full_name, university=excluded.university,
    discipline_category=excluded.discipline_category, study_stage=excluded.study_stage,
    detected_pain_points=excluded.detected_pain_points,icp_score=excluded.icp_score,
    tier=excluded.tier,generated_hook=excluded.generated_hook
  returning * into saved;
  insert into public.icp_outreach_queue(prospect_id,subject,email_text,dm_text)
    values (saved.id,draft->>'subject',draft->>'email_text',draft->>'dm_text')
    on conflict (prospect_id) do nothing;
  update public.icp_outreach_queue set subject=draft->>'subject',
    email_text=draft->>'email_text',dm_text=draft->>'dm_text'
    where prospect_id=saved.id and outreach_state='queued';
  select * into strict queued from public.icp_outreach_queue where prospect_id=saved.id;
  return to_jsonb(saved) || jsonb_build_object('queue_id',queued.id,'outreach_state',queued.outreach_state);
end $$;

create function public.icp_agent_health() returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'role',current_user,
    'can_login',(select rolcanlogin from pg_roles where rolname=current_user),
    'can_read_website_leads',has_table_privilege(current_user,'public.leads','SELECT'),
    'can_read_icp',has_table_privilege(current_user,'public.icp_prospects','SELECT')
  );
$$;
-- Ownership transfer requires CREATE temporarily; it is revoked in this migration.
grant create on schema public to icp_agent;
alter function public.icp_upsert_prospect(jsonb,jsonb) owner to icp_agent;
alter function public.icp_agent_health() owner to icp_agent;
revoke create on schema public from icp_agent;
revoke all on function public.icp_upsert_prospect(jsonb,jsonb),public.icp_agent_health()
  from public,anon,authenticated;
grant execute on function public.icp_upsert_prospect(jsonb,jsonb),public.icp_agent_health() to service_role;
