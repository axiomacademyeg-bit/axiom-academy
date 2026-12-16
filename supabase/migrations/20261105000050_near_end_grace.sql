-- Ending within NEAR_END_GRACE_MINUTES of the scheduled end (or later) is a normal finish. The notes request goes out once.
alter table public.sessions add column notes_asked_at timestamptz;
update public.assistant_state
 set value = ((value::jsonb - 'early_end_min' - 'near_end_min') || jsonb_build_object('near_end_grace_min', coalesce((value::jsonb->>'early_end_min')::int, 10)))::text, updated_at = now()
 where key = 'session_disruption_config';
