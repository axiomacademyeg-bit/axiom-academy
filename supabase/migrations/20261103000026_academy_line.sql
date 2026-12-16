-- The Axiom Academy WhatsApp number (students & enquiries), alongside the neutral Tutoring number.
-- An AI receptionist answers in the academy's name; staff can still reply from the phone app (coexistence),
-- and the AI steps back while a person is handling the chat.
create table public.academy_threads (
  number      text primary key,                   -- international digits
  name        text,                               -- WhatsApp profile name
  lead_id     uuid references public.leads (id) on delete set null,
  profile_id  uuid references public.profiles (id) on delete set null,
  human_until timestamptz,                        -- AI stays quiet until then (staff replied / admin took over)
  last_in_at  timestamptz,
  updated_at  timestamptz not null default now()
);

create table public.academy_messages (
  id            uuid primary key default gen_random_uuid(),
  number        text not null,
  direction     text not null check (direction in ('in', 'out')),
  author        text not null check (author in ('customer', 'ai', 'staff', 'assistant')),
  kind          text not null default 'text',
  body          text,
  wa_message_id text unique,
  created_at    timestamptz not null default now()
);
create index on public.academy_messages (number, created_at desc);

alter table public.academy_threads enable row level security;
alter table public.academy_messages enable row level security;
grant select on public.academy_threads, public.academy_messages to authenticated;
create policy "academy_threads: admin" on public.academy_threads for select to authenticated using (public.is_admin());
create policy "academy_messages: admin" on public.academy_messages for select to authenticated using (public.is_admin());
