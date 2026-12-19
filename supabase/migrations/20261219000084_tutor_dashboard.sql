-- Tutor dashboard: one-time WhatsApp sign-in links, and tutors read sessions only through the `tutor` function.
create table if not exists public.tutor_login_links (
  token_hash text primary key,
  tutor_id   uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists tutor_login_links_tutor on public.tutor_login_links(tutor_id);
alter table public.tutor_login_links enable row level security;   -- no policies: service role only
revoke all on public.tutor_login_links from anon, authenticated;
grant select, insert, update, delete on public.tutor_login_links to service_role;

-- A session row carries the student's price and payment, and a profile carries the phone number. Tutors must see
-- neither, so their direct access goes away before they start signing in.
alter policy "sessions: read own, tutor's, admin" on public.sessions using (student_id = auth.uid() or public.is_admin());
alter policy "sessions: tutor or admin updates" on public.sessions using (public.is_admin()) with check (public.is_admin());
alter policy "profiles: read own, assigned, or all for admin" on public.profiles using (id = auth.uid() or public.is_admin());
alter policy "subjects: read own, assigned, admin" on public.subjects using (student_id = auth.uid() or public.is_admin());
alter policy "files: read own, assigned, admin" on public.files using (student_id = auth.uid() or public.is_admin());
alter policy "session_files: read with the session" on public.session_files using (exists (
  select 1 from public.sessions se where se.id = session_files.session_id and (se.student_id = auth.uid() or public.is_admin())));
alter policy "tutor_students: participants read" on public.tutor_students using (public.is_admin());
alter policy "student-materials: read own, assigned, admin" on storage.objects using (
  bucket_id = 'student-materials' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
