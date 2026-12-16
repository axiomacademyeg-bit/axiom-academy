-- Zoom automation: remember which Zoom meeting belongs to each session, so confirming twice
-- (or rescheduling) updates the same meeting instead of creating a new one.
alter table public.sessions add column if not exists zoom_meeting_id text;
