begin;

create table if not exists public.tutor_availability (
  tutor_id uuid primary key references public.profiles(id) on delete cascade,
  timezone text not null default 'Africa/Cairo',
  weekly jsonb not null default '[]'::jsonb,
  days_off jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.tutor_availability enable row level security;

-- No direct client access for tutors, students, or anonymous callers.
-- Reads/writes go strictly through the `tutor` Edge Function (service_role).
revoke all on public.tutor_availability from anon, authenticated;
grant all on public.tutor_availability to service_role;

commit;
