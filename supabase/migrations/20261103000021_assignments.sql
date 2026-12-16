-- Assignments & capstone projects, with a moderated WhatsApp relay between tutor and student.
-- Every message goes through the "Tutoring" number: the server checks it (filter + AI) and forwards it,
-- so neither side ever sees the other's number, email or name — and tutors never see the academy name.

create type public.assignment_kind as enum ('assignment', 'capstone');
create type public.assignment_status as enum ('requested', 'assigned', 'in_progress', 'delivered', 'cancelled');

create sequence public.assignment_ref_seq start 11;

create table public.assignments (
  id          uuid primary key default gen_random_uuid(),
  ref         int not null unique default nextval('public.assignment_ref_seq'),   -- shown as #A12
  student_id  uuid not null references public.profiles (id) on delete cascade,
  tutor_id    uuid references public.profiles (id) on delete set null,
  subject_id  uuid references public.subjects (id) on delete set null,
  kind        public.assignment_kind not null default 'assignment',
  title       text not null check (char_length(title) between 1 and 200),
  details     text check (char_length(details) <= 4000),
  due_at      timestamptz,
  status      public.assignment_status not null default 'requested',
  tutor_wa_message_id text,             -- the "new assignment" WhatsApp, so a swipe-reply to it is matched
  drive_folder_id text,
  delivered_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.assignments (student_id);
create index on public.assignments (tutor_id) where status in ('assigned', 'in_progress');
create trigger assignments_updated before update on public.assignments for each row execute function public.set_updated_at();

-- What each side sees. body is the forwarded (possibly redacted) text; the original lives in message_reviews (admin only).
create table public.assignment_messages (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  sender        text not null check (sender in ('tutor', 'student', 'team')),
  body          text,
  file_id       uuid references public.files (id) on delete set null,
  file_name     text,
  moderation    text not null default 'clean' check (moderation in ('clean', 'redacted', 'held', 'approved', 'blocked')),
  delivered     boolean not null default false,       -- false until it reached the other side on WhatsApp
  wa_message_id text unique,                          -- incoming id (dedupe)
  out_wa_message_id text,                             -- id of the copy we sent (swipe-replies point here)
  created_at    timestamptz not null default now()
);
create index on public.assignment_messages (assignment_id, created_at);
create index on public.assignment_messages (out_wa_message_id) where out_wa_message_id is not null;

create table public.message_reviews (
  message_id    uuid primary key references public.assignment_messages (id) on delete cascade,
  original      text,
  reason        text,
  drive_id      text,                                 -- a held file waits here until approved
  mime_type     text,
  size          bigint,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);

alter table public.files add column if not exists assignment_id uuid references public.assignments (id) on delete set null;
create index on public.files (assignment_id) where assignment_id is not null;

-- ── RLS ──
alter table public.assignments enable row level security;
alter table public.assignment_messages enable row level security;
alter table public.message_reviews enable row level security;
grant select, insert, update, delete on public.assignments to authenticated;
grant select, update, delete on public.assignment_messages to authenticated;
grant select, update on public.message_reviews to authenticated;
grant usage on sequence public.assignment_ref_seq to authenticated;

create policy "assignments: student reads own, admin all" on public.assignments for select to authenticated
  using (student_id = auth.uid() or public.is_admin());
create policy "assignments: student requests" on public.assignments for insert to authenticated
  with check (public.is_admin() or (student_id = auth.uid() and status = 'requested' and tutor_id is null
    and (subject_id is null or exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid()))));
create policy "assignments: student edits own request, admin all" on public.assignments for update to authenticated
  using (public.is_admin() or (student_id = auth.uid() and status = 'requested'))
  with check (public.is_admin() or (student_id = auth.uid() and status in ('requested', 'cancelled') and tutor_id is null));
create policy "assignments: admin deletes" on public.assignments for delete to authenticated using (public.is_admin());

-- Students see their own messages, and the tutor's only once they passed the check.
create policy "assignment_messages: read" on public.assignment_messages for select to authenticated
  using (public.is_admin() or exists (select 1 from public.assignments a where a.id = assignment_id and a.student_id = auth.uid()
    and (sender = 'student' or moderation in ('clean', 'redacted', 'approved'))));
create policy "assignment_messages: admin writes" on public.assignment_messages for update to authenticated using (public.is_admin());
create policy "assignment_messages: admin deletes" on public.assignment_messages for delete to authenticated using (public.is_admin());

create policy "message_reviews: admin" on public.message_reviews for select to authenticated using (public.is_admin());
create policy "message_reviews: admin updates" on public.message_reviews for update to authenticated using (public.is_admin());
