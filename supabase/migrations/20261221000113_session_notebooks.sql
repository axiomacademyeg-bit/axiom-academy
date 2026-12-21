-- One generated "Session Notebook" PDF per session (idempotency marker + delivery log).
begin;
create table if not exists public.session_notebooks (
  session_id   uuid primary key references public.sessions (id) on delete cascade,
  file_id      uuid references public.files (id) on delete set null,
  created_at   timestamptz not null default now(),
  wa_message_id text,
  wa_error     text
);
alter table public.session_notebooks enable row level security;
-- No policies: only the service role (edge functions) reads or writes it.
commit;
