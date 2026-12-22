-- Who teaches what, and automatic substitute tutors.
-- tutor_profile.courses: the courses a tutor teaches (free text as written; matched by course_key()).
--   Filled by the tutor (dashboard), the admin (Team page), and learned from every confirmed/completed session.
-- tutor_profile.is_test: the test tutor is never offered to a real student.
-- sessions.sub_*: an automatic search for a substitute when the tutor cancels or is removed (_shared/substitute.ts).
begin;

create table if not exists public.tutor_profile (
  tutor_id uuid primary key references public.profiles(id) on delete cascade,
  courses text[] not null default '{}',
  accepts_substitutes boolean not null default true,
  is_test boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.tutor_profile enable row level security;
revoke all on public.tutor_profile from anon, authenticated;
grant all on public.tutor_profile to service_role;
grant select, insert, update on public.tutor_profile to authenticated;
drop policy if exists tutor_profile_admin on public.tutor_profile;
create policy tutor_profile_admin on public.tutor_profile for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists tutor_profile_own_read on public.tutor_profile;
create policy tutor_profile_own_read on public.tutor_profile for select to authenticated using (tutor_id = auth.uid());

-- "Thermo", "THERMO " and "thermo." are the same course.
create or replace function public.course_key(t text) returns text language sql immutable as $$
  select nullif(regexp_replace(lower(coalesce(t, '')), '[^[:alnum:]]+', '', 'g'), '')
$$;

create or replace function public.learn_tutor_course() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  label text;
  k text;
begin
  if new.tutor_id is null or new.subject_id is null or coalesce(new.is_test, false) then return new; end if;
  if not (new.status = 'completed' or (new.status = 'scheduled' and new.admin_approval_status = 'APPROVED')) then return new; end if;
  select coalesce(nullif(trim(course_code), ''), trim(title)) into label from subjects where id = new.subject_id;
  k := course_key(label);
  if k is null then return new; end if;
  insert into tutor_profile (tutor_id, courses) values (new.tutor_id, array[label])
  on conflict (tutor_id) do update
    set courses = tutor_profile.courses || label, updated_at = now()
    where not tutor_profile.is_test
      and not exists (select 1 from unnest(tutor_profile.courses) c where course_key(c) = k);
  return new;
end $$;
drop trigger if exists zzb_learn_tutor_course on public.sessions;
create trigger zzb_learn_tutor_course after insert or update of status, tutor_id, admin_approval_status on public.sessions
  for each row execute function public.learn_tutor_course();

-- Learn from what already happened.
insert into public.tutor_profile (tutor_id, courses)
select s.tutor_id, array_agg(distinct coalesce(nullif(trim(sub.course_code), ''), trim(sub.title)))
from public.sessions s join public.subjects sub on sub.id = s.subject_id
where s.tutor_id is not null and not coalesce(s.is_test, false)
  and (s.status = 'completed' or (s.status = 'scheduled' and s.admin_approval_status = 'APPROVED'))
  and exists (select 1 from public.profiles p where p.id = s.tutor_id and p.role = 'tutor')
group by s.tutor_id
on conflict (tutor_id) do nothing;

-- The live test tutor (no-op elsewhere).
insert into public.tutor_profile (tutor_id, is_test, accepts_substitutes)
select id, true, false from public.profiles where id = '2bf2fb0b-9b6a-4957-9db8-391c4488fc50'
on conflict (tutor_id) do update set is_test = true, accepts_substitutes = false;

alter table public.sessions
  add column if not exists sub_state text,
  add column if not exists sub_reason text,
  add column if not exists sub_note text,
  add column if not exists sub_started_at timestamptz,
  add column if not exists sub_deadline timestamptz,
  add column if not exists sub_candidates uuid[] not null default '{}',
  add column if not exists sub_declined uuid[] not null default '{}',
  add column if not exists sub_old_tutor uuid;
alter table public.sessions drop constraint if exists sessions_sub_state_check;
alter table public.sessions add constraint sessions_sub_state_check check (sub_state is null or sub_state in ('searching', 'found', 'failed'));
create index if not exists sessions_sub_searching on public.sessions (sub_deadline) where sub_state = 'searching';

-- First tutor to accept wins; everyone else is told it is taken.
create or replace function public.claim_substitute(p_session uuid, p_tutor uuid) returns boolean
language sql security definer set search_path = public, pg_temp as $$
  with won as (
    update sessions set sub_state = 'found'
    where id = p_session and sub_state = 'searching'
      and p_tutor = any (sub_candidates) and not (p_tutor = any (sub_declined))
    returning 1
  )
  select exists (select 1 from won)
$$;
revoke all on function public.claim_substitute(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_substitute(uuid, uuid) to service_role;

commit;
