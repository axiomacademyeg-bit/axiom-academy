-- Test AX- referral code generator and legacy lookup alias (migration 093)
do $$
declare
  u1 uuid := '61111111-1111-4111-8111-111111111111';
  u2 uuid := '62222222-2222-4222-8222-222222222222';
  u3 uuid := '63333333-3333-4333-8333-333333333333';
  c1 text;
  legacy_code text := 'P' || 'A-99AABB';
  new_code text := 'AX-99AABB';
  res jsonb;
  cnt int;
begin
  -- 1. Newly inserted profile gets an AX- code from the trigger generator
  insert into auth.users(id, aud, role, email) values
    (u1, 'authenticated', 'authenticated', 'ax1@test.local'),
    (u2, 'authenticated', 'authenticated', 'ax2@test.local'),
    (u3, 'authenticated', 'authenticated', 'ax3@test.local')
  on conflict (id) do nothing;

  insert into profiles(id, email, full_name, role) values
    (u1, 'ax1@test.local', 'Referrer One', 'student'),
    (u2, 'ax2@test.local', 'Referee Alias', 'student'),
    (u3, 'ax3@test.local', 'Referee New', 'student')
  on conflict (id) do nothing;

  select referral_code into c1 from profiles where id = u1;
  if c1 is null or c1 not like 'AX-%' then
    raise exception 'FAIL: expected generated referral_code to start with AX-, got %', c1;
  end if;

  -- 2. Legacy alias lookup works seamlessly in claim_referral_code
  alter table public.profiles disable trigger guard_profile_growth_fields;
  update profiles set referral_code = new_code where id = u1;
  alter table public.profiles enable trigger guard_profile_growth_fields;
  insert into referral_code_aliases(old_code, new_code) values (legacy_code, new_code);

  perform set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.claim_referral_code(legacy_code) into res;
  if (res->>'ok')::boolean is not true or (res->>'referrer_id')::uuid <> u1 then
    raise exception 'FAIL: legacy alias did not resolve to u1: %', res;
  end if;

  -- 3. Non-admin cannot read referral_code_aliases directly
  begin
    select count(*) into cnt from public.referral_code_aliases;
    raise exception 'FAIL: authenticated user was allowed to read referral_code_aliases';
  exception when insufficient_privilege then
    null;
  end;

  -- 4. Direct AX- code also works
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u3, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.claim_referral_code(new_code) into res;
  if (res->>'ok')::boolean is not true or (res->>'referrer_id')::uuid <> u1 then
    raise exception 'FAIL: new AX- code did not resolve to u1: %', res;
  end if;

  reset role;
end $$;
