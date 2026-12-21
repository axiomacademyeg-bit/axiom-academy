begin;
do $$
declare
  st uuid := '00000000-0000-0000-0000-0000000000c1';
  tut uuid := '00000000-0000-0000-0000-0000000000b1';
  adm uuid := '00000000-0000-0000-0000-0000000000a1';
  cid uuid;
  lid uuid;
  oid uuid;
  price numeric;
  state text;
  tut_ref text;
  denied boolean := false;
  r_tut uuid;
  r_code text;
  ok_flag boolean;
  i integer;
  ev_cnt integer;
begin
  -- Set a known tutor referral code and check non-tutor code is ignored.
  update profiles set referral_code = 'AX-TUT999' where id = tut;
  select referral_code into tut_ref from profiles where id = tut;

  -- Tutor cannot write launch_price_egp directly.
  perform set_config('request.jwt.claims', json_build_object('sub', tut, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into courses (slug, title, instructor_id, price_egp)
    values ('mkt-denied', 'Denied', tut, 500) returning id into cid;
  begin
    update courses set launch_price_egp = 100 where id = cid;
  exception when insufficient_privilege then
    denied := true;
  end;
  if not denied then raise exception 'tutor modified launch_price_egp'; end if;
  reset role;

  -- Admin/service_role sets launch price active and tests checkout + referral attribution.
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  update courses set status = 'published', published_at = now(),
    launch_price_egp = 250, launch_price_starts_at = now() - interval '1 hour', launch_price_ends_at = now() + interval '1 day'
    where id = cid;

  select order_id, amount_egp, order_status into oid, price, state
    from create_course_order(st, cid, null, lower(tut_ref));
  if price <> 250 or state <> 'pending' then
    raise exception 'active launch price not enforced: % %', price, state;
  end if;
  select referral_tutor_id, referral_code into r_tut, r_code from course_orders where id = oid;
  if r_tut <> tut or r_code <> tut_ref then
    raise exception 'valid tutor referral not stored: % %', r_tut, r_code;
  end if;

  -- Reject order and test expired launch price falls back to regular price_egp (500), invalid ref ignored.
  update course_orders set status = 'rejected' where id = oid;
  update courses set launch_price_ends_at = now() - interval '1 minute' where id = cid;
  select order_id, amount_egp into oid, price from create_course_order(st, cid, null, 'AX-FAKE00');
  if price <> 500 then raise exception 'expired launch price still applied: %', price; end if;
  select referral_tutor_id into r_tut from course_orders where id = oid;
  if r_tut is not null then raise exception 'invalid referral stored'; end if;

  -- Anonymous preview token quota enforces 30/min per IP hash + lecture.
  insert into course_sections (course_id, title, position) values (cid, 'S1', 0) returning id into oid;
  insert into lectures (section_id, course_id, title, type, position, is_preview)
    values (oid, cid, 'Preview', 'video', 0, true) returning id into lid;
  for i in 1..30 loop
    select claim_course_preview_token('iphash-test-1', lid) into ok_flag;
    if not ok_flag then raise exception 'preview token denied at %', i; end if;
  end loop;
  select claim_course_preview_token('iphash-test-1', lid) into ok_flag;
  if ok_flag then raise exception 'preview token exceeded 30'; end if;

  -- course_events: service_role inserts, student/anon/tutor cannot read, admin can read.
  insert into course_events (course_id, user_id, event_name) values (cid, st, 'course_view');
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into ev_cnt from course_events;
  if ev_cnt <> 0 then raise exception 'student read course_events'; end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into ev_cnt from course_events where course_id = cid;
  if ev_cnt <> 1 then raise exception 'admin could not read course_events'; end if;
  reset role;

  -- public_course_banner returns null while active=false.
  if public_course_banner() is not null then raise exception 'inactive banner leaked'; end if;

  -- recap course link defaults to false.
  if (select value from assistant_state where key = 'course_recap_link_enabled') <> 'false' then
    raise exception 'recap course link should default to false';
  end if;
end $$;
rollback;
