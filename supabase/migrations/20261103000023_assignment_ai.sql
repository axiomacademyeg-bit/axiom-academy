-- AI helpers for assignments: brief summary & facts, tutor suggestions, auto-answers, follow-ups, delivery checks.

alter table public.assignments
  add column ai_summary text,                       -- neutral brief for the tutor (no names, no academy)
  add column ai_facts jsonb,                        -- { due, word_count, referencing, requirements[], missing[] }
  add column sent_to_tutor_at timestamptz,
  add column tutor_checkin_at timestamptz,          -- "how is it going?" sent before the deadline
  add column admin_due_alert_at timestamptz,        -- admin warned: deadline close, nothing delivered
  add column tutor_silence_alert_at timestamptz;    -- admin warned: tutor hasn't answered the new assignment

alter table public.assignment_messages
  add column auto_answered boolean not null default false,   -- tutor's question the AI answered from the brief
  add column reminded_at timestamptz;                        -- student reminded to answer this question

alter table public.message_reviews add column ai_report jsonb;  -- delivery check for a tutor's final files

-- The student never sees questions the AI already answered for the tutor.
drop policy "assignment_messages: read" on public.assignment_messages;
create policy "assignment_messages: read" on public.assignment_messages for select to authenticated
  using (public.is_admin() or exists (select 1 from public.assignments a where a.id = assignment_id and a.student_id = auth.uid()
    and (sender = 'student' or (to_party = 'student' and not auto_answered and moderation in ('clean', 'redacted', 'approved')))));
