-- Personal Zoom links (meeting registrants): each side joins with its own tracked link, so Zoom events say who is who.
alter table public.sessions add column tutor_zoom_link text;
alter table public.session_meetings
 add column tutor_join_url text, add column student_join_url text,
 add column tutor_registrant_id text, add column student_registrant_id text;
-- Students see every meeting (and recording part) of their own bookings.
create policy session_meetings_student on public.session_meetings for select to authenticated
 using (exists (select 1 from public.sessions s where s.id = session_id and s.student_id = auth.uid()));
