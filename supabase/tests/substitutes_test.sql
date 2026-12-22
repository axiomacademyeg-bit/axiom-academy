-- Courses learned from sessions, and the first-accept-wins substitute claim (migration 20261222000125).
begin;
select set_config('request.jwt.claims', '{}', true);
select set_config('academy.approving_admin', '00000000-0000-0000-0000-0000000000a1', true);
do $$
declare
  tutor uuid := '00000000-0000-0000-0000-0000000000b1';
  stu uuid := '00000000-0000-0000-0000-0000000000c1';
  subj uuid := '10000000-0000-0000-0000-000000000001';
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); s4 uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
begin
  update tutor_profile set courses = '{}' where tutor_id = tutor;
  insert into sessions (id, student_id, tutor_id, subject_id, starts_at, status, admin_approval_status, admin_approved_by, admin_approved_at, admin_approval_revision, lifecycle_state, schedule_state, payment_state, free_reason)
    values (s1, stu, tutor, subj, now() + interval '5 days', 'scheduled', 'APPROVED', '00000000-0000-0000-0000-0000000000a1', now(), 1, 'CONFIRMED', 'confirmed', 'free', 'test');
  if not exists (select 1 from tutor_profile where tutor_id = tutor and courses = array['MECH 301']) then
    raise exception 'course not learned: %', (select courses from tutor_profile where tutor_id = tutor);
  end if;
  -- the same course again is not duplicated
  insert into sessions (id, student_id, tutor_id, subject_id, starts_at, status, admin_approval_status, admin_approved_by, admin_approved_at, admin_approval_revision, lifecycle_state, schedule_state, payment_state, free_reason)
    values (s2, stu, tutor, subj, now() + interval '6 days', 'scheduled', 'APPROVED', '00000000-0000-0000-0000-0000000000a1', now(), 1, 'CONFIRMED', 'confirmed', 'free', 'test');
  if (select cardinality(courses) from tutor_profile where tutor_id = tutor) <> 1 then raise exception 'course duplicated'; end if;
  -- a requested (unconfirmed) session teaches nothing
  insert into subjects (id, student_id, title) values (other, stu, 'Statics');
  insert into sessions (id, student_id, tutor_id, subject_id, starts_at, status) values (s3, stu, tutor, other, now() + interval '7 days', 'requested');
  if (select cardinality(courses) from tutor_profile where tutor_id = tutor) <> 1 then raise exception 'learned from an unconfirmed session'; end if;
  -- a test tutor never learns (and is never matched)
  update tutor_profile set is_test = true where tutor_id = tutor;
  update sessions set status = 'completed' where id = s3;
  if (select cardinality(courses) from tutor_profile where tutor_id = tutor) <> 1 then raise exception 'test tutor learned a course'; end if;
  update tutor_profile set is_test = false where tutor_id = tutor;
  if course_key(' Mech-301. ') <> course_key('MECH 301') then raise exception 'course_key not normalised'; end if;

  -- first accept wins; a second claim and a declined tutor lose
  update sessions set sub_state = 'searching', sub_candidates = array[tutor], sub_deadline = now() + interval '30 minutes' where id = s2;
  if not claim_substitute(s2, tutor) then raise exception 'candidate could not claim'; end if;
  if claim_substitute(s2, tutor) then raise exception 'claimed twice'; end if;
  if (select sub_state from sessions where id = s2) <> 'found' then raise exception 'state not found'; end if;
  insert into sessions (id, student_id, subject_id, starts_at, status) values (s4, stu, subj, now() + interval '8 days', 'requested');
  update sessions set sub_state = 'searching', sub_candidates = array[tutor], sub_declined = array[tutor] where id = s4;
  if claim_substitute(s4, tutor) then raise exception 'declined tutor claimed'; end if;
  update sessions set sub_declined = '{}', sub_candidates = '{}' where id = s4;
  if claim_substitute(s4, tutor) then raise exception 'non-candidate claimed'; end if;
  begin
    update sessions set sub_state = 'bogus' where id = s4;
    raise exception 'bad sub_state accepted';
  exception when check_violation then null;
  end;
end $$;
rollback;
