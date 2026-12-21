-- Group sessions: up to 5 friends in ONE session. The organizer books; an invite link lets friends join the same session.
begin;

alter table public.sessions
  add column if not exists is_group boolean not null default false,
  add column if not exists group_size smallint,
  add column if not exists invite_code text;
alter table public.sessions drop constraint if exists sessions_group_size_chk;
alter table public.sessions add constraint sessions_group_size_chk
  check ((not is_group and group_size is null) or (is_group and group_size between 2 and 5));
create unique index if not exists sessions_invite_code_key on public.sessions (invite_code) where invite_code is not null;

create table if not exists public.session_participants (
  session_id uuid not null references public.sessions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (session_id, student_id)
);
create index if not exists session_participants_student_idx on public.session_participants (student_id);
alter table public.session_participants enable row level security;

create or replace function public.is_session_member(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.session_participants where session_id = sid and student_id = auth.uid())
$$;
create or replace function public.is_subject_in_my_group(sub uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.sessions s join public.session_participants p on p.session_id = s.id
                 where s.subject_id = sub and p.student_id = auth.uid())
$$;

drop policy if exists "participants: read own or admin" on public.session_participants;
create policy "participants: read own or admin" on public.session_participants for select
  using (student_id = auth.uid() or public.is_admin());

drop policy if exists "sessions: read own, tutor's, admin" on public.sessions;
create policy "sessions: read own, tutor's, admin" on public.sessions for select
  using (student_id = auth.uid() or public.is_admin() or public.is_session_member(id));
drop policy if exists "subjects: read own, assigned, admin" on public.subjects;
create policy "subjects: read own, assigned, admin" on public.subjects for select
  using (student_id = auth.uid() or public.is_admin() or public.is_subject_in_my_group(id));

-- A new group session gets its invite code, and the organizer is the first participant.
create or replace function public.prepare_group_session() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_group then
    if new.invite_code is null then new.invite_code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12); end if;
    if tg_op = 'INSERT' or not old.is_group then new.student_count := 1; end if;
  end if;
  return new;
end $$;
drop trigger if exists prepare_group_session on public.sessions;
create trigger prepare_group_session before insert or update of is_group on public.sessions for each row execute function public.prepare_group_session();

create or replace function public.seat_group_organizer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_group then
    insert into public.session_participants (session_id, student_id) values (new.id, new.student_id) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists seat_group_organizer on public.sessions;
create trigger seat_group_organizer after insert or update of is_group on public.sessions for each row execute function public.seat_group_organizer();

-- Only admins (or the service role) can change the group settings after booking.
create or replace function public.guard_group_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and (new.is_group is distinct from old.is_group or new.group_size is distinct from old.group_size or new.invite_code is distinct from old.invite_code) then
    raise exception 'Group settings are managed by the academy' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists guard_group_columns on public.sessions;
create trigger guard_group_columns before update on public.sessions for each row execute function public.guard_group_columns();

-- Joining happens only through this function (called by the group-join edge function with the service role).
create or replace function public.join_group_session(p_code text, p_student uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.sessions; n int;
begin
  select * into s from public.sessions where invite_code = p_code and is_group for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if s.status::text not in ('requested', 'scheduled') or s.starts_at - interval '12 hours' < now() then
    return jsonb_build_object('ok', false, 'error', 'closed', 'session_id', s.id);
  end if;
  if exists (select 1 from public.session_participants where session_id = s.id and student_id = p_student) then
    return jsonb_build_object('ok', true, 'already', true, 'session_id', s.id);
  end if;
  select count(*) into n from public.session_participants where session_id = s.id;
  if n >= s.group_size then return jsonb_build_object('ok', false, 'error', 'full', 'session_id', s.id); end if;
  insert into public.session_participants (session_id, student_id) values (s.id, p_student);
  update public.sessions set student_count = n + 1 where id = s.id;
  return jsonb_build_object('ok', true, 'session_id', s.id, 'joined', n + 1, 'size', s.group_size);
end $$;
revoke all on function public.join_group_session(text, uuid) from public, anon, authenticated;
grant execute on function public.join_group_session(text, uuid) to service_role;

commit;
