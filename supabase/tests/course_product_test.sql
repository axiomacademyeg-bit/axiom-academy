-- SQL tests for migration 110: reviews + rating trigger, certificates + verify RPC, Q&A RLS, earnings + payout RLS
begin;

insert into auth.users(id, email) values
  ('11111111-1111-1111-1111-111111111101', 'p5-admin@test.local'),
  ('11111111-1111-1111-1111-111111111102', 'p5-tutor1@test.local'),
  ('11111111-1111-1111-1111-111111111103', 'p5-tutor2@test.local'),
  ('11111111-1111-1111-1111-111111111104', 'p5-stud1@test.local'),
  ('11111111-1111-1111-1111-111111111105', 'p5-stud2@test.local');

insert into public.profiles(id, role, full_name, email) values
  ('11111111-1111-1111-1111-111111111101', 'admin', 'Admin One', 'p5-admin@test.local'),
  ('11111111-1111-1111-1111-111111111102', 'tutor', 'Tutor Alpha', 'p5-tutor1@test.local'),
  ('11111111-1111-1111-1111-111111111103', 'tutor', 'Tutor Beta', 'p5-tutor2@test.local'),
  ('11111111-1111-1111-1111-111111111104', 'student', 'Student One', 'p5-stud1@test.local'),
  ('11111111-1111-1111-1111-111111111105', 'student', 'Student Two', 'p5-stud2@test.local')
on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;

insert into public.courses(id, slug, title, instructor_id, price_egp, instructor_share_percent, status)
values ('22222222-2222-2222-2222-222222222201', 'p5-course', 'P5 Course', '11111111-1111-1111-1111-111111111102', 1000, 70, 'published');

-- Seed paid order via service role -> triggers enrollment + course_earnings (70% of 1000 = 700)
insert into public.course_orders(id, student_id, course_id, amount_egp, status)
values ('33333333-3333-3333-3333-333333333301', '11111111-1111-1111-1111-111111111104', '22222222-2222-2222-2222-222222222201', 1000, 'awaiting_receipt');

update public.course_orders
set status = 'paid', paid_at = now(), reviewed_by = '11111111-1111-1111-1111-111111111101', receipt_path = 'r/test.jpg'
where id = '33333333-3333-3333-3333-333333333301';

do $$
declare
  v_net numeric;
begin
  select net_egp into v_net from public.course_earnings where order_id = '33333333-3333-3333-3333-333333333301';
  if v_net is distinct from 700.00 then raise exception 'expected earning 700.00, got %', v_net; end if;
end $$;

-- Reviews trigger: rating_avg ignores hidden rows
insert into public.course_reviews(course_id, student_id, student_first_name, rating, comment, hidden) values
  ('22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111104', 'Student', 5, 'Great!', false),
  ('22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111105', 'Other', 1, 'Hidden', true);

do $$
declare
  v_avg numeric;
  v_cnt integer;
begin
  select rating_avg, rating_count into v_avg, v_cnt from public.courses where id = '22222222-2222-2222-2222-222222222201';
  if v_avg <> 5.00 or v_cnt <> 1 then raise exception 'expected avg=5 cnt=1, got avg=% cnt=%', v_avg, v_cnt; end if;
end $$;

-- Certificate + Q&A seeded by service role
insert into public.course_certificates(code, course_id, student_id, student_name, course_title, pdf_path)
values ('AX-CERT-TEST1234', '22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111104', 'Student One', 'P5 Course', 's/c/AX-CERT-TEST1234.pdf');

insert into public.course_questions(id, course_id, author_id, author_name, body)
values ('44444444-4444-4444-4444-444444444401', '22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111104', 'Student', 'How does this theorem work?');

insert into public.course_answers(question_id, author_id, author_role, author_name, body)
values ('44444444-4444-4444-4444-444444444401', '11111111-1111-1111-1111-111111111102', 'tutor', 'Tutor', 'Apply integration by parts.');

-- Check ANON access
set local role anon;
do $$
declare
  v_cnt integer;
  v_cert jsonb;
  v_pol jsonb;
begin
  select count(*) into v_cnt from public.course_reviews where course_id = '22222222-2222-2222-2222-222222222201';
  if v_cnt <> 1 then raise exception 'anon should see 1 visible review, got %', v_cnt; end if;

  select public.verify_course_certificate('ax-cert-test1234') into v_cert;
  if coalesce((v_cert->>'valid')::boolean, false) = false then raise exception 'anon verify should return valid=true'; end if;
  if v_cert ? 'student_id' or v_cert ? 'pdf_path' or v_cert ? 'email' then raise exception 'verify RPC leaked private fields: %', v_cert; end if;

  select public.public_course_refund_policy() into v_pol;
  if not (v_pol ? 'en' and v_pol ? 'ar') then raise exception 'refund policy RPC missing keys'; end if;

  begin
    perform * from public.course_earnings;
    raise exception 'anon must not read course_earnings';
  exception when insufficient_privilege then null;
  end;

  begin
    perform * from public.course_certificates;
    raise exception 'anon must not read course_certificates directly';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Check OTHER student (not enrolled)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111105","role":"authenticated"}', true);
do $$
declare
  v_cnt integer;
begin
  select count(*) into v_cnt from public.course_certificates;
  if v_cnt <> 0 then raise exception 'other student saw % certificates', v_cnt; end if;
  select count(*) into v_cnt from public.course_questions;
  if v_cnt <> 0 then raise exception 'unenrolled student saw % questions', v_cnt; end if;
  select count(*) into v_cnt from public.course_answers;
  if v_cnt <> 0 then raise exception 'unenrolled student saw % answers', v_cnt; end if;
  select count(*) into v_cnt from public.course_earnings;
  if v_cnt <> 0 then raise exception 'student saw % earnings', v_cnt; end if;

  begin
    insert into public.course_reviews(course_id, student_id, rating) values ('22222222-2222-2222-2222-222222222201', '11111111-1111-1111-1111-111111111105', 5);
    raise exception 'student must not insert review directly';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Check ENROLLED student
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111104","role":"authenticated"}', true);
do $$
declare
  v_cnt integer;
begin
  select count(*) into v_cnt from public.course_certificates;
  if v_cnt <> 1 then raise exception 'enrolled student should see own certificate, got %', v_cnt; end if;
  select count(*) into v_cnt from public.course_questions;
  if v_cnt <> 1 then raise exception 'enrolled student should see 1 question, got %', v_cnt; end if;
  select count(*) into v_cnt from public.course_answers;
  if v_cnt <> 1 then raise exception 'enrolled student should see 1 answer, got %', v_cnt; end if;
  select count(*) into v_cnt from public.course_earnings;
  if v_cnt <> 0 then raise exception 'enrolled student must see 0 earnings, got %', v_cnt; end if;
end $$;

-- Check OTHER tutor (must see 0 earnings)
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111103","role":"authenticated"}', true);
do $$
declare
  v_cnt integer;
begin
  select count(*) into v_cnt from public.course_earnings;
  if v_cnt <> 0 then raise exception 'other tutor saw % earnings', v_cnt; end if;
  select count(*) into v_cnt from public.course_questions;
  if v_cnt <> 0 then raise exception 'other tutor saw % questions', v_cnt; end if;
end $$;

-- Check OWNER tutor (sees own earning & Q&A, cannot write)
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111102","role":"authenticated"}', true);
do $$
declare
  v_cnt integer;
begin
  select count(*) into v_cnt from public.course_earnings;
  if v_cnt <> 1 then raise exception 'course tutor should see 1 earning, got %', v_cnt; end if;
  select count(*) into v_cnt from public.course_questions;
  if v_cnt <> 1 then raise exception 'course tutor should see 1 question, got %', v_cnt; end if;
end $$;

-- Refund reverses earnings
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
update public.course_orders set status = 'refunded' where id = '33333333-3333-3333-3333-333333333301';
do $$
declare
  v_status text;
  v_deleted integer;
begin
  select status into v_status from public.course_earnings where order_id = '33333333-3333-3333-3333-333333333301';
  if v_status <> 'reversed' then raise exception 'expected earning status reversed, got %', v_status; end if;

  -- Regression test (migration 112): server-side DELETE must return OLD, not silently cancel with NEW=NULL.
  delete from public.enrollments where course_id = '22222222-2222-2222-2222-222222222201' and student_id = '11111111-1111-1111-1111-111111111104';
  get diagnostics v_deleted = row_count;
  if v_deleted <> 1 then raise exception 'expected 1 enrollment deleted, got %', v_deleted; end if;
end $$;

rollback;
