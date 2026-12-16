-- Axiom Academy: role helpers, profile bootstrap, and row-level security.
-- Roles live only in public.profiles.role. Nothing reads a role from the JWT or user metadata.

-- ── Role helpers (security definer so policies can read profiles without recursion) ──
create or replace function public.current_role_name()
returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.is_tutor_of(p_student uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.tutor_students ts
    join public.profiles p on p.id = ts.tutor_id
    where ts.tutor_id = auth.uid() and ts.student_id = p_student and p.role = 'tutor'
  )
$$;

revoke all on function public.current_role_name() from public;
revoke all on function public.is_admin()          from public;
revoke all on function public.is_tutor_of(uuid)   from public;
grant execute on function public.current_role_name() to authenticated;
grant execute on function public.is_admin()          to authenticated;
grant execute on function public.is_tutor_of(uuid)   to authenticated;

-- ── New auth user → student profile (role is never taken from signup metadata) ──
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    'student'
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Only admins (or the service role / SQL console) may change role, id or email ──
create or replace function public.guard_profile_update()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;            -- service role, migrations, seed, or an admin
  end if;
  if new.role is distinct from old.role then
    raise exception 'Only admins can change roles' using errcode = '42501';
  end if;
  if new.id is distinct from old.id or new.email is distinct from old.email then
    raise exception 'id and email cannot be changed here' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger guard_profile_update
  before update on public.profiles
  for each row execute function public.guard_profile_update();

-- ── Table privileges (RLS filters rows; grants decide which verbs exist at all) ──
revoke all on all tables in schema public from anon, authenticated;

grant insert on public.leads to anon, authenticated;   -- public inquiry form: insert only, never select

grant select, update                 on public.profiles       to authenticated;
grant select, insert, update, delete on public.tutor_students to authenticated;
grant select, update, delete         on public.leads          to authenticated;
grant select, insert, update, delete on public.subjects       to authenticated;
grant select, insert, delete         on public.files          to authenticated;
grant select, insert, update, delete on public.sessions       to authenticated;
grant select, insert, update, delete on public.payments       to authenticated;
grant select, insert, update, delete on public.follow_ups     to authenticated;

-- ── profiles ─────────────────────────────────────────────────
create policy "profiles: read own, assigned, or all for admin"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin() or public.is_tutor_of(id));

create policy "profiles: update own or admin"
  on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- ── tutor_students ───────────────────────────────────────────
create policy "tutor_students: participants read"
  on public.tutor_students for select to authenticated
  using (tutor_id = auth.uid() or student_id = auth.uid() or public.is_admin());

create policy "tutor_students: admin writes"
  on public.tutor_students for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ── leads ────────────────────────────────────────────────────
-- Public form: anyone can create a fresh lead, but cannot pre-fill CRM fields.
create policy "leads: public insert"
  on public.leads for insert to anon, authenticated
  with check (status = 'new' and assigned_to is null and notes is null);

create policy "leads: admin read"
  on public.leads for select to authenticated
  using (public.is_admin());

create policy "leads: admin update"
  on public.leads for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "leads: admin delete"
  on public.leads for delete to authenticated
  using (public.is_admin());

-- ── subjects ─────────────────────────────────────────────────
create policy "subjects: read own, assigned, admin"
  on public.subjects for select to authenticated
  using (student_id = auth.uid() or public.is_tutor_of(student_id) or public.is_admin());

create policy "subjects: student inserts own"
  on public.subjects for insert to authenticated
  with check (student_id = auth.uid() or public.is_admin());

create policy "subjects: student updates own"
  on public.subjects for update to authenticated
  using (student_id = auth.uid() or public.is_admin())
  with check (student_id = auth.uid() or public.is_admin());

create policy "subjects: student deletes own"
  on public.subjects for delete to authenticated
  using (student_id = auth.uid() or public.is_admin());

-- ── files ────────────────────────────────────────────────────
create policy "files: read own, assigned, admin"
  on public.files for select to authenticated
  using (student_id = auth.uid() or public.is_tutor_of(student_id) or public.is_admin());

-- The subject must belong to the same student; the path format is enforced by a check constraint.
create policy "files: student inserts own"
  on public.files for insert to authenticated
  with check (
    student_id = auth.uid()
    and exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid())
  );

create policy "files: student deletes own"
  on public.files for delete to authenticated
  using (student_id = auth.uid() or public.is_admin());

-- ── sessions ─────────────────────────────────────────────────
create policy "sessions: read own, tutor's, admin"
  on public.sessions for select to authenticated
  using (student_id = auth.uid() or tutor_id = auth.uid() or public.is_admin());

create policy "sessions: admin inserts"
  on public.sessions for insert to authenticated
  with check (public.is_admin());

-- Tutors can update their own sessions (notes, recording, status); admins anything.
create policy "sessions: tutor or admin updates"
  on public.sessions for update to authenticated
  using (tutor_id = auth.uid() or public.is_admin())
  with check (tutor_id = auth.uid() or public.is_admin());

create policy "sessions: admin deletes"
  on public.sessions for delete to authenticated
  using (public.is_admin());

-- Tutors may not reassign a session to another student or tutor.
create or replace function public.guard_session_update()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.student_id is distinct from old.student_id
     or new.tutor_id is distinct from old.tutor_id
     or new.starts_at is distinct from old.starts_at then
    raise exception 'Only admins can reschedule or reassign sessions' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger guard_session_update
  before update on public.sessions
  for each row execute function public.guard_session_update();

-- ── payments ─────────────────────────────────────────────────
create policy "payments: read own or admin"
  on public.payments for select to authenticated
  using (student_id = auth.uid() or public.is_admin());

create policy "payments: admin writes"
  on public.payments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ── follow_ups (internal CRM only) ───────────────────────────
create policy "follow_ups: admin only"
  on public.follow_ups for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
