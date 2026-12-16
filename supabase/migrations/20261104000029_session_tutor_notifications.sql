-- One claimed tutor notification per exact session brief. No automatic retry after uncertain delivery.
create table public.session_tutor_notifications (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  tutor_id uuid not null references public.profiles(id) on delete cascade,
  fingerprint text not null,
  status text not null default 'processing' check (status in ('processing','sent','failed','uncertain')),
  folder_url text,
  folder_ready boolean not null default false,
  files_count integer not null default 0,
  wa_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(session_id,tutor_id,fingerprint)
);
alter table public.session_tutor_notifications enable row level security;
grant select on public.session_tutor_notifications to authenticated;
grant all on public.session_tutor_notifications to service_role;
create policy "session tutor notifications: admin reads" on public.session_tutor_notifications
  for select to authenticated using (public.is_admin());
