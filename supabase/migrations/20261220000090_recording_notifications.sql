begin;

-- Idempotent claim column for the Drive-backed recording-ready notification (WhatsApp + email + push).
alter table public.sessions
  add column if not exists recording_ready_notified_at timestamptz;

-- Idempotent claim columns for stuck (>30m) and failed (>=3 attempts) transfer alerts to admins.
alter table public.recording_transfers
  add column if not exists stuck_alerted_at timestamptz,
  add column if not exists failed_alerted_at timestamptz;

commit;
