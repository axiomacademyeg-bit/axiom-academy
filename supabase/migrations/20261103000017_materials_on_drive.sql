-- New uploads are stored in Google Drive (neutral account), not Supabase Storage, to stay within the free plan.
-- files.storage_path is either the old Storage path "<student>/<subject>/<id>.<ext>" or "drive:<Drive file id>".
-- Drive rows are written only by the `materials` edge function (service role) after it verifies the upload.
alter table public.files drop constraint files_path_format;
-- coalesce(…, false): a path with no extension makes substring() NULL, and a NULL check passes — close that gap.
alter table public.files add constraint files_path_format check (coalesce(
  storage_path ~ '^drive:[A-Za-z0-9_-]{10,}$'
  or (
    storage_path = student_id::text || '/' || subject_id::text || '/' || id::text || '.' ||
                   substring(storage_path from '\.([a-z0-9]{2,5})$')
    and substring(storage_path from '\.([a-z0-9]{2,5})$') in
        ('pdf','docx','pptx','xlsx','png','jpg','jpeg','webp','gif','heic','zip')
  ), false)
);

-- Students keep inserting Storage rows themselves (old path); a "drive:" row from the browser is refused,
-- so nobody can point a row at a Drive file they did not upload through the function.
drop policy "files: student inserts own" on public.files;
create policy "files: student inserts own"
  on public.files for insert to authenticated
  with check (
    student_id = auth.uid()
    and storage_path not like 'drive:%'
    and exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid())
    and (session_id is null or exists (select 1 from public.sessions se where se.id = session_id and se.student_id = auth.uid()))
  );
