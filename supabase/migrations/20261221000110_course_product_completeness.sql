begin;

-- 1. Course reviews & ratings (server-written; rating_avg & rating_count maintained by trigger)
create table public.course_reviews (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  student_first_name text not null default '',
  rating smallint not null check (rating between 1 and 5),
  comment text,
  hidden boolean not null default false,
  reported boolean not null default false,
  report_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (course_id, student_id)
);
create index course_reviews_course_idx on public.course_reviews (course_id, hidden, created_at desc);

alter table public.course_reviews enable row level security;
revoke all on public.course_reviews from anon, authenticated;
grant select (id, course_id, student_id, student_first_name, rating, comment, hidden, reported, report_reason, created_at, updated_at) on public.course_reviews to authenticated;
grant select (id, course_id, student_first_name, rating, comment, created_at) on public.course_reviews to anon;

create policy course_reviews_read_anon on public.course_reviews
  for select to anon using (
    hidden = false and exists (select 1 from public.courses c where c.id = course_id and c.status = 'published')
  );
create policy course_reviews_read_auth on public.course_reviews
  for select to authenticated using (
    public.is_admin()
    or student_id = auth.uid()
    or (hidden = false and exists (select 1 from public.courses c where c.id = course_id and c.status = 'published'))
  );

create trigger course_reviews_server before insert or update or delete on public.course_reviews
  for each row execute function public.course_guard_server_writes();

create or replace function public.recalc_course_rating() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_course uuid := coalesce(new.course_id, old.course_id);
begin
  update public.courses c set
    rating_avg = coalesce((select round(avg(r.rating)::numeric, 2) from public.course_reviews r where r.course_id = v_course and r.hidden = false), 0),
    rating_count = (select count(*)::integer from public.course_reviews r where r.course_id = v_course and r.hidden = false)
  where c.id = v_course;
  return null;
end $$;

create trigger course_reviews_recalc after insert or update or delete on public.course_reviews
  for each row execute function public.recalc_course_rating();

-- 2. Completion certificates & private storage bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('course-certificates', 'course-certificates', false, 5242880, array['application/pdf'])
on conflict (id) do nothing;

create policy course_certificates_storage_admin on storage.objects
  for select to authenticated using (bucket_id = 'course-certificates' and public.is_admin());

create table public.course_certificates (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  course_id uuid not null references public.courses(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  student_name text not null,
  course_title text not null,
  pdf_path text not null,
  issued_at timestamptz not null default now(),
  unique (course_id, student_id)
);

alter table public.course_certificates enable row level security;
revoke all on public.course_certificates from anon, authenticated;
grant select on public.course_certificates to authenticated;

create policy course_certificates_read on public.course_certificates
  for select to authenticated using (student_id = auth.uid() or public.is_admin());

create trigger course_certificates_server before insert or update or delete on public.course_certificates
  for each row execute function public.course_guard_server_writes();

create or replace function public.verify_course_certificate(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_row public.course_certificates%rowtype;
begin
  if p_code is null or length(trim(p_code)) = 0 then
    return jsonb_build_object('valid', false);
  end if;
  select * into v_row from public.course_certificates where code = upper(trim(p_code)) limit 1;
  if not found then
    return jsonb_build_object('valid', false);
  end if;
  return jsonb_build_object(
    'valid', true,
    'code', v_row.code,
    'student_name', v_row.student_name,
    'course_title', v_row.course_title,
    'issued_at', v_row.issued_at
  );
end $$;
grant execute on function public.verify_course_certificate(text) to anon, authenticated;

-- 3. Per-course Q&A (enrolled students + instructor + admin only; server-filtered writes)
create table public.course_questions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  lecture_id uuid references public.lectures(id) on delete set null,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_name text not null,
  body text not null,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index course_questions_course_idx on public.course_questions (course_id, hidden, created_at desc);

create table public.course_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.course_questions(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  author_role text not null check (author_role in ('student', 'tutor', 'admin')),
  author_name text not null,
  body text not null,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index course_answers_question_idx on public.course_answers (question_id, hidden, created_at asc);

alter table public.course_questions enable row level security;
alter table public.course_answers enable row level security;
revoke all on public.course_questions, public.course_answers from anon, authenticated;
grant select on public.course_questions, public.course_answers to authenticated;

create policy course_questions_read on public.course_questions
  for select to authenticated using (
    public.is_admin()
    or (hidden = false and (public.course_is_enrolled(course_id) or public.course_is_instructor(course_id)))
  );

create policy course_answers_read on public.course_answers
  for select to authenticated using (
    public.is_admin()
    or (
      hidden = false and exists (
        select 1 from public.course_questions q
        where q.id = question_id
          and not q.hidden
          and (public.course_is_enrolled(q.course_id) or public.course_is_instructor(q.course_id))
      )
    )
  );

create trigger course_questions_server before insert or update or delete on public.course_questions
  for each row execute function public.course_guard_server_writes();
create trigger course_answers_server before insert or update or delete on public.course_answers
  for each row execute function public.course_guard_server_writes();

-- 4. Instructor earnings ledger & manual payouts
create table public.course_payouts (
  id uuid primary key default gen_random_uuid(),
  instructor_id uuid not null references public.profiles(id) on delete restrict,
  amount_egp numeric(10,2) not null check (amount_egp > 0),
  reference text,
  notes text,
  recorded_by uuid not null references public.profiles(id) on delete restrict,
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.course_earnings (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.course_orders(id) on delete restrict,
  course_id uuid not null references public.courses(id) on delete restrict,
  instructor_id uuid not null references public.profiles(id) on delete restrict,
  gross_egp numeric(10,2) not null check (gross_egp >= 0),
  share_percent numeric(5,2) not null check (share_percent between 0 and 100),
  net_egp numeric(10,2) not null check (net_egp >= 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'reversed')),
  payout_id uuid references public.course_payouts(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index course_earnings_instructor_idx on public.course_earnings (instructor_id, status);

alter table public.course_payouts enable row level security;
alter table public.course_earnings enable row level security;
revoke all on public.course_payouts, public.course_earnings from anon, authenticated;
grant select on public.course_payouts, public.course_earnings to authenticated;

create policy course_payouts_read on public.course_payouts
  for select to authenticated using (instructor_id = auth.uid() or public.is_admin());
create policy course_earnings_read on public.course_earnings
  for select to authenticated using (instructor_id = auth.uid() or public.is_admin());

create trigger course_payouts_server before insert or update or delete on public.course_payouts
  for each row execute function public.course_guard_server_writes();
create trigger course_earnings_server before insert or update or delete on public.course_earnings
  for each row execute function public.course_guard_server_writes();

-- Preserve migration 103 payment/enrollment checks, plus write/reverse course_earnings
create or replace function public.course_order_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_instructor uuid;
  v_share numeric(5,2);
  v_net numeric(10,2);
begin
  if new.status = 'paid' and old.status is distinct from 'paid' then
    if new.paid_at is null or (new.amount_egp > 0 and (new.reviewed_by is null or new.receipt_path is null)) then
      raise exception 'payment_review_required' using errcode = '42501';
    end if;
    insert into enrollments(student_id, course_id, source, order_id)
    values (
      new.student_id,
      new.course_id,
      case when new.amount_egp = 0 and new.coupon_id is not null then 'coupon' when new.amount_egp = 0 then 'free' else 'purchase' end,
      new.id
    )
    on conflict (student_id, course_id) do nothing;
    if new.amount_egp > 0 then
      insert into payments(student_id, package, amount, currency, status, paid_at)
      select new.student_id, 'COURSE-' || new.id::text, new.amount_egp, 'EGP', 'paid', new.paid_at
      where not exists (select 1 from payments where student_id = new.student_id and package = 'COURSE-' || new.id::text);

      select c.instructor_id, coalesce(c.instructor_share_percent, 0)
        into v_instructor, v_share
      from public.courses c
      where c.id = new.course_id;
      if v_instructor is not null then
        v_net := round((new.amount_egp * v_share / 100.0)::numeric, 2);
        insert into public.course_earnings (order_id, course_id, instructor_id, gross_egp, share_percent, net_egp, status)
        values (new.id, new.course_id, v_instructor, new.amount_egp, v_share, v_net, 'pending')
        on conflict (order_id) do nothing;
      end if;
    end if;
    update courses set students_count = (select count(*) from enrollments where course_id = new.course_id) where id = new.course_id;
  elsif new.status = 'refunded' and old.status is distinct from 'refunded' then
    update public.course_earnings set status = 'reversed', updated_at = now()
    where order_id = new.id and status <> 'reversed';
  end if;
  return new;
end $$;

-- 5. Editable refund policy stored in assistant_state + public RPC
insert into public.assistant_state (key, value, updated_at)
values (
  'course_refund_policy',
  '{"en":"Refund requests are reviewed manually by our team. You can request a refund within 7 days of purchase if you have completed less than 20% of the course.","ar":"طلبات الاسترداد تتم مراجعتها يدويًا من فريقنا. يمكنك طلب استرداد خلال 7 أيام من الشراء طالما لم تتجاوز نسبة إتمام الكورس 20%."}',
  now()
)
on conflict (key) do nothing;

create or replace function public.public_course_refund_policy() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_raw text;
begin
  select value into v_raw from public.assistant_state where key = 'course_refund_policy' limit 1;
  if v_raw is null or length(trim(v_raw)) = 0 then
    return jsonb_build_object('en', '', 'ar', '');
  end if;
  return v_raw::jsonb;
exception when others then
  return jsonb_build_object('en', '', 'ar', '');
end $$;
grant execute on function public.public_course_refund_policy() to anon, authenticated;

commit;
