-- ICP-only objects. Never modifies the website's leads/students/bookings tables.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'icp_agent') then
    create role icp_agent login noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
  end if;
end $$;
alter role icp_agent set statement_timeout = '15s';
alter role icp_agent set idle_in_transaction_session_timeout = '30s';
grant icp_agent to postgres;
grant usage on schema public to icp_agent;

create table public.icp_prospects (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  social_url text not null unique check (social_url ~ '^https://'),
  university text,
  discipline_category text not null,
  study_stage text not null,
  detected_pain_points jsonb not null default '[]' check (jsonb_typeof(detected_pain_points) = 'array'),
  icp_score integer not null check (icp_score between 0 and 100),
  tier text not null check (tier in ('TIER_A','TIER_B','TIER_C','DISQUALIFIED')),
  generated_hook text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((tier = 'DISQUALIFIED' and icp_score = 0) or
         (tier = 'TIER_A' and icp_score >= 75) or
         (tier = 'TIER_B' and icp_score between 50 and 74) or
         (tier = 'TIER_C' and icp_score < 50))
);

create table public.icp_outreach_queue (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null unique references public.icp_prospects(id) on delete cascade,
  subject text not null,
  email_text text not null,
  dm_text text not null,
  outreach_state text not null default 'queued'
    check (outreach_state in ('queued','approved','sending','sent','failed','uncertain','suppressed')),
  recipient_email text,
  consent_marketing boolean not null default false,
  consent_recorded_at timestamptz,
  approved_at timestamptz,
  approved_by text,
  provider_message_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (outreach_state not in ('approved','sending','sent') or
    (recipient_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     and recipient_email is not null and consent_marketing
     and consent_recorded_at is not null and approved_at is not null
     and nullif(btrim(approved_by), '') is not null))
);
create index icp_queue_state_created on public.icp_outreach_queue(outreach_state, created_at);

alter table public.icp_prospects enable row level security;
alter table public.icp_outreach_queue enable row level security;
revoke all on public.icp_prospects, public.icp_outreach_queue from public, anon, authenticated;
grant all on public.icp_prospects, public.icp_outreach_queue to service_role;
grant select on public.icp_prospects, public.icp_outreach_queue to icp_agent;
grant insert (full_name,social_url,university,discipline_category,study_stage,
  detected_pain_points,icp_score,tier,generated_hook) on public.icp_prospects to icp_agent;
grant update (full_name,university,discipline_category,study_stage,
  detected_pain_points,icp_score,tier,generated_hook) on public.icp_prospects to icp_agent;
grant insert (prospect_id,subject,email_text,dm_text) on public.icp_outreach_queue to icp_agent;
grant update (subject,email_text,dm_text) on public.icp_outreach_queue to icp_agent;

create policy icp_prospects_read on public.icp_prospects for select to icp_agent using (true);
create policy icp_prospects_insert on public.icp_prospects for insert to icp_agent with check (tier <> 'DISQUALIFIED');
create policy icp_prospects_update on public.icp_prospects for update to icp_agent using (true) with check (tier <> 'DISQUALIFIED');
create policy icp_queue_read on public.icp_outreach_queue for select to icp_agent using (true);
create policy icp_queue_insert on public.icp_outreach_queue for insert to icp_agent with check (outreach_state = 'queued');
create policy icp_queue_update on public.icp_outreach_queue for update to icp_agent
  using (outreach_state = 'queued') with check (outreach_state = 'queued');

create function public.icp_touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
revoke all on function public.icp_touch_updated_at() from public, anon, authenticated;
create trigger icp_prospects_updated before update on public.icp_prospects
  for each row execute function public.icp_touch_updated_at();
create trigger icp_queue_updated before update on public.icp_outreach_queue
  for each row execute function public.icp_touch_updated_at();

-- Only the server-side email endpoint can claim an explicitly approved item.
create function public.icp_claim_outreach(queue_id uuid)
returns setof public.icp_outreach_queue language sql security definer set search_path = '' as $$
  update public.icp_outreach_queue q set outreach_state = 'sending', last_error = null
  where q.id = queue_id and q.outreach_state = 'approved'
    and q.consent_marketing and q.recipient_email is not null
    and q.approved_at is not null and q.consent_recorded_at is not null
  returning q.*;
$$;
revoke all on function public.icp_claim_outreach(uuid) from public, anon, authenticated, icp_agent;
grant execute on function public.icp_claim_outreach(uuid) to service_role;
comment on table public.icp_prospects is 'Local ICP agent prospects; isolated from operational website CRM.';
comment on table public.icp_outreach_queue is 'Drafts only until explicitly approved with recorded marketing consent.';
