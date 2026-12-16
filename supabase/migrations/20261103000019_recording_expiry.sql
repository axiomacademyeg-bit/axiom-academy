-- Zoom deletes cloud recordings after 2 days: remember when each became available, remind the student
-- 12 hours before it disappears, then clear the dead link.
alter table public.sessions add column if not exists recording_ready_at timestamptz;
alter table public.sessions add column if not exists recording_reminder_sent_at timestamptz;
