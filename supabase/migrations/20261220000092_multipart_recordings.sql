begin;

-- Per-part Drive recording ID for sessions with replaced Zoom meetings (Part 1, Part 2, ...).
alter table public.session_meetings
  add column if not exists recording_drive_id text;

alter table public.recording_transfers
  add column if not exists meeting_id text;

commit;
