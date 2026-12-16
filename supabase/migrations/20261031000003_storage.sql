-- Axiom Academy: private bucket for student materials.
-- Path: <student_id>/<subject_id>/<file_id>.<ext>  (never user-typed names)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'student-materials',
  'student-materials',
  false,
  52428800, -- 50 MB
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/png','image/jpeg','image/webp','image/gif','image/heic',
    'application/zip','application/x-zip-compressed'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Upload: the object name must exactly match a files row the student already created.
-- That row's check constraint guarantees the safe path format and allowed extension.
create policy "student-materials: student uploads own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'student-materials'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.files f
      where f.storage_path = name and f.student_id = auth.uid()
    )
  );

-- Read (also what createSignedUrl checks): own folder, assigned tutor, or admin.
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
    )
  );

create policy "student-materials: student deletes own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'student-materials'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
