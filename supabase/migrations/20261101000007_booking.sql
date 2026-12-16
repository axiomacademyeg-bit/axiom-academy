-- Booking system, part 2: students request sessions in open slots and attach materials.
--
-- Flow: admin sets weekly availability → student picks a free slot, a subject, uploads files and
-- writes what they need → session row with status 'requested' → admin confirms (tutor, Zoom) → 'scheduled'.
-- All times are interpreted in the academy's timezone (Asia/Qatar, UTC+3) for availability windows.

-- ── Weekly availability (admin-managed) ─────────────────────
create table public.availability (
  id            uuid primary key default gen_random_uuid(),
  weekday       smallint not null check (weekday between 0 and 6),   -- 0 = Sunday … 6 = Saturday
  start_time    time not null,
  end_time      time not null,
  slot_minutes  integer not null default 60 check (slot_minutes between 15 and 240),
  capacity      integer not null default 1 check (capacity between 1 and 50), -- parallel sessions per slot
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint availability_window check (end_time > start_time)
);
create trigger set_updated_at before update on public.availability
  for each row execute function public.set_updated_at();
alter table public.availability enable row level security;
revoke all on public.availability from anon, authenticated;
grant select on public.availability to authenticated;
grant insert, update, delete on public.availability to authenticated;

create policy "availability: signed-in users read"
  on public.availability for select to authenticated using (true);
create policy "availability: admin writes"
  on public.availability for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Academy-wide booking rules in one row.
create table public.booking_settings (
  id                 boolean primary key default true check (id),   -- singleton
  timezone           text not null default 'Asia/Qatar',
  min_notice_hours   integer not null default 12 check (min_notice_hours between 0 and 336),
  horizon_days       integer not null default 21 check (horizon_days between 1 and 90),
  max_open_requests  integer not null default 3 check (max_open_requests between 1 and 20),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
insert into public.booking_settings default values;
create trigger set_updated_at before update on public.booking_settings
  for each row execute function public.set_updated_at();
alter table public.booking_settings enable row level security;
revoke all on public.booking_settings from anon, authenticated;
grant select, update on public.booking_settings to authenticated;
create policy "booking_settings: signed-in users read"
  on public.booking_settings for select to authenticated using (true);
create policy "booking_settings: admin updates"
  on public.booking_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ── Sessions: student's request note + files attached to a session ──
alter table public.sessions add column request_note text check (char_length(request_note) <= 2000);
alter table public.files add column session_id uuid references public.sessions (id) on delete set null;
create index on public.files (session_id);

-- ── Busy slots, without exposing who booked them ────────────
create or replace function public.busy_slots(p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, duration integer)
language sql stable security definer set search_path = public as $$
  select s.starts_at, s.duration
  from public.sessions s
  where s.status in ('requested', 'scheduled')
    and s.starts_at < p_to
    and s.starts_at + make_interval(mins => s.duration) > p_from
$$;
revoke all on function public.busy_slots(timestamptz, timestamptz) from public;
grant execute on function public.busy_slots(timestamptz, timestamptz) to authenticated;

-- ── Students may request (insert) and cancel their own requests ──
create policy "sessions: student requests own"
  on public.sessions for insert to authenticated
  with check (
    student_id = auth.uid()
    and status = 'requested'
    and tutor_id is null and zoom_link is null and recording_url is null and notes is null
    and (subject_id is null or exists (select 1 from public.subjects x where x.id = subject_id and x.student_id = auth.uid()))
  );

create policy "sessions: student cancels own request"
  on public.sessions for update to authenticated
  using (student_id = auth.uid() and status in ('requested', 'scheduled'))
  with check (student_id = auth.uid());

-- Validate every non-admin request against availability, notice, horizon, capacity and open-request limit.
create or replace function public.validate_session_request()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cfg public.booking_settings;
  local_ts timestamp;
  open_count integer;
  fits boolean;
  taken integer;
  cap integer;
begin
  if auth.uid() is null or public.is_admin() then return new; end if;

  select * into cfg from public.booking_settings limit 1;
  if new.starts_at < now() + make_interval(hours => cfg.min_notice_hours) then
    raise exception 'too_soon' using errcode = 'P0001', hint = 'Pick a later time';
  end if;
  if new.starts_at > now() + make_interval(days => cfg.horizon_days) then
    raise exception 'too_far' using errcode = 'P0001';
  end if;

  select count(*) into open_count from public.sessions
  where student_id = new.student_id and status = 'requested';
  if open_count >= cfg.max_open_requests then
    raise exception 'too_many_requests' using errcode = 'P0001';
  end if;

  -- The slot must sit fully inside an active availability window that uses this slot length.
  local_ts := new.starts_at at time zone cfg.timezone;
  select a.capacity, true into cap, fits
  from public.availability a
  where a.active
    and a.weekday = extract(dow from local_ts)
    and a.slot_minutes = new.duration
    and local_ts::time >= a.start_time
    and (local_ts + make_interval(mins => new.duration))::time <= a.end_time
    and mod((extract(epoch from (local_ts::time - a.start_time)) / 60)::int, a.slot_minutes) = 0
  order by a.capacity desc
  limit 1;
  if not coalesce(fits, false) then
    raise exception 'outside_availability' using errcode = 'P0001';
  end if;

  select count(*) into taken from public.busy_slots(new.starts_at, new.starts_at + make_interval(mins => new.duration));
  if taken >= cap then
    raise exception 'slot_taken' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger validate_session_request
  before insert on public.sessions
  for each row execute function public.validate_session_request();

-- Extend the update guard: a student can only cancel (and only their own booking); nothing else.
create or replace function public.guard_session_update()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;

  if old.student_id = auth.uid() and old.tutor_id is distinct from auth.uid() then
    if new.status <> 'cancelled'
       or (new.student_id, new.tutor_id, new.subject_id, new.starts_at, new.duration, new.zoom_link, new.recording_url, new.notes, new.request_note)
          is distinct from
          (old.student_id, old.tutor_id, old.subject_id, old.starts_at, old.duration, old.zoom_link, old.recording_url, old.notes, old.request_note) then
      raise exception 'Students can only cancel a booking' using errcode = '42501';
    end if;
    if old.status = 'scheduled' and old.starts_at < now() + interval '24 hours' then
      raise exception 'late_cancel' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if new.student_id is distinct from old.student_id
     or new.tutor_id is distinct from old.tutor_id
     or new.starts_at is distinct from old.starts_at then
    raise exception 'Only admins can reschedule or reassign sessions' using errcode = '42501';
  end if;
  return new;
end $$;

-- ── Files attached to a session must belong to that student's session ──
drop policy "files: student inserts own" on public.files;
create policy "files: student inserts own"
  on public.files for insert to authenticated
  with check (
    student_id = auth.uid()
    and exists (select 1 from public.subjects s where s.id = subject_id and s.student_id = auth.uid())
    and (session_id is null or exists (select 1 from public.sessions se where se.id = session_id and se.student_id = auth.uid()))
  );

-- Tutors also see the files attached to sessions they teach (even before a formal assignment).
drop policy "files: read own, assigned, admin" on public.files;
create policy "files: read own, assigned, admin"
  on public.files for select to authenticated
  using (
    student_id = auth.uid() or public.is_tutor_of(student_id) or public.is_admin()
    or exists (select 1 from public.sessions se where se.id = session_id and se.tutor_id = auth.uid())
  );

-- Default weekly hours to start from (admin edits these in Admin → Availability).
insert into public.availability (weekday, start_time, end_time, slot_minutes, capacity)
select d, time '16:00', time '22:00', 60, 2 from generate_series(0, 4) d   -- Sun–Thu evenings
union all
select 6, time '12:00', time '20:00', 60, 2;                                  -- Saturday afternoon

-- Storage: the session's tutor can download materials attached to that session.
drop policy "student-materials: read own, assigned, admin" on storage.objects;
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
      or exists (
           select 1 from public.files f join public.sessions se on se.id = f.session_id
           where f.storage_path = name and se.tutor_id = auth.uid())
    )
  );

-- Students see only the *names* of their own tutors (never email/phone).
create or replace function public.my_tutors()
returns table (id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select distinct p.id, p.full_name
  from public.profiles p
  where p.role in ('tutor', 'admin')
    and (
      exists (select 1 from public.tutor_students ts where ts.student_id = auth.uid() and ts.tutor_id = p.id)
      or exists (select 1 from public.sessions s where s.student_id = auth.uid() and s.tutor_id = p.id)
    )
$$;
revoke all on function public.my_tutors() from public;
grant execute on function public.my_tutors() to authenticated;
