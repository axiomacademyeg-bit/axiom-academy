begin;

-- Launch price, OG image variant, and server-side referral attribution on course orders.
alter table public.courses
  add column if not exists launch_price_egp numeric(10,2) check (launch_price_egp is null or launch_price_egp >= 0),
  add column if not exists launch_price_starts_at timestamptz,
  add column if not exists launch_price_ends_at timestamptz,
  add column if not exists og_cover_path text;

-- Keep launch_price_* admin-only; tutors may save og_cover_path for their own draft cover upload.
grant update (og_cover_path) on public.courses to authenticated;

alter table public.course_orders
  add column if not exists referral_tutor_id uuid references public.profiles(id) on delete set null,
  add column if not exists referral_code text;

-- Replace 3-arg create_course_order with 4-arg version (backward-compatible default p_ref = null).
drop function if exists public.create_course_order(uuid, uuid, text);
create function public.create_course_order(
  p_student uuid,
  p_course uuid,
  p_code text default null,
  p_ref text default null
)
returns table(order_id uuid, amount_egp numeric, order_status text)
language plpgsql security definer set search_path = public as $$
declare
  c public.courses%rowtype;
  cp public.coupons%rowtype;
  existing public.course_orders%rowtype;
  ref_tutor uuid := null;
  ref_code text := null;
  base_price numeric;
  total numeric;
  oid uuid;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'server_only' using errcode = '42501';
  end if;
  select * into c from courses where id = p_course and status = 'published';
  if not found then raise exception 'course_unavailable'; end if;
  if exists(select 1 from enrollments where student_id = p_student and course_id = p_course) then
    raise exception 'already_enrolled';
  end if;
  select * into existing from course_orders
    where student_id = p_student and course_id = p_course and status in ('pending', 'awaiting_receipt')
    order by created_at desc limit 1;
  if found then
    return query select existing.id, existing.amount_egp, existing.status;
    return;
  end if;

  -- Validate optional tutor referral code server-side; ignore unknown or non-tutor codes.
  if nullif(trim(p_ref), '') is not null then
    select p.id, p.referral_code into ref_tutor, ref_code
    from profiles p
    where p.role = 'tutor' and upper(p.referral_code) = upper(trim(p_ref))
    limit 1;
  end if;

  -- Enforce active launch price server-side.
  base_price := c.price_egp;
  if c.launch_price_egp is not null
     and c.launch_price_egp < c.price_egp
     and (c.launch_price_starts_at is null or now() >= c.launch_price_starts_at)
     and (c.launch_price_ends_at is null or now() <= c.launch_price_ends_at) then
    base_price := c.launch_price_egp;
  end if;

  total := base_price;
  if nullif(trim(p_code), '') is not null then
    select * into cp from coupons where code = upper(trim(p_code)) for update;
    if not found or not cp.active or cp.expires_at <= now()
       or (cp.course_id is not null and cp.course_id <> p_course)
       or (cp.max_uses is not null and cp.uses >= cp.max_uses) then
      raise exception 'invalid_coupon';
    end if;
    total := greatest(0, round(total - coalesce(round(total * cp.percent_off / 100, 2), cp.amount_off), 2));
    update coupons set uses = uses + 1 where id = cp.id;
  end if;

  insert into course_orders (student_id, course_id, amount_egp, coupon_id, status, referral_tutor_id, referral_code)
  values (p_student, p_course, total, cp.id, 'pending', ref_tutor, ref_code)
  returning id into oid;

  if total = 0 then
    update course_orders set status = 'paid', paid_at = now() where id = oid;
  end if;
  return query select oid, total, case when total = 0 then 'paid'::text else 'pending'::text end;
end $$;

revoke all on function public.create_course_order(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_course_order(uuid, uuid, text, text) to service_role;

-- First-party funnel analytics (admin read-only, server-written).
create table if not exists public.course_events (
  id bigserial primary key,
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  session_key text,
  event_name text not null check (event_name in ('course_view', 'preview_play', 'checkout_start', 'receipt_uploaded', 'purchase_paid')),
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists idx_course_events_course_event on public.course_events (course_id, event_name, created_at desc);

alter table public.course_events enable row level security;
revoke all on public.course_events from public, anon, authenticated;
grant select on public.course_events to authenticated;
grant all on public.course_events to service_role;
grant usage, select on sequence public.course_events_id_seq to service_role;

drop policy if exists course_events_admin_read on public.course_events;
create policy course_events_admin_read on public.course_events
  for select to authenticated using (public.is_admin());

-- Global rate limit table for anonymous free-preview video tokens (keyed by SHA-256 hash of client IP).
create table if not exists public.course_preview_token_limits (
  ip_hash text not null,
  lecture_id uuid not null references public.lectures(id) on delete cascade,
  minute_at timestamptz not null,
  count integer not null check (count between 1 and 30),
  primary key (ip_hash, lecture_id, minute_at)
);
alter table public.course_preview_token_limits enable row level security;
revoke all on public.course_preview_token_limits from public, anon, authenticated;
grant all on public.course_preview_token_limits to service_role;

create or replace function public.claim_course_preview_token(p_key text, p_lecture uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  claimed integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'server_only' using errcode = '42501';
  end if;
  if nullif(trim(p_key), '') is null or length(p_key) > 128 then
    return false;
  end if;
  insert into course_preview_token_limits (ip_hash, lecture_id, minute_at, count)
  values (p_key, p_lecture, date_trunc('minute', now()), 1)
  on conflict (ip_hash, lecture_id, minute_at)
    do update set count = course_preview_token_limits.count + 1
    where course_preview_token_limits.count < 30
  returning count into claimed;
  return claimed is not null;
end $$;
revoke all on function public.claim_course_preview_token(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_course_preview_token(text, uuid) to service_role;

create or replace function public.prune_course_token_limits()
returns integer language plpgsql security definer set search_path = public as $$
declare
  c1 integer := 0;
  c2 integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'server_only' using errcode = '42501';
  end if;
  delete from course_token_limits where minute_at < now() - interval '1 day';
  get diagnostics c1 = row_count;
  delete from course_preview_token_limits where minute_at < now() - interval '1 day';
  get diagnostics c2 = row_count;
  return c1 + c2;
end $$;
revoke all on function public.prune_course_token_limits() from public, anon, authenticated;
grant execute on function public.prune_course_token_limits() to service_role;

-- Admin-configurable site banner and post-session recap course link (OFF by default).
insert into public.assistant_state (key, value, updated_at)
values
  ('course_site_banner', '{"active":false,"text_en":"","text_ar":"","href":"/courses"}', now()),
  ('course_recap_link_enabled', 'false', now()),
  ('course_recap_url', 'https://axiomacademyeg.com/courses', now())
on conflict (key) do nothing;

-- Safe read-only RPC returning the public banner when active (never exposes other assistant_state keys).
create or replace function public.public_course_banner()
returns jsonb language sql stable security definer set search_path = public as $$
  select case
    when coalesce((v::jsonb ->> 'active')::boolean, false) then v::jsonb
    else null
  end
  from (select value as v from public.assistant_state where key = 'course_site_banner') t;
$$;
revoke all on function public.public_course_banner() from public;
grant execute on function public.public_course_banner() to anon, authenticated, service_role;

commit;
