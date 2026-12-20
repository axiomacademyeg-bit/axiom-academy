-- Zoom transcripts of session recordings, and the contact-sharing flags found in them. Admin-only.
begin;

create table if not exists public.session_transcripts (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  meeting_id  text not null,
  source      text not null default 'zoom',
  text        text not null,
  created_at  timestamptz not null default now(),
  scanned_at  timestamptz,
  scan_error  text,
  scan_attempts int not null default 0,
  unique (session_id, meeting_id)
);
create index if not exists session_transcripts_unscanned on public.session_transcripts (created_at) where scanned_at is null;

create table if not exists public.transcript_flags (
  id            uuid primary key default gen_random_uuid(),
  transcript_id uuid not null references public.session_transcripts (id) on delete cascade,
  session_id    uuid not null references public.sessions (id) on delete cascade,
  kind          text not null check (kind in ('email', 'phone', 'link', 'handle', 'offer_contact', 'move_off_platform', 'other')),
  severity      text not null default 'medium' check (severity in ('low', 'medium', 'high')),
  speaker       text,
  at_second     int,
  quote         text not null,
  via           text not null default 'rule' check (via in ('rule', 'ai')),
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists transcript_flags_session on public.transcript_flags (session_id);

alter table public.recording_transfers add column if not exists trashed_at timestamptz;

alter table public.session_transcripts enable row level security;
alter table public.transcript_flags enable row level security;
create policy session_transcripts_admin_read on public.session_transcripts for select using (public.is_admin());
create policy transcript_flags_admin_read on public.transcript_flags for select using (public.is_admin());
create policy transcript_flags_admin_update on public.transcript_flags for update using (public.is_admin()) with check (public.is_admin());
grant all on public.session_transcripts, public.transcript_flags to service_role;
grant select on public.session_transcripts, public.transcript_flags to authenticated;
grant update (reviewed_at) on public.transcript_flags to authenticated;

commit;
