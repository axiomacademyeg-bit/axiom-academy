-- Migration 75: Meta Lead Ads (Instant Forms) → meta_leads.
-- Filled by the meta-leads-webhook Edge Function (service role). Admins read and update it from the CRM;
-- Realtime pushes new rows to the open CRM so a toast appears within seconds.

create table if not exists public.meta_leads (
  id                     uuid primary key default gen_random_uuid(),
  leadgen_id             text not null unique,
  form_id                text,
  page_id                text,
  ad_id                  text,
  ad_name                text,
  adset_name             text,
  campaign_name          text,
  full_name              text check (char_length(full_name) <= 200),
  phone                  text check (char_length(phone) <= 40),
  email                  text check (char_length(email) <= 320),
  need                   text check (char_length(need) <= 300),
  subject                text check (char_length(subject) <= 300),
  raw                    jsonb not null default '{}'::jsonb,
  status                 text not null default 'new' check (status in ('new','contacted','booked','paid','junk')),
  whatsapp_welcome_sent  boolean not null default false,
  welcome_error          text,
  admin_notified         boolean not null default false,
  lead_created_at        timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create index if not exists meta_leads_created_idx on public.meta_leads (created_at desc);
create index if not exists meta_leads_phone_idx on public.meta_leads (phone);

alter table public.meta_leads enable row level security;

drop policy if exists meta_leads_admin_select on public.meta_leads;
create policy meta_leads_admin_select on public.meta_leads for select to authenticated using (public.is_admin());
drop policy if exists meta_leads_admin_update on public.meta_leads;
create policy meta_leads_admin_update on public.meta_leads for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Admins may only change the working fields; everything Meta sent stays as received.
revoke all on public.meta_leads from anon, authenticated;
grant select on public.meta_leads to authenticated;
grant update (status, updated_at) on public.meta_leads to authenticated;

create or replace function public.touch_meta_leads() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists meta_leads_touch on public.meta_leads;
create trigger meta_leads_touch before update on public.meta_leads for each row execute function public.touch_meta_leads();

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'meta_leads') then
    alter publication supabase_realtime add table public.meta_leads;
  end if;
end $$;
