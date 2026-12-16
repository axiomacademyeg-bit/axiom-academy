-- Everything the Tutoring number sends (templates, replies, relays, reminders, staff replies from the phone app),
-- so the admin's assistant can read whole conversations. Incoming messages are in whatsapp_inbox;
-- the Axiom line keeps both directions in academy_messages.
create table public.whatsapp_outbox (
  id            uuid primary key default gen_random_uuid(),
  to_number     text not null,
  author        text not null default 'system' check (author in ('system', 'staff')),
  kind          text not null default 'text',
  body          text,
  wa_message_id text unique,
  created_at    timestamptz not null default now()
);
create index on public.whatsapp_outbox (to_number, created_at desc);
create index on public.whatsapp_inbox (from_number, received_at desc);
alter table public.whatsapp_outbox enable row level security;
grant select on public.whatsapp_outbox to authenticated;
create policy "whatsapp_outbox: admin reads" on public.whatsapp_outbox for select to authenticated using (public.is_admin());
