begin;

-- Per-hashed-IP hourly rate limits (30/hr per course + event_name) for public funnel events.
create table if not exists public.course_event_limits (
  ip_hash text not null,
  course_id uuid not null references public.courses(id) on delete cascade,
  event_name text not null check (event_name in ('course_view', 'preview_play')),
  hour_at timestamptz not null,
  count integer not null check (count between 1 and 30),
  last_at timestamptz not null default now(),
  primary key (ip_hash, course_id, event_name, hour_at)
);
alter table public.course_event_limits enable row level security;
revoke all on public.course_event_limits from public, anon, authenticated;
grant all on public.course_event_limits to service_role;

-- Per-hashed-IP 30-minute deduplication for course_view events.
create table if not exists public.course_view_dedup (
  ip_hash text not null,
  course_id uuid not null references public.courses(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  primary key (ip_hash, course_id)
);
alter table public.course_view_dedup enable row level security;
revoke all on public.course_view_dedup from public, anon, authenticated;
grant all on public.course_view_dedup to service_role;

-- Atomic server-only RPC: verifies published course, enforces 30/hr quota, deduplicates course_view (30 min), and inserts.
-- Returns: 'inserted' | 'deduped' | 'rate_limited' | 'not_found'.
create or replace function public.record_public_course_event(
  p_ip_hash text,
  p_course uuid,
  p_event text,
  p_user uuid default null,
  p_session_key text default null,
  p_meta jsonb default '{}'::jsonb
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
  v_dedup timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'server_only' using errcode = '42501';
  end if;
  if p_event not in ('course_view', 'preview_play') then
    raise exception 'invalid_event' using errcode = '22023';
  end if;
  if nullif(trim(p_ip_hash), '') is null or length(p_ip_hash) > 128 then
    raise exception 'invalid_ip_hash' using errcode = '22023';
  end if;
  if not exists (select 1 from public.courses where id = p_course and status = 'published') then
    return 'not_found';
  end if;

  -- Atomic hourly rate-limit claim (30 per hour per hashed IP + course + event type).
  insert into public.course_event_limits (ip_hash, course_id, event_name, hour_at, count, last_at)
  values (p_ip_hash, p_course, p_event, date_trunc('hour', now()), 1, now())
  on conflict (ip_hash, course_id, event_name, hour_at)
    do update set count = public.course_event_limits.count + 1, last_at = now()
    where public.course_event_limits.count < 30
  returning count into v_count;
  if v_count is null then
    return 'rate_limited';
  end if;

  -- Atomic 30-minute deduplication for course_view.
  if p_event = 'course_view' then
    insert into public.course_view_dedup (ip_hash, course_id, last_seen_at)
    values (p_ip_hash, p_course, now())
    on conflict (ip_hash, course_id)
      do update set last_seen_at = now()
      where public.course_view_dedup.last_seen_at <= now() - interval '30 minutes'
    returning last_seen_at into v_dedup;
    if v_dedup is null then
      return 'deduped';
    end if;
  end if;

  insert into public.course_events (course_id, user_id, session_key, event_name, meta)
  values (p_course, p_user, nullif(trim(p_session_key), ''), p_event, coalesce(p_meta, '{}'::jsonb));
  return 'inserted';
end $$;
revoke all on function public.record_public_course_event(text, uuid, text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_public_course_event(text, uuid, text, uuid, text, jsonb) to service_role;

-- Extend existing daily cleanup job to prune stale event limits and view dedup rows too.
create or replace function public.prune_course_token_limits()
returns integer language plpgsql security definer set search_path = public as $$
declare
  c1 integer := 0;
  c2 integer := 0;
  c3 integer := 0;
  c4 integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'server_only' using errcode = '42501';
  end if;
  delete from public.course_token_limits where minute_at < now() - interval '1 day';
  get diagnostics c1 = row_count;
  delete from public.course_preview_token_limits where minute_at < now() - interval '1 day';
  get diagnostics c2 = row_count;
  delete from public.course_event_limits where hour_at < now() - interval '1 day';
  get diagnostics c3 = row_count;
  delete from public.course_view_dedup where last_seen_at < now() - interval '1 day';
  get diagnostics c4 = row_count;
  return c1 + c2 + c3 + c4;
end $$;
revoke all on function public.prune_course_token_limits() from public, anon, authenticated;
grant execute on function public.prune_course_token_limits() to service_role;

commit;
