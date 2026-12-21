-- SQL tests for migration 111: public funnel event hourly rate limit (30/hr), 30-min course_view dedup, and permissions.
begin;

insert into auth.users(id, email) values
  ('11111111-1111-1111-1111-111111111201', 'ev-tutor@test.local');
insert into public.profiles(id, role, full_name, email) values
  ('11111111-1111-1111-1111-111111111201', 'tutor', 'Event Tutor', 'ev-tutor@test.local')
on conflict (id) do update set role = excluded.role;
insert into public.courses(id, slug, title, instructor_id, status) values
  ('22222222-2222-2222-2222-222222222211', 'ev-pub', 'Published Event Course', '11111111-1111-1111-1111-111111111201', 'published'),
  ('22222222-2222-2222-2222-222222222212', 'ev-draft', 'Draft Event Course', '11111111-1111-1111-1111-111111111201', 'draft');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- Draft course returns not_found and inserts nothing
do $$
declare
  v_res text;
begin
  v_res := public.record_public_course_event('hash-a', '22222222-2222-2222-2222-222222222212', 'course_view');
  if v_res <> 'not_found' then raise exception 'expected not_found for draft, got %', v_res; end if;
end $$;

-- course_view dedup within 30 minutes: 1st inserts, 2nd dedupes, after aging 31 minutes inserts again
do $$
declare
  v_r1 text;
  v_r2 text;
  v_r3 text;
  v_cnt integer;
begin
  v_r1 := public.record_public_course_event('hash-dedup', '22222222-2222-2222-2222-222222222211', 'course_view');
  v_r2 := public.record_public_course_event('hash-dedup', '22222222-2222-2222-2222-222222222211', 'course_view');
  if v_r1 <> 'inserted' or v_r2 <> 'deduped' then
    raise exception 'dedup failed: r1=% r2=%', v_r1, v_r2;
  end if;
  update public.course_view_dedup
    set last_seen_at = now() - interval '31 minutes'
    where ip_hash = 'hash-dedup' and course_id = '22222222-2222-2222-2222-222222222211';
  v_r3 := public.record_public_course_event('hash-dedup', '22222222-2222-2222-2222-222222222211', 'course_view');
  if v_r3 <> 'inserted' then
    raise exception 'expected insert after 31m, got %', v_r3;
  end if;
  select count(*) into v_cnt from public.course_events where course_id = '22222222-2222-2222-2222-222222222211' and event_name = 'course_view';
  if v_cnt <> 2 then raise exception 'expected 2 course_view rows, got %', v_cnt; end if;
end $$;

-- 30/hr rate limit on preview_play: 1..30 insert, 31 returns rate_limited without inserting
do $$
declare
  i integer;
  v_res text;
  v_cnt integer;
begin
  for i in 1..30 loop
    v_res := public.record_public_course_event('hash-rl', '22222222-2222-2222-2222-222222222211', 'preview_play');
    if v_res <> 'inserted' then raise exception 'call % failed: %', i, v_res; end if;
  end loop;
  v_res := public.record_public_course_event('hash-rl', '22222222-2222-2222-2222-222222222211', 'preview_play');
  if v_res <> 'rate_limited' then raise exception 'call 31 expected rate_limited, got %', v_res; end if;
  select count(*) into v_cnt from public.course_events where course_id = '22222222-2222-2222-2222-222222222211' and event_name = 'preview_play';
  if v_cnt <> 30 then raise exception 'expected 30 preview_play rows, got %', v_cnt; end if;
end $$;

-- Prune removes stale limit and dedup rows (> 1 day old)
insert into public.course_event_limits(ip_hash, course_id, event_name, hour_at, count)
values ('hash-old', '22222222-2222-2222-2222-222222222211', 'preview_play', now() - interval '2 days', 1);
insert into public.course_view_dedup(ip_hash, course_id, last_seen_at)
values ('hash-old', '22222222-2222-2222-2222-222222222211', now() - interval '2 days');
do $$
begin
  if public.prune_course_token_limits() < 2 then
    raise exception 'expected prune to delete stale event limit and dedup rows';
  end if;
end $$;

-- Permissions: anon and authenticated cannot read limit tables or call RPC
set local role anon;
do $$
begin
  begin
    perform public.record_public_course_event('x', '22222222-2222-2222-2222-222222222211', 'course_view');
    raise exception 'anon must not execute record_public_course_event';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.course_event_limits;
    raise exception 'anon must not read course_event_limits';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
