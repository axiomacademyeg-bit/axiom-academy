-- Axiom Academy: core schema
-- Every table: UUID PK, created_at / updated_at, RLS enabled (policies in the next migration).

create extension if not exists pgcrypto;

-- ── Enums ────────────────────────────────────────────────────
create type public.app_role       as enum ('student', 'tutor', 'admin');
create type public.lead_status    as enum ('new', 'contacted', 'trial', 'paid', 'lost');
create type public.session_status as enum ('scheduled', 'completed', 'cancelled', 'no_show');
create type public.payment_status as enum ('pending', 'paid', 'refunded', 'failed');

-- ── updated_at helper ────────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ── profiles ─────────────────────────────────────────────────
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  email       text,
  phone       text,
  country     text,
  university  text,
  major       text,
  role        public.app_role not null default 'student',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Which tutor teaches which student. Drives tutor visibility everywhere.
create table public.tutor_students (
  id          uuid primary key default gen_random_uuid(),
  tutor_id    uuid not null references public.profiles (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tutor_id, student_id)
);

-- ── leads ────────────────────────────────────────────────────
create table public.leads (
  id           uuid primary key default gen_random_uuid(),
  source       text not null default 'website',
  name         text not null check (char_length(name) between 1 and 200),
  phone        text check (char_length(phone) <= 40),
  email        text check (char_length(email) <= 320),
  country      text check (char_length(country) <= 80),
  subject      text check (char_length(subject) <= 300),
  message      text check (char_length(message) <= 4000),
  status       public.lead_status not null default 'new',
  assigned_to  uuid references public.profiles (id) on delete set null,
  notes        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ── subjects ─────────────────────────────────────────────────
create table public.subjects (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references public.profiles (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 200),
  course_code  text check (char_length(course_code) <= 40),
  university   text check (char_length(university) <= 200),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ── files ────────────────────────────────────────────────────
-- storage_path is always <student_id>/<subject_id>/<file_id>.<ext>; the user's filename lives only in original_name.
create table public.files (
  id             uuid primary key default gen_random_uuid(),
  subject_id     uuid not null references public.subjects (id) on delete cascade,
  student_id     uuid not null references public.profiles (id) on delete cascade,
  original_name  text not null check (char_length(original_name) between 1 and 255),
  storage_path   text not null unique,
  mime_type      text not null,
  size           bigint not null check (size > 0 and size <= 52428800),
  uploaded_at    timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint files_path_format check (
    storage_path = student_id::text || '/' || subject_id::text || '/' || id::text || '.' ||
                   substring(storage_path from '\.([a-z0-9]{2,5})$')
    and substring(storage_path from '\.([a-z0-9]{2,5})$') in
        ('pdf','docx','pptx','xlsx','png','jpg','jpeg','webp','gif','heic','zip')
  ),
  constraint files_mime_allowed check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/png','image/jpeg','image/webp','image/gif','image/heic',
    'application/zip','application/x-zip-compressed'
  ))
);

-- ── sessions ─────────────────────────────────────────────────
create table public.sessions (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references public.profiles (id) on delete cascade,
  tutor_id       uuid references public.profiles (id) on delete set null,
  subject_id     uuid references public.subjects (id) on delete set null,
  starts_at      timestamptz not null,
  duration       integer not null default 60 check (duration between 15 and 480), -- minutes
  status         public.session_status not null default 'scheduled',
  zoom_link      text,
  recording_url  text,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- ── payments ─────────────────────────────────────────────────
create table public.payments (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete cascade,
  package     text not null,
  amount      numeric(10, 2) not null check (amount >= 0),
  currency    char(3) not null default 'QAR',
  status      public.payment_status not null default 'pending',
  paid_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ── follow_ups ───────────────────────────────────────────────
create table public.follow_ups (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid references public.leads (id) on delete cascade,
  student_id  uuid references public.profiles (id) on delete cascade,
  due_at      timestamptz not null,
  note        text not null,
  done        boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint follow_ups_one_target check (num_nonnulls(lead_id, student_id) = 1)
);

-- ── Indexes ──────────────────────────────────────────────────
create index on public.tutor_students (student_id);
create index on public.leads (status, created_at desc);
create index on public.subjects (student_id);
create index on public.files (subject_id);
create index on public.files (student_id);
create index on public.sessions (student_id, starts_at);
create index on public.sessions (tutor_id, starts_at);
create index on public.payments (student_id);
create index on public.follow_ups (done, due_at);

-- ── updated_at triggers ──────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['profiles','tutor_students','leads','subjects','files','sessions','payments','follow_ups'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- ── RLS on every table ───────────────────────────────────────
alter table public.profiles       enable row level security;
alter table public.tutor_students enable row level security;
alter table public.leads          enable row level security;
alter table public.subjects       enable row level security;
alter table public.files          enable row level security;
alter table public.sessions       enable row level security;
alter table public.payments       enable row level security;
alter table public.follow_ups     enable row level security;
