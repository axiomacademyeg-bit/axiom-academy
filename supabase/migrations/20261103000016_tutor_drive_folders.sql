-- Google Drive folders sent to tutors (owned by the neutral Drive account), so they can be
-- removed after 7 days and revoked when a tutor is removed. Admin/server only.
create table public.tutor_drive_folders (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid references public.sessions (id) on delete set null,
  tutor_id    uuid references public.profiles (id) on delete set null,
  folder_id   text not null,
  wa_message_id text,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index on public.tutor_drive_folders (created_at) where deleted_at is null;

alter table public.tutor_drive_folders enable row level security;
grant select on public.tutor_drive_folders to authenticated;
create policy "tutor_drive_folders: admin reads"
  on public.tutor_drive_folders for select to authenticated using (public.is_admin());
