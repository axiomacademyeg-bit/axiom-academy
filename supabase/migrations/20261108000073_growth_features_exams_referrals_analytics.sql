-- Migration 73: App Growth Features (Phases 1–7)
-- 1. Cascade-safe immutable ledger delete when parent assignment is deleted (fixes account deletion with assignments).
-- 2. Profiles growth columns (referral_code, referred_by_id, free_session_credits, last_active_at, signup_source, analytics_opt_out, churn_nudged_at).
-- 3. Exams calendar table (midterm, final, quiz) with 7d/3d/1d reminder tracking.
-- 4. Referrals table & anti-abuse RPCs (claim_referral_code, award_referral_credit).
-- 5. Server-side Meta CAPI event log (meta_capi_events) for Pixel 1829861184819102.
-- 6. Admin Growth Intelligence RPC (Demand Map, Value Tiers & Churn Signals, Weekly Top 10 Content Insights).

-- ── 1. Fix cascade delete on assignment_financial_events when parent assignment is deleted ──
create or replace function public.prevent_immutable_ledger_mutation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.assignments where id = old.assignment_id) then
    return old;
  end if;
  raise exception 'immutable_ledger_cannot_be_modified' using errcode = '42501';
end $$;

revoke all on function public.prevent_immutable_ledger_mutation() from public, anon, authenticated;

-- ── 2. Profiles growth & referral columns ──
alter table public.profiles
  add column if not exists referral_code text unique,
  add column if not exists referred_by_id uuid references public.profiles(id) on delete set null,
  add column if not exists free_session_credits integer not null default 0 check (free_session_credits >= 0),
  add column if not exists last_active_at timestamptz default now(),
  add column if not exists signup_source text not null default 'web' check (signup_source in ('web', 'ios', 'android', 'whatsapp')),
  add column if not exists analytics_opt_out boolean not null default false,
  add column if not exists churn_nudged_at timestamptz;

create or replace function public.generate_profile_referral_code()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare
  candidate text;
begin
  if new.referral_code is null then
    loop
      candidate := 'PA-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
      exit when not exists (select 1 from public.profiles where referral_code = candidate);
    end loop;
    new.referral_code := candidate;
  end if;
  return new;
end $$;

drop trigger if exists trg_profile_referral_code on public.profiles;
create trigger trg_profile_referral_code
  before insert on public.profiles
  for each row execute function public.generate_profile_referral_code();

-- Backfill referral_code for existing profiles
do $$
declare
  r record;
  candidate text;
begin
  for r in select id from public.profiles where referral_code is null loop
    loop
      candidate := 'PA-' || upper(substr(md5(random()::text || r.id::text || clock_timestamp()::text), 1, 6));
      exit when not exists (select 1 from public.profiles where referral_code = candidate);
    end loop;
    update public.profiles set referral_code = candidate where id = r.id;
  end loop;
end $$;

-- Guard referral & credit columns from direct client tampering
create or replace function public.guard_profile_growth_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.free_session_credits is distinct from old.free_session_credits
       or new.referral_code is distinct from old.referral_code
       or new.referred_by_id is distinct from old.referred_by_id then
      raise exception 'growth_credits_and_referral_are_protected' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_profile_growth_fields on public.profiles;
create trigger guard_profile_growth_fields
  before update on public.profiles
  for each row execute function public.guard_profile_growth_fields();

revoke all on function public.generate_profile_referral_code() from public, anon, authenticated;
revoke all on function public.guard_profile_growth_fields() from public, anon, authenticated;

-- ── 3. Exams calendar table (Phase 3) ──
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  kind text not null check (kind in ('midterm', 'final', 'quiz')),
  title text,
  exam_date date not null,
  reminded_7d_at timestamptz,
  reminded_3d_at timestamptz,
  reminded_1d_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_exams_student_date on public.exams(student_id, exam_date);
create index if not exists idx_exams_date on public.exams(exam_date);

alter table public.exams enable row level security;
revoke all on public.exams from public, anon;
grant select, insert, update, delete on public.exams to authenticated;
grant all on public.exams to service_role;

drop policy if exists "exams: student crud own or admin all" on public.exams;
create policy "exams: student crud own or admin all"
  on public.exams for all to authenticated
  using (student_id = auth.uid() or public.is_admin())
  with check (student_id = auth.uid() or public.is_admin());

-- ── 4. Referrals table & RPCs (Phase 6) ──
create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referee_id uuid not null unique references public.profiles(id) on delete cascade,
  referee_phone_digits text,
  status text not null default 'signed_up' check (status in ('signed_up', 'rewarded', 'rejected')),
  rewarded_session_id uuid references public.sessions(id) on delete set null,
  rewarded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint referrals_no_self check (referrer_id <> referee_id)
);

create unique index if not exists idx_referrals_rewarded_phone
  on public.referrals(referee_phone_digits)
  where status = 'rewarded' and referee_phone_digits is not null;

alter table public.referrals enable row level security;
revoke all on public.referrals from public, anon;
grant select on public.referrals to authenticated;
grant all on public.referrals to service_role;

drop policy if exists "referrals: read own or admin" on public.referrals;
create policy "referrals: read own or admin"
  on public.referrals for select to authenticated
  using (referrer_id = auth.uid() or referee_id = auth.uid() or public.is_admin());

create or replace function public.claim_referral_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := upper(trim(coalesce(p_code, '')));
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
  select id into v_referrer from public.profiles where referral_code = v_clean;
  if v_referrer is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  if v_referrer = v_uid then
    return jsonb_build_object('ok', false, 'error', 'self_referral');
  end if;
  -- Anti-abuse: cannot link a referral code if the referee already has paid sessions
  select count(*) into v_paid_count from public.sessions where student_id = v_uid and payment_state = 'paid';
  if v_paid_count > 0 then
    return jsonb_build_object('ok', false, 'error', 'already_paid_student');
  end if;

  update public.profiles set referred_by_id = v_referrer where id = v_uid;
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

-- Called by the backend when a session payment is verified/marked paid
create or replace function public.award_referral_credit(p_referee uuid, p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ref public.referrals;
  v_phone text;
  v_referrer_phone text;
begin
  select * into v_ref from public.referrals where referee_id = p_referee for update;
  if v_ref.id is null or v_ref.status <> 'signed_up' then
    return jsonb_build_object('awarded', false);
  end if;

  select nullif(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), '') into v_phone
  from public.profiles where id = p_referee;

  select nullif(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), '') into v_referrer_phone
  from public.profiles where id = v_ref.referrer_id;

  -- Anti-abuse: no self-referral by phone and at most one reward per unique phone number
  if v_phone is not null and (
    v_phone = v_referrer_phone
    or exists (select 1 from public.referrals where status = 'rewarded' and referee_phone_digits = v_phone)
  ) then
    update public.referrals set status = 'rejected', referee_phone_digits = v_phone where id = v_ref.id;
    return jsonb_build_object('awarded', false, 'reason', 'duplicate_phone');
  end if;

  update public.referrals
  set status = 'rewarded',
      referee_phone_digits = coalesce(v_phone, referee_phone_digits),
      rewarded_session_id = p_session,
      rewarded_at = now()
  where id = v_ref.id;

  update public.profiles set free_session_credits = free_session_credits + 1 where id in (v_ref.referrer_id, p_referee);

  return jsonb_build_object('awarded', true, 'referrer_id', v_ref.referrer_id, 'referee_id', p_referee);
end $$;

revoke all on function public.award_referral_credit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.award_referral_credit(uuid, uuid) to service_role;

-- ── 5. Meta Conversions API outbox/log table for Pixel 1829861184819102 (Phase 2) ──
create table if not exists public.meta_capi_events (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  pixel_id text not null default '1829861184819102',
  event_name text not null check (event_name in ('Purchase', 'Schedule', 'Lead', 'CompleteRegistration', 'SubmitAssignmentRequest')),
  action_source text not null default 'system_generated',
  student_id uuid references public.profiles(id) on delete set null,
  session_id uuid references public.sessions(id) on delete set null,
  value numeric,
  currency text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  response_code integer,
  error_message text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

alter table public.meta_capi_events enable row level security;
revoke all on public.meta_capi_events from public, anon;
grant select on public.meta_capi_events to authenticated;
grant all on public.meta_capi_events to service_role;

drop policy if exists "meta_capi_events: admin read" on public.meta_capi_events;
create policy "meta_capi_events: admin read"
  on public.meta_capi_events for select to authenticated
  using (public.is_admin());

-- ── 6. Admin Growth Intelligence RPC (Phases 4, 5, 7) ──
create or replace function public.admin_growth_intelligence()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_courses jsonb;
  v_universities jsonb;
  v_exam_weeks jsonb;
  v_students jsonb;
  v_insights jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- 1) Top course codes and subjects by student count
  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_courses
  from (
    select
      coalesce(nullif(upper(trim(s.course_code)), ''), '—') as course_code,
      initcap(trim(s.title)) as subject_title,
      coalesce(nullif(trim(s.university), ''), coalesce(nullif(trim(p.university), ''), '—')) as university,
      count(distinct s.student_id) as student_count,
      count(distinct se.id) as session_count,
      count(distinct ex.id) filter (where ex.exam_date >= current_date) as upcoming_exams
    from public.subjects s
    left join public.profiles p on p.id = s.student_id
    left join public.sessions se on se.subject_id = s.id and se.status <> 'cancelled'
    left join public.exams ex on ex.subject_id = s.id
    group by 1, 2, 3
    order by student_count desc, session_count desc
    limit 50
  ) t;

  -- 2) Demand by university and country
  select coalesce(jsonb_agg(row_to_json(u)), '[]'::jsonb) into v_universities
  from (
    select
      coalesce(nullif(trim(p.country), ''), 'Unspecified') as country,
      coalesce(nullif(trim(p.university), ''), 'Unspecified') as university,
      count(distinct p.id) as student_count,
      count(distinct se.id) filter (where se.payment_state = 'paid' or se.status = 'completed') as paid_sessions
    from public.profiles p
    left join public.sessions se on se.student_id = p.id and not coalesce(se.is_test, false)
    where p.role = 'student'
    group by 1, 2
    order by student_count desc, paid_sessions desc
    limit 40
  ) u;

  -- 3) Upcoming exam load per week (next 12 weeks)
  select coalesce(jsonb_agg(row_to_json(w)), '[]'::jsonb) into v_exam_weeks
  from (
    select
      date_trunc('week', ex.exam_date::timestamp)::date as week_start,
      count(*) as total_exams,
      count(*) filter (where ex.kind = 'midterm') as midterms,
      count(*) filter (where ex.kind = 'final') as finals,
      count(*) filter (where ex.kind = 'quiz') as quizzes,
      count(distinct ex.student_id) as students_affected
    from public.exams ex
    where ex.exam_date >= current_date
      and ex.exam_date <= current_date + interval '84 days'
    group by 1
    order by 1 asc
  ) w;

  -- 4) Student Value Tiers & Churn Signals (Phase 5)
  select coalesce(jsonb_agg(row_to_json(st)), '[]'::jsonb) into v_students
  from (
    with metrics as (
      select
        p.id,
        p.full_name,
        p.email,
        p.phone,
        p.university,
        p.country,
        p.signup_source,
        p.analytics_opt_out,
        p.free_session_credits,
        p.referral_code,
        coalesce(p.last_active_at, p.updated_at, p.created_at) as last_active_at,
        (
          select count(*) from public.sessions s
          where s.student_id = p.id and not coalesce(s.is_test, false)
            and (s.payment_state = 'paid' or exists (select 1 from public.payments py where py.session_id = s.id and py.status = 'paid'))
        ) as paid_sessions,
        coalesce((
          select sum(coalesce(s.payment_amount, 0)) from public.sessions s
          where s.student_id = p.id and not coalesce(s.is_test, false) and s.payment_state = 'paid'
        ), 0) + coalesce((
          select sum(py.amount) from public.payments py
          where py.student_id = p.id and py.status = 'paid' and py.session_id is null
        ), 0) as total_value_aed,
        (
          select min(ex.exam_date) from public.exams ex
          where ex.student_id = p.id and ex.exam_date >= current_date
        ) as next_exam_date
      from public.profiles p
      where p.role = 'student'
    )
    select
      m.*,
      case
        when m.paid_sessions >= 3 then 'loyal'
        when m.paid_sessions >= 1 then 'active'
        else 'new'
      end as value_tier,
      (
        m.last_active_at < now() - interval '14 days'
        and m.next_exam_date is not null
        and m.next_exam_date <= current_date + 14
      ) as churn_risk
    from metrics m
    order by churn_risk desc, total_value_aed desc, paid_sessions desc
    limit 250
  ) st;

  -- 5) Top 10 Weekly Content Insights for Reels (Phase 7 — aggregate only, no student PII)
  select coalesce(jsonb_agg(row_to_json(ci)), '[]'::jsonb) into v_insights
  from (
    with raw_topics as (
      select
        coalesce(nullif(upper(trim(sub.course_code)), ''), initcap(trim(sub.title))) as course_tag,
        initcap(trim(sub.title)) as topic_title,
        coalesce(nullif(trim(sub.university), ''), 'GCC Universities') as university,
        'session' as source_kind,
        se.created_at
      from public.sessions se
      join public.subjects sub on sub.id = se.subject_id
      where se.created_at >= now() - interval '30 days'
        and se.status <> 'cancelled'
      union all
      select
        coalesce(nullif(upper(trim(sub.course_code)), ''), initcap(trim(a.title))) as course_tag,
        initcap(trim( coalesce(sub.title, a.title) )) as topic_title,
        coalesce(nullif(trim(sub.university), ''), 'GCC Universities') as university,
        a.kind::text as source_kind,
        a.created_at
      from public.assignments a
      left join public.subjects sub on sub.id = a.subject_id
      where a.created_at >= now() - interval '30 days'
        and a.status <> 'cancelled'
    )
    select
      course_tag,
      topic_title,
      university,
      count(*) as request_count,
      count(*) filter (where source_kind = 'session') as sessions_count,
      count(*) filter (where source_kind <> 'session') as assignments_count
    from raw_topics
    group by 1, 2, 3
    order by request_count desc
    limit 10
  ) ci;

  return jsonb_build_object(
    'courses', v_courses,
    'universities', v_universities,
    'exam_weeks', v_exam_weeks,
    'students', v_students,
    'content_insights', v_insights
  );
end $$;

revoke all on function public.admin_growth_intelligence() from public, anon;
grant execute on function public.admin_growth_intelligence() to authenticated, service_role;
