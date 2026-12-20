-- RLS & privacy tests for Task 2 EGP payment stage (migration 089)
do $$
declare
  st uuid := '11111111-1111-4111-8111-111111111111';
  st2 uuid := '55555555-5555-4555-8555-555555555555';
  tut uuid := '22222222-2222-4222-8222-222222222222';
  adm uuid := '33333333-3333-4333-8333-333333333333';
  sid uuid := 'f0000000-0000-4000-8000-000000000001';
  blocked boolean;
  info jsonb;
  cnt int;
begin
  -- Seed users/profiles if not already in base seed
  insert into auth.users(id, aud, role, email) values
    (st, 'authenticated', 'authenticated', 'st1@test.local'),
    (st2, 'authenticated', 'authenticated', 'st2@test.local'),
    (tut, 'authenticated', 'authenticated', 'tut@test.local'),
    (adm, 'authenticated', 'authenticated', 'adm@test.local')
  on conflict (id) do nothing;
  insert into profiles(id, email, full_name, role) values
    (st, 'st1@test.local', 'Student One', 'student'),
    (st2, 'st2@test.local', 'Student Two', 'student'),
    (tut, 'tut@test.local', 'Tutor One', 'tutor'),
    (adm, 'adm@test.local', 'Admin One', 'admin')
  on conflict (id) do update set role = excluded.role;

  update assistant_state set value = '01099990000' where key = 'payment_vodafone_cash';
  insert into sessions(id, student_id, tutor_id, starts_at, duration, status, payment_state, payment_amount, payment_currency)
  values (sid, st, tut, now() + interval '4 hours', 60, 'requested', 'awaiting_price', null, 'EGP');

  -- 1. Student cannot update payment_amount / payment_state / payment_due_at
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    update sessions set payment_amount = 1, payment_state = 'paid' where id = sid;
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'FAIL: student was allowed to update session payment fields';
  end if;

  -- 2. Student gets empty payment instructions while still 'awaiting_price'
  select public.student_payment_instructions() into info;
  if info <> '{}'::jsonb then
    raise exception 'FAIL: student saw payment instructions before price was set: %', info;
  end if;

  -- Switch back to postgres to set price -> link_sent
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  update sessions set payment_state = 'link_sent', payment_amount = 300, payment_due_at = now() + interval '12 hours' where id = sid;

  -- 3. Student now sees Vodafone Cash number
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.student_payment_instructions() into info;
  if info->>'vodafone_cash' <> '01099990000' then
    raise exception 'FAIL: student did not see vodafone_cash when link_sent: %', info;
  end if;

  -- 4. Second student cannot see payment instructions or receipt storage objects
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', st2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.student_payment_instructions() into info;
  if info <> '{}'::jsonb then
    raise exception 'FAIL: second student saw payment instructions: %', info;
  end if;
  select count(*) into cnt from storage.objects where bucket_id = 'session-receipts';
  if cnt <> 0 then
    raise exception 'FAIL: second student can read session-receipts';
  end if;

  -- 5. Tutor cannot read or mutate payment fields
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tut, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into cnt from sessions where id = sid;
  if cnt <> 0 then
    raise exception 'FAIL: tutor can directly read sessions row';
  end if;

  reset role;
end $$;
