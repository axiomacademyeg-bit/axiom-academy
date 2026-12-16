-- The admin's WhatsApp assistant: conversation memory, pending confirmations, and a log of what it did.
create table public.assistant_log (
  id         uuid primary key default gen_random_uuid(),
  role       text not null check (role in ('admin', 'assistant', 'action')),
  body       text not null,
  pending    jsonb,                                 -- an action waiting for the admin's "yes"
  created_at timestamptz not null default now()
);
create index on public.assistant_log (created_at desc);
alter table public.assistant_log enable row level security;
grant select on public.assistant_log to authenticated;
create policy "assistant_log: admin reads" on public.assistant_log for select to authenticated using (public.is_admin());

-- One-a-day jobs (morning summary).
create table public.assistant_state (key text primary key, value text, updated_at timestamptz not null default now());
alter table public.assistant_state enable row level security;
