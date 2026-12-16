-- Reuse a file the student already uploaded (My materials) on a booking, without uploading it again.
-- files.session_id still marks the booking a file was uploaded with; session_files adds extra bookings.
create table public.session_files (
  session_id uuid not null references public.sessions (id) on delete cascade,
  file_id    uuid not null references public.files (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (session_id, file_id)
);
create index on public.session_files (file_id);

alter table public.session_files enable row level security;
grant select, insert, delete on public.session_files to authenticated;

-- Visible to whoever may see the booking (student, its tutor, admin).
create policy "session_files: read with the session"
  on public.session_files for select to authenticated
  using (exists (select 1 from public.sessions se where se.id = session_id
                 and (se.student_id = auth.uid() or se.tutor_id = auth.uid() or public.is_admin())));

-- A student attaches only their own file to their own, not yet finished, booking.
create policy "session_files: student attaches own"
  on public.session_files for insert to authenticated
  with check (
    public.is_admin()
    or (
      exists (select 1 from public.sessions se where se.id = session_id and se.student_id = auth.uid()
              and se.status in ('requested', 'scheduled'))
      and exists (select 1 from public.files f where f.id = file_id and f.student_id = auth.uid())
    )
  );

create policy "session_files: student detaches own"
  on public.session_files for delete to authenticated
  using (public.is_admin() or exists (select 1 from public.sessions se where se.id = session_id and se.student_id = auth.uid()));

-- The session's tutor may read a reused file's stored object too (same as files uploaded with the booking).
drop policy if exists "student-materials: read own, assigned, admin" on storage.objects;
create policy "student-materials: read own, assigned, admin"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'student-materials'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
      or public.is_tutor_of(
           case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then ((storage.foldername(name))[1])::uuid end)
      or exists (
           select 1 from public.files f join public.sessions se on se.id = f.session_id
           where f.storage_path = name and se.tutor_id = auth.uid())
      or exists (
           select 1 from public.files f
           join public.session_files sf on sf.file_id = f.id
           join public.sessions se on se.id = sf.session_id
           where f.storage_path = name and se.tutor_id = auth.uid())
    )
  );
