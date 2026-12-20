begin;

-- Atomic 2-minute sending lock, retry cap counter (max 5), and no-activity admin alert claim.
alter table public.sessions
  add column if not exists recording_notify_lock_at timestamptz,
  add column if not exists recording_notify_attempts int not null default 0,
  add column if not exists no_activity_alerted_at timestamptz;

commit;
