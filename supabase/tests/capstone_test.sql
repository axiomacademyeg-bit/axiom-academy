-- Capstone Lab (migration 139): a student opens only fresh requests, sees only their own project, cannot set prices or
-- payments, can accept a quote once, never sees staff-only notes; a website request is linked by phone on sign-in.
begin;

create schema tests;
grant usage on schema tests to anon, authenticated;
create function tests.login(p_role text, p_sub uuid default null) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', p_role)::text, true);
  execute format('set local role %I', p_role);
end $$;
create function tests.eq(actual anyelement, expected anyelement, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL: % (expected %, got %)', label, expected, actual; end if;
  raise notice 'ok  %', label;
end $$;
create function tests.denied(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok  % (rejected: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create function tests.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint; begin execute stmt; get diagnostics n = row_count; return n; end $$;
grant execute on all functions in schema tests to anon, authenticated;

update public.profiles set phone = '+20 100 111 2233' where id = '00000000-0000-0000-0000-0000000000c1';
-- A website request (no account yet) from the same number, and one from somebody else.
insert into public.capstone_projects (id, name, phone, title, tracks, source) values
  ('c0000000-0000-0000-0000-000000000001', 'Site Student', '01001112233', 'Line follower robot', '{pcb,mechanical}', 'site'),
  ('c0000000-0000-0000-0000-000000000002', 'Someone Else', '01009998877', 'Solar tracker', '{mechanical}', 'site');

-- ════════════ student ════════════
select tests.login('authenticated', '00000000-0000-0000-0000-0000000000c1');
select tests.eq((select count(*) from public.capstone_projects), 0::bigint, 'student sees no unlinked request');
select tests.eq(public.capstone_claim(), 1, 'website request is linked by phone');
select tests.eq((select count(*) from public.capstone_projects), 1::bigint, 'student now sees exactly their request');

insert into public.capstone_projects (id, title, tracks, status, quote_egp, paid_egp, source, student_id)
values ('c0000000-0000-0000-0000-000000000003', 'Smart irrigation', '{software}', 'delivered', 5, 99999, 'admin', '00000000-0000-0000-0000-0000000000c2');
select tests.eq((select status || '|' || coalesce(quote_egp::text, '-') || '|' || paid_egp || '|' || source || '|' || student_id
  from public.capstone_projects where id = 'c0000000-0000-0000-0000-000000000003'),
  'new|-|0|portal|00000000-0000-0000-0000-0000000000c1', 'student insert is forced to a fresh request of their own');
select tests.eq(tests.affected($$update public.capstone_projects set quote_egp = 1, status = 'delivered' where id = 'c0000000-0000-0000-0000-000000000003'$$), 0::bigint, 'student cannot set price or status');
select tests.eq(public.capstone_accept('c0000000-0000-0000-0000-000000000003'), false, 'cannot accept a project without a quote');
select tests.eq(tests.affected($$insert into public.capstone_updates (project_id, author_id, body) values ('c0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c1', 'Here is my schematic')$$), 1::bigint, 'student can message their project');
select tests.denied($$insert into public.capstone_updates (project_id, author_id, body, from_staff) values ('c0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c1', 'fake staff', true)$$, 'student cannot post as staff');
select tests.denied($$insert into public.capstone_updates (project_id, author_id, body) values ('c0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'not mine')$$, 'student cannot post on another project');
select tests.denied($$insert into storage.objects (bucket_id, name) values ('capstone-files', 'c0000000-0000-0000-0000-000000000002/x.zip')$$, 'student cannot upload to another project');
select tests.eq(tests.affected($$insert into storage.objects (bucket_id, name) values ('capstone-files', 'c0000000-0000-0000-0000-000000000003/gerber.zip')$$), 1::bigint, 'student can upload to their project');
select tests.eq(public.capstone_pay_info('c0000000-0000-0000-0000-000000000003'), '{}'::jsonb, 'no payment numbers before a quote is accepted');

-- ════════════ admin ════════════
select tests.login('authenticated', '00000000-0000-0000-0000-0000000000a1');
select tests.eq((select count(*) from public.capstone_projects), 3::bigint, 'admin sees every project');
update public.capstone_projects set status = 'quoted', quote_egp = 4500, deposit_egp = 2000, quoted_at = now() where id = 'c0000000-0000-0000-0000-000000000003';
insert into public.capstone_updates (project_id, author_id, from_staff, internal, body) values ('c0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', true, true, 'Margin note: staff only');
insert into public.capstone_steps (project_id, position, title, status) values ('c0000000-0000-0000-0000-000000000003', 1, 'Design review', 'done');
select tests.eq((select done_at is not null from public.capstone_steps where project_id = 'c0000000-0000-0000-0000-000000000003'), true, 'a done step is time-stamped');

-- ════════════ student again ════════════
select tests.login('authenticated', '00000000-0000-0000-0000-0000000000c1');
select tests.eq((select count(*) from public.capstone_updates where project_id = 'c0000000-0000-0000-0000-000000000003'), 1::bigint, 'student never sees staff-only notes');
select tests.eq((select count(*) from public.capstone_steps), 1::bigint, 'student sees the steps of their project');
select tests.eq(public.capstone_accept('c0000000-0000-0000-0000-000000000003'), true, 'student accepts the quote');
select tests.eq(public.capstone_accept('c0000000-0000-0000-0000-000000000003'), false, 'a quote is accepted only once');
reset role;
insert into public.assistant_state (key, value) values ('payment_instapay', 'axiom@instapay') on conflict (key) do update set value = excluded.value;
select tests.login('authenticated', '00000000-0000-0000-0000-0000000000c1');
select tests.eq(public.capstone_pay_info('c0000000-0000-0000-0000-000000000003') ->> 'instapay', 'axiom@instapay', 'payment numbers show after acceptance');

-- ════════════ another student ════════════
select tests.login('authenticated', '00000000-0000-0000-0000-0000000000c2');
select tests.eq((select count(*) from public.capstone_projects), 0::bigint, 'other student sees nothing');
select tests.eq((select count(*) from public.capstone_updates), 0::bigint, 'other student sees no messages');
select tests.eq(public.capstone_pay_info('c0000000-0000-0000-0000-000000000003'), '{}'::jsonb, 'other student gets no payment numbers');

rollback;
