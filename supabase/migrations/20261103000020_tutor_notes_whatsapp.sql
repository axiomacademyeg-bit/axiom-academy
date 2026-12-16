-- After-session notes by WhatsApp: the tutor replies to the "Tutoring" number with text, photos or files;
-- the whatsapp-webhook function attaches them to their latest finished session and tells the student.

-- Files the tutor sent (shown to the student as "Notes from your tutor"). A session may have no subject,
-- so tutor files may have none either.
alter table public.files add column if not exists from_tutor boolean not null default false;
alter table public.files alter column subject_id drop not null;

alter table public.sessions add column if not exists notes_requested_at timestamptz;
alter table public.sessions add column if not exists notes_received_at timestamptz;
alter table public.sessions add column if not exists notes_emailed_at timestamptz;

-- Every incoming WhatsApp message, so the admin sees what arrived and what could not be matched.
create table public.whatsapp_inbox (
  id           uuid primary key default gen_random_uuid(),
  wa_message_id text unique,
  from_number  text not null,
  profile_id   uuid references public.profiles (id) on delete set null,
  session_id   uuid references public.sessions (id) on delete set null,
  kind         text not null,               -- text, image, document, …
  body         text,
  file_id      uuid references public.files (id) on delete set null,
  matched      boolean not null default false,
  received_at  timestamptz not null default now()
);
create index on public.whatsapp_inbox (received_at desc);
alter table public.whatsapp_inbox enable row level security;
grant select on public.whatsapp_inbox to authenticated;
create policy "whatsapp_inbox: admin reads" on public.whatsapp_inbox for select to authenticated using (public.is_admin());
