-- REJOIN_WINDOW: "let me back in" counts only this long after the scheduled end.
update public.assistant_state set value = (value::jsonb || '{"rejoin_window_min":30}'::jsonb)::text, updated_at = now() where key = 'session_disruption_config';
