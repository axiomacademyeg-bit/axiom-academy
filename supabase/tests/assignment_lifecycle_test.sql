-- Runs against the real triggers as a student and as the server (no JWT). The state machine itself
-- lives in assignment-state.ts and is covered by assignment_lifecycle_test.ts.
begin;
do $$
declare
  s uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); t uuid := gen_random_uuid();
  a uuid; f uuid;
  col text;
begin
  insert into auth.users (id) values (s), (s2), (t);
  insert into public.profiles (id, role, full_name) values
    (s, 'student', 'Student'), (s2, 'student', 'Other'), (t, 'tutor', 'Tutor')
    on conflict (id) do update set role = excluded.role;

  -- Student identity
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', s::text, true);
  insert into public.assignments (student_id, title) values (s, 'Paper') returning id into a;

  begin
    insert into public.assignments (student_id, title, payment_collection_state) values (s, 'x', 'VERIFIED');
    raise exception 'FAIL: student inserted a paid assignment';
  exception when insufficient_privilege then null; end;
  begin
    update public.assignments set payment_collection_state = 'VERIFIED', legacy_migrated = true where id = a;
    raise exception 'FAIL: student marked own assignment paid';
  exception when insufficient_privilege then null; end;
  update public.assignments set title = 'Paper 2' where id = a;
  if (select title from public.assignments where id = a) <> 'Paper 2' then raise exception 'FAIL: student edit'; end if;

  -- Server identity
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if auth.uid() is not null then raise exception 'FAIL: test is not running as server'; end if;

  if not exists (select 1 from public.assignment_financials where assignment_id = a) then
    raise exception 'FAIL: financials row not created';
  end if;
  foreach col in array array['tutor_cost_agreed', 'tutor_price_proposed', 'tutor_price_confirmed_at'] loop
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'assignments' and column_name = col) then
      raise exception 'FAIL: % readable on assignments', col;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.assignment_financials', 'select') and exists (
    select 1 from pg_policies where tablename = 'assignment_financials' and 'anon' = any(roles)) then
    raise exception 'FAIL: anon policy on financials';
  end if;

  update public.assignments set tutor_id = t, lifecycle_state = 'AWAITING_STUDENT_PAYMENT', payment_collection_state = 'LINK_SENT',
    student_price_final = 150, currency = 'AED', ziina_payment_url = 'https://pay.ziina.com/x' where id = a;
  update public.assignment_financials set tutor_cost_agreed = 90 where assignment_id = a;
  update public.assignments set student_price_final = 150, quote_version = quote_version where id = a;
  if (select tutor_cost_agreed from public.assignment_financials where assignment_id = a) <> 90
     or (select gross_margin from public.assignment_financials where assignment_id = a) <> 60 then
    raise exception 'FAIL: assignment update lost tutor cost or margin';
  end if;

  -- Hard gate 1: paid status alone is not enough
  begin
    update public.assignments set lifecycle_state = 'IN_PROGRESS', payment_collection_state = 'VERIFIED' where id = a;
    raise exception 'FAIL: IN_PROGRESS without a verified proof';
  exception when insufficient_privilege then null; end;
  insert into public.assignment_files (assignment_id, uploaded_by_role, file_stage, classification, storage_key, sha256_hash, safe_file_name)
    values (a, 'STUDENT', 'PAYMENT_PROOF', 'PAYMENT_RECEIPT_PRIVATE', 'drive:x', 'h', 'r.png') returning id into f;
  insert into public.assignment_payment_proofs (assignment_id, file_id, sha256_hash, expected_amount, status, verified_by_admin_id, quote_version)
    values (a, f, 'h', 150, 'VERIFIED', (select id from public.profiles where id = t), (select quote_version from public.assignments where id = a));
  update public.assignments set lifecycle_state = 'IN_PROGRESS', payment_collection_state = 'VERIFIED' where id = a;

  -- Hard gate 2: QA and a final file before delivery
  begin
    update public.assignments set lifecycle_state = 'DELIVERED' where id = a;
    raise exception 'FAIL: DELIVERED without QA';
  exception when insufficient_privilege then null; end;

  -- Hard gate 3: dispute blocks payout
  begin
    update public.assignments set exception_state = 'DISPUTED', tutor_payout_state = 'AUTHORIZED' where id = a;
    raise exception 'FAIL: payout on a disputed assignment';
  exception when insufficient_privilege then null; end;

  -- Ledger is immutable
  insert into public.assignment_financial_events (assignment_id, event_type, actor_role) values (a, 'TEST', 'OWNER');
  begin
    delete from public.assignment_financial_events where assignment_id = a;
    raise exception 'FAIL: ledger delete allowed';
  exception when insufficient_privilege then null; end;

  -- Student can still cancel an open request
  perform set_config('request.jwt.claims', json_build_object('sub', s2, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', s2::text, true);
  insert into public.assignments (student_id, title) values (s2, 'Open') returning id into a;
  update public.assignments set status = 'cancelled' where id = a;
  if (select lifecycle_state::text from public.assignments where id = a) <> 'CANCELLED' then raise exception 'FAIL: student cancel'; end if;

  if to_regprocedure('public.transition_assignment(uuid,integer,text,uuid,text,text,jsonb)') is not null then
    raise exception 'FAIL: stale RPC still present';
  end if;
end $$;
rollback;
