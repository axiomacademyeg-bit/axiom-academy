-- Zoom capacity. On a Pro plan one licensed Zoom user hosts one meeting at a time, so overlapping
-- classes need either different times or another licensed user (host). The Zoom account is shared
-- with the sister academy, so the real load is Zoom's own meeting list, mirrored into zoom_busy.

create table public.zoom_hosts (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  zoom_user_id text not null unique,          -- 'me' (the account owner) or the licensed user's email / id
  active boolean not null default true,
  priority int not null default 100,          -- lower is tried first
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
insert into public.zoom_hosts (label, zoom_user_id, priority) values ('Main (shared account)', 'me', 100);

create table public.zoom_busy (
  meeting_id text primary key,
  host_id uuid not null references public.zoom_hosts(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  session_id uuid references public.sessions(id) on delete set null,
  synced_at timestamptz not null default now()
);
create index zoom_busy_window on public.zoom_busy (starts_at, ends_at);

alter table public.sessions
  add column zoom_host_id uuid references public.zoom_hosts(id) on delete set null,
  add column zoom_conflict_at timestamptz;

alter table public.zoom_hosts enable row level security;
alter table public.zoom_busy enable row level security;
create policy zoom_hosts_admin on public.zoom_hosts for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy zoom_busy_admin_read on public.zoom_busy for select to authenticated using (public.is_admin());

-- Minutes kept free between two meetings on one host (classes overrun).
insert into public.assistant_state (key, value) values ('zoom_buffer_min', '10') on conflict (key) do nothing;

create or replace function public.zoom_capacity() returns int
language sql stable security definer set search_path = public as $$
  select greatest(1, (select count(*) from zoom_hosts where active))::int
$$;

-- Busy windows between two times, for steering a booking to a free time. Times only: no names, no topics.
-- A Zoom meeting counts once (by meeting id); an Axiom class that has no meeting yet (confirmed or still a
-- request) counts too, so two requests for the same hour already show as busy.
create or replace function public.zoom_busy_times(p_from timestamptz, p_to timestamptz)
returns json language sql stable security definer set search_path = public as $$
  with buf as (select coalesce((select value from assistant_state where key = 'zoom_buffer_min'), '10')::int as m),
  rows as (
    select b.starts_at, b.ends_at from zoom_busy b
     left join sessions s on s.id = b.session_id
     where b.ends_at > p_from and b.starts_at < p_to and coalesce(s.status, 'scheduled') <> 'cancelled'
    union all
    select s.starts_at, s.starts_at + make_interval(mins => coalesce(s.duration, 60)) from sessions s
     where s.status in ('requested', 'scheduled') and not coalesce(s.is_test, false)
       and s.starts_at < p_to and s.starts_at + make_interval(mins => coalesce(s.duration, 60)) > p_from
       and (s.zoom_meeting_id is null or not exists (select 1 from zoom_busy b where b.meeting_id = s.zoom_meeting_id))
  )
  select json_build_object(
    'capacity', public.zoom_capacity(),
    'buffer_min', (select m from buf),
    'busy', coalesce((select json_agg(json_build_object('s', starts_at, 'e', ends_at) order by starts_at) from rows), '[]'::json))
$$;
revoke all on function public.zoom_busy_times(timestamptz, timestamptz) from public, anon;
grant execute on function public.zoom_busy_times(timestamptz, timestamptz) to authenticated;
revoke all on function public.zoom_capacity() from public, anon;
grant execute on function public.zoom_capacity() to authenticated;
