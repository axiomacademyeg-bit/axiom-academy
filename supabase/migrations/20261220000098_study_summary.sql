-- What was covered in a session, written from its transcript for the student ({summary, topics}); empty object = nothing academic found.
alter table public.sessions add column if not exists study_summary jsonb;
