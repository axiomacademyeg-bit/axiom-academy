-- Zoom cloud recordings are copied to Google Drive ("Axiom Academy"/<student>/) and then trashed on Zoom.
-- Polled by session-reminders (the shared Zoom app's webhook does not point here).
alter table public.sessions add column if not exists recording_drive_id text;

create table if not exists public.recording_transfers (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions (id) on delete cascade,
  meeting_uuid text not null,
  zoom_file_id text not null unique,
  size         bigint not null,
  upload_url   text,
  "offset"     bigint not null default 0,
  drive_id     text,
  status       text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  attempts     int not null default 0,
  error        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists recording_transfers_pending on public.recording_transfers (status) where status = 'pending';
alter table public.recording_transfers enable row level security;   -- server only
grant all on public.recording_transfers to service_role;
