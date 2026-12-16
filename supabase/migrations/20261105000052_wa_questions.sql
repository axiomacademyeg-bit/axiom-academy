-- Questions asked with WhatsApp buttons: each press is tied to one booking and one question, answered once.
create table public.wa_questions (
 id text primary key,
 kind text not null,
 session_id uuid references public.sessions(id) on delete cascade,
 party text not null check (party in ('student', 'tutor', 'admin')),
 to_number text not null,
 ref jsonb not null default '{}',
 wa_message_id text,
 sent_via text,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 answered_at timestamptz,
 answer text
);
create index on public.wa_questions(to_number, kind, answered_at);
create index on public.wa_questions(wa_message_id);
alter table public.wa_questions enable row level security;
revoke all on public.wa_questions from public, anon, authenticated;
grant all on public.wa_questions to service_role;
grant select on public.wa_questions to authenticated;
create policy wa_questions_admin on public.wa_questions for select to authenticated using (public.is_admin());
