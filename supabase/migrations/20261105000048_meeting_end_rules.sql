-- No host in our Zoom meetings: we end them ourselves, watch for late recordings and over-long sessions.
alter table public.session_meetings add column recording_alerted_at timestamptz;
alter table public.sessions add column overrun_alerted_at timestamptz;
update public.assistant_state
 set value = (value::jsonb || '{"overrun_alert_min":30,"alone_close_min":15,"recording_wait_min":180}'::jsonb)::text, updated_at = now()
 where key = 'session_disruption_config';
