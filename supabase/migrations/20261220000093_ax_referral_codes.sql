begin;

-- Alias table so previously shared legacy referral codes keep working after rename to AX-.
create table if not exists public.referral_code_aliases (
  old_code text primary key,
  new_code text not null,
  created_at timestamptz not null default now()
);

alter table public.referral_code_aliases enable row level security;
revoke all on public.referral_code_aliases from public, anon, authenticated;
grant all on public.referral_code_aliases to service_role;

-- Update generator to emit AX- codes only (never colliding with existing profiles or aliases).
create or replace function public.generate_profile_referral_code()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare
  candidate text;
begin
  if new.referral_code is null then
    loop
      candidate := 'AX-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
      exit when not exists (select 1 from public.profiles where referral_code = candidate)
            and not exists (select 1 from public.referral_code_aliases where new_code = candidate);
    end loop;
    new.referral_code := candidate;
  end if;
  return new;
end $$;

revoke all on function public.generate_profile_referral_code() from public, anon, authenticated;

-- Rename every existing legacy referral code to AX- while preserving uniqueness and storing its alias.
do $$
declare
  r record;
  next_code text;
begin
  for r in
    select id, referral_code
    from public.profiles
    where referral_code like 'P' || 'A-%'
    order by id
  loop
    next_code := 'AX-' || substr(r.referral_code, 4);
    while exists (select 1 from public.profiles where referral_code = next_code) loop
      next_code := 'AX-' || upper(substr(md5(random()::text || r.id::text || clock_timestamp()::text), 1, 6));
    end loop;
    insert into public.referral_code_aliases (old_code, new_code)
    values (r.referral_code, next_code)
    on conflict (old_code) do update set new_code = excluded.new_code;
    update public.profiles set referral_code = next_code where id = r.id;
  end loop;
end $$;

-- Guard referral & credit columns from direct client tampering, while allowing claim_referral_code RPC.
create or replace function public.guard_profile_growth_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.free_session_credits is distinct from old.free_session_credits
       or new.referral_code is distinct from old.referral_code
       or (new.referred_by_id is distinct from old.referred_by_id and current_setting('axiom.claiming_referral', true) is distinct from '1') then
      raise exception 'growth_credits_and_referral_are_protected' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

revoke all on function public.guard_profile_growth_fields() from public, anon, authenticated;

-- Update claim_referral_code to resolve old aliases seamlessly.
create or replace function public.claim_referral_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := upper(trim(coalesce(p_code, '')));
  v_resolved text;
  v_referrer uuid;
  v_me public.profiles;
  v_paid_count integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if v_clean = '' then
    return jsonb_build_object('ok', false, 'error', 'empty_code');
  end if;
  select * into v_me from public.profiles where id = v_uid for update;
  if v_me.id is null or v_me.role <> 'student' then
    return jsonb_build_object('ok', false, 'error', 'student_only');
  end if;
  if v_me.referred_by_id is not null then
    return jsonb_build_object('ok', true, 'already_linked', true);
  end if;

  select coalesce((select new_code from public.referral_code_aliases where old_code = v_clean), v_clean) into v_resolved;
  select id into v_referrer from public.profiles where referral_code = v_resolved;
  if v_referrer is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  if v_referrer = v_uid then
    return jsonb_build_object('ok', false, 'error', 'self_referral');
  end if;
  select count(*) into v_paid_count from public.sessions where student_id = v_uid and payment_state = 'paid';
  if v_paid_count > 0 then
    return jsonb_build_object('ok', false, 'error', 'already_paid_student');
  end if;

  perform set_config('axiom.claiming_referral', '1', true);
  update public.profiles set referred_by_id = v_referrer where id = v_uid;
  perform set_config('axiom.claiming_referral', '0', true);
  insert into public.referrals(referrer_id, referee_id, referee_phone_digits, status)
  values (
    v_referrer,
    v_uid,
    nullif(regexp_replace(coalesce(v_me.phone, ''), '\D', '', 'g'), ''),
    'signed_up'
  )
  on conflict (referee_id) do nothing;

  return jsonb_build_object('ok', true, 'referrer_id', v_referrer);
end $$;

revoke all on function public.claim_referral_code(text) from public, anon;
grant execute on function public.claim_referral_code(text) to authenticated, service_role;

commit;
