-- Student questions for their tutor (asked on WhatsApp) and the tutor's answers, relayed through the neutral line.
create table public.session_relays (
 id uuid primary key default gen_random_uuid(),
 session_id uuid not null references public.sessions(id) on delete cascade,
 student_id uuid not null references public.profiles(id), tutor_id uuid not null references public.profiles(id),
 question text not null, wa_message_id text, answer text, answered_at timestamptz,
 created_at timestamptz not null default now()
);
create index on public.session_relays(tutor_id, answered_at, created_at);
create index on public.session_relays(wa_message_id);
alter table public.session_relays enable row level security;
revoke all on public.session_relays from public, anon, authenticated;
grant all on public.session_relays to service_role;
grant select on public.session_relays to authenticated;
create policy session_relays_read on public.session_relays for select to authenticated using (public.is_admin() or student_id = auth.uid());
alter table public.sessions add column notes_sent_upto integer not null default 0;
