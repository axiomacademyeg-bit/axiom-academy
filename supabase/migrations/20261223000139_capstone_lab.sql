-- Capstone Lab (2026-12-23): Axiom's workshop fabricates a student's capstone design (PCB, mechanical/CNC/3D printing,
-- software/embedded help, expert design reviews) and guides them. We build THEIR design and correct mistakes; we never
-- do the project for them. One project = one request; staff send a quote, the student accepts it, staff track steps.
begin;

create table if not exists public.capstone_projects (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('CAP-' || upper(substr(md5(gen_random_uuid()::text), 1, 5))),
  student_id uuid references public.profiles(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  name text check (char_length(name) <= 200),
  phone text check (char_length(phone) <= 40),
  university text check (char_length(university) <= 160),
  faculty text check (char_length(faculty) <= 160),
  title text not null check (char_length(title) between 1 and 200),
  idea text check (char_length(idea) <= 4000),
  tracks text[] not null default '{}' check (tracks <@ array['pcb', 'mechanical', 'software', 'review']::text[]),
  deadline date,
  status text not null default 'new' check (status in ('new', 'reviewing', 'quoted', 'accepted', 'in_progress', 'ready', 'delivered', 'declined')),
  quote_egp integer check (quote_egp >= 0),
  deposit_egp integer check (deposit_egp >= 0),
  quote_note text check (char_length(quote_note) <= 2000),
  quoted_at timestamptz,
  accepted_at timestamptz,
  paid_egp integer not null default 0 check (paid_egp >= 0),
  source text not null default 'portal' check (source in ('site', 'portal', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists capstone_projects_student on public.capstone_projects (student_id);
create index if not exists capstone_projects_status on public.capstone_projects (status, created_at desc);

create table if not exists public.capstone_steps (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.capstone_projects(id) on delete cascade,
  position integer not null default 0,
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists capstone_steps_project on public.capstone_steps (project_id, position);

-- The thread: messages and files between the student and the workshop. internal = staff-only note.
create table if not exists public.capstone_updates (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.capstone_projects(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  from_staff boolean not null default false,
  internal boolean not null default false,
  body text check (char_length(body) <= 4000),
  file_path text,
  file_name text check (char_length(file_name) <= 240),
  file_size bigint,
  created_at timestamptz not null default now(),
  check (body is not null or file_path is not null)
);
create index if not exists capstone_updates_project on public.capstone_updates (project_id, created_at);

create or replace function public.capstone_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists capstone_projects_touch on public.capstone_projects;
create trigger capstone_projects_touch before update on public.capstone_projects for each row execute function public.capstone_touch();

-- A student's own insert can only open a fresh request: no quote, no payment, no status jump.
create or replace function public.capstone_guard() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.student_id := auth.uid();
    new.status := 'new'; new.source := 'portal';
    new.quote_egp := null; new.deposit_egp := null; new.quote_note := null; new.quoted_at := null; new.accepted_at := null;
    new.paid_egp := 0; new.lead_id := null;
  end if;
  return new;
end $$;
drop trigger if exists capstone_projects_guard on public.capstone_projects;
create trigger capstone_projects_guard before insert on public.capstone_projects for each row execute function public.capstone_guard();

create or replace function public.capstone_step_done() returns trigger language plpgsql as $$
begin
  new.done_at := case when new.status = 'done' then coalesce(new.done_at, now()) else null end;
  return new;
end $$;
drop trigger if exists capstone_steps_done on public.capstone_steps;
create trigger capstone_steps_done before insert or update on public.capstone_steps for each row execute function public.capstone_step_done();

alter table public.capstone_projects enable row level security;
alter table public.capstone_steps enable row level security;
alter table public.capstone_updates enable row level security;

drop policy if exists capstone_projects_admin on public.capstone_projects;
create policy capstone_projects_admin on public.capstone_projects for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists capstone_projects_own_read on public.capstone_projects;
create policy capstone_projects_own_read on public.capstone_projects for select to authenticated using (student_id = auth.uid());
drop policy if exists capstone_projects_own_insert on public.capstone_projects;
create policy capstone_projects_own_insert on public.capstone_projects for insert to authenticated with check (student_id = auth.uid());

drop policy if exists capstone_steps_admin on public.capstone_steps;
create policy capstone_steps_admin on public.capstone_steps for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists capstone_steps_own_read on public.capstone_steps;
create policy capstone_steps_own_read on public.capstone_steps for select to authenticated
  using (exists (select 1 from public.capstone_projects p where p.id = project_id and p.student_id = auth.uid()));

drop policy if exists capstone_updates_admin on public.capstone_updates;
create policy capstone_updates_admin on public.capstone_updates for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists capstone_updates_own_read on public.capstone_updates;
create policy capstone_updates_own_read on public.capstone_updates for select to authenticated
  using (not internal and exists (select 1 from public.capstone_projects p where p.id = project_id and p.student_id = auth.uid()));
drop policy if exists capstone_updates_own_insert on public.capstone_updates;
create policy capstone_updates_own_insert on public.capstone_updates for insert to authenticated
  with check (author_id = auth.uid() and not from_staff and not internal
    and exists (select 1 from public.capstone_projects p where p.id = project_id and p.student_id = auth.uid()));

grant select, insert, update, delete on public.capstone_projects, public.capstone_steps, public.capstone_updates to authenticated;

-- Student accepts a quote (the only status change a student can make).
create or replace function public.capstone_accept(p_id uuid) returns boolean
language sql security definer set search_path = public as $$
  with u as (
    update public.capstone_projects set status = 'accepted', accepted_at = now()
    where id = p_id and student_id = auth.uid() and status = 'quoted' returning 1
  ) select exists (select 1 from u);
$$;
revoke all on function public.capstone_accept(uuid) from public;
grant execute on function public.capstone_accept(uuid) to authenticated;

-- A request sent from the website before the student had an account is linked once they sign in with the same number.
create or replace function public.capstone_claim() returns integer
language sql security definer set search_path = public as $$
  with me as (
    select right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as d from public.profiles where id = auth.uid()
  ), u as (
    update public.capstone_projects p set student_id = auth.uid()
    from me
    where p.student_id is null and length(me.d) = 10
      and right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10) = me.d
    returning 1
  ) select count(*)::int from u;
$$;
revoke all on function public.capstone_claim() from public;
grant execute on function public.capstone_claim() to authenticated;

-- Payment numbers only for the student's own accepted, not fully paid project.
create or replace function public.capstone_pay_info(p_id uuid) returns jsonb
language sql security definer stable set search_path = public as $$
  select case when exists (
    select 1 from public.capstone_projects
    where id = p_id and student_id = auth.uid() and status in ('accepted', 'in_progress', 'ready')
      and coalesce(quote_egp, 0) > paid_egp
  ) then jsonb_build_object(
    'vodafone_cash', coalesce((select value from public.assistant_state where key = 'payment_vodafone_cash'), ''),
    'instapay', coalesce((select value from public.assistant_state where key = 'payment_instapay'), '')
  ) else '{}'::jsonb end;
$$;
revoke all on function public.capstone_pay_info(uuid) from public;
grant execute on function public.capstone_pay_info(uuid) to authenticated;

-- Files: design files (Gerber, STEP, STL, code, PDF, photos). Path = <project id>/<name>.
insert into storage.buckets (id, name, public, file_size_limit)
values ('capstone-files', 'capstone-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "capstone_files: upload" on storage.objects;
create policy "capstone_files: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'capstone-files' and (public.is_admin() or exists (
    select 1 from public.capstone_projects p where p.id::text = (storage.foldername(objects.name))[1] and p.student_id = auth.uid())));
drop policy if exists "capstone_files: read" on storage.objects;
create policy "capstone_files: read" on storage.objects for select to authenticated
  using (bucket_id = 'capstone-files' and (public.is_admin() or exists (
    select 1 from public.capstone_projects p where p.id::text = (storage.foldername(objects.name))[1] and p.student_id = auth.uid())));
drop policy if exists "capstone_files: admin delete" on storage.objects;
create policy "capstone_files: admin delete" on storage.objects for delete to authenticated
  using (bucket_id = 'capstone-files' and public.is_admin());

commit;
