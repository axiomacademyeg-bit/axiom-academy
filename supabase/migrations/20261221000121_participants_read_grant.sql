-- Students could not read their own group seats (no SELECT grant), so a friend never saw a class they were in.
-- RLS already limits rows to the student's own (or admin); this only gives the table privilege.
begin;
grant select on public.session_participants to authenticated;
revoke truncate, references, trigger on public.session_participants from anon, authenticated;
commit;
