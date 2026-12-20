-- SQL verification for 2-Checkpoint State Machine, SLA Expiry, Urgent Race Mode, and Emergency Reassignment (migration 57)
begin;

do $$
declare
  v_student uuid := gen_random_uuid();
  v_tutor1  uuid := gen_random_uuid();
  v_tutor2  uuid := gen_random_uuid();
  v_admin   uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_res     jsonb;
  v_tutor3  uuid := gen_random_uuid();
  v_s2      uuid := gen_random_uuid();
  v_s3      uuid := gen_random_uuid();
  v_s4      uuid := gen_random_uuid();
  v_s5      uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (v_student), (v_tutor1), (v_tutor2), (v_tutor3), (v_admin);
  insert into public.profiles (id, role, full_name, phone) values
    (v_student, 'student', 'Sara Student', '+97455550001'),
    (v_tutor1,  'tutor',   'Tutor One',    '+201000000011'),
    (v_tutor2,  'tutor',   'Tutor Two',    '+201000000012'),
    (v_tutor3,  'tutor',   'Tutor Three',  '+201000000013'),
    (v_admin,   'admin',   'Ahmed Admin',  '+201999999999')
    on conflict (id) do update set role = excluded.role, full_name = excluded.full_name, phone = excluded.phone;

  insert into public.sessions (id, student_id, tutor_id, starts_at, duration, status, schedule_state, lifecycle_state, candidate_tutor_ids, offer_expires_at, offer_sla_label)
  values (v_session, v_student, v_tutor1, now() + interval '3 hours', 60, 'requested', 'awaiting_tutor', 'TUTOR_OFFERED', array[v_tutor1, v_tutor2], now() + interval '15 minutes', '15m');

  insert into public.session_coordination (session_id, student_id, tutor_id, expected_party, proposed_at, revision, state)
  values (v_session, v_student, v_tutor1, 'tutor', now() + interval '3 hours', 1, 'open');

  -- 1) Urgent Race Mode: Tutor 2 accepts first and claims the slot atomically
  v_res := public.coordinate_session(v_session, v_tutor2, 1, 'accept', null);
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    raise exception 'Expected Tutor 2 race claim to succeed, got %', v_res;
  end if;

  if (select tutor_id from public.sessions where id = v_session) <> v_tutor2 then
    raise exception 'Expected sessions.tutor_id to be updated to Tutor 2';
  end if;

  if (select lifecycle_state from public.sessions where id = v_session) <> 'PENDING_ADMIN_APPROVAL' then
    raise exception 'Expected lifecycle_state = PENDING_ADMIN_APPROVAL after tutor accept';
  end if;

  -- 2) Tutor 1 tries to accept after Tutor 2 already claimed it -> rejected
  v_res := public.coordinate_session(v_session, v_tutor1, 1, 'accept', null);
  if coalesce((v_res->>'ok')::boolean, false) is not false then
    raise exception 'Expected Tutor 1 late accept to be rejected, got %', v_res;
  end if;

  -- 3) Checkpoint 2: Admin approves
  update sessions set payment_state='free', free_reason='Approval test fixture' where id=v_session;
  v_res := public.coordinate_session(v_session, v_admin, 1, 'resolve', (select starts_at from public.sessions where id = v_session));
  if coalesce((v_res->>'ok')::boolean, false) is not true then
    raise exception 'Expected Admin resolve to succeed, got %', v_res;
  end if;

  -- 4) Emergency tutor reassignment increments revision and clears old tutor link
  v_res := public.emergency_reassign_tutor(v_session, v_tutor1, v_admin);
  if coalesce((v_res->>'ok')::boolean, false) is not true or (v_res->>'revision')::integer <> 2 then
    raise exception 'Expected emergency_reassign_tutor to increment revision to 2, got %', v_res;
  end if;

  -- Regression tests from the 2026-11-05 review.
  -- A) Only the service role may call the reassignment RPC.
  if has_function_privilege('authenticated', 'public.emergency_reassign_tutor(uuid,uuid,uuid,text,text)', 'execute') then
    raise exception 'authenticated users must not be able to call emergency_reassign_tutor';
  end if;

  -- B) A real meeting cannot be reassigned without a link; the link and registrant are saved with the tutor change.
  update public.sessions set zoom_meeting_id = '555', zoom_link = 'https://zoom.us/w/555?tk=student', tutor_zoom_link = 'https://zoom.us/w/555?tk=old' where id = v_session;
  insert into public.session_meetings(meeting_id, session_id, part, join_url, tutor_join_url, tutor_registrant_id)
    values ('555', v_session, 1, 'https://zoom.us/j/555', 'https://zoom.us/w/555?tk=old', 'reg_old');
  v_res := public.emergency_reassign_tutor(v_session, v_tutor2, v_admin);
  if v_res->>'error' is distinct from 'tutor_link_required' then raise exception 'Expected tutor_link_required, got %', v_res; end if;
  v_res := public.emergency_reassign_tutor(v_session, v_tutor2, v_admin, 'https://zoom.us/w/555?tk=new', 'reg_new');
  if coalesce((v_res->>'ok')::boolean, false) is not true then raise exception 'Expected reassign with link to succeed, got %', v_res; end if;
  if (select (tutor_id, tutor_join_url, tutor_zoom_link, zoom_link) from public.sessions where id = v_session)
     is distinct from (v_tutor2, 'https://zoom.us/w/555?tk=new'::text, 'https://zoom.us/w/555?tk=new'::text, 'https://zoom.us/w/555?tk=student'::text) then
    raise exception 'New tutor link not saved, or student link changed';
  end if;
  if (select tutor_registrant_id from public.session_meetings where meeting_id = '555') is distinct from 'reg_new' then
    raise exception 'New registrant not saved, so the tutor would not be recognised when joining';
  end if;

  -- C) A session that was never confirmed cannot be approved through reassignment.
  insert into public.sessions (id, student_id, tutor_id, starts_at, duration, status) values (v_s2, v_student, v_tutor1, now() + interval '5 hours', 60, 'requested');
  v_res := public.emergency_reassign_tutor(v_s2, v_tutor2, v_admin);
  if v_res->>'error' is distinct from 'not_confirmed' then raise exception 'Expected not_confirmed, got %', v_res; end if;

  -- D) Any path that clears a meeting queues the Zoom delete, including a plain status update like the student portal's.
  update public.sessions set status = 'cancelled' where id = v_session;
  if (select zoom_meeting_id from public.sessions where id = v_session) is not null then raise exception 'Cancel should clear the meeting id'; end if;
  if not exists (select 1 from public.zoom_revocations where meeting_id = '555' and status = 'pending' and session_id = v_session) then
    raise exception 'Cancelled meeting was not queued for deletion in Zoom';
  end if;
  if exists (select 1 from public.session_audit_logs where session_id = v_session and zoom_status = 'REVOKED') then
    raise exception 'REVOKED must not be logged before Zoom confirms the delete';
  end if;

  -- E) Race Mode: declining never claims. The decliner leaves and the others can still accept.
  insert into public.sessions (id, student_id, tutor_id, starts_at, duration, status, schedule_state, lifecycle_state, candidate_tutor_ids, offer_expires_at)
    values (v_s3, v_student, v_tutor1, now() + interval '3 hours', 60, 'requested', 'awaiting_tutor', 'TUTOR_OFFERED', array[v_tutor1, v_tutor2, v_tutor3], now() + interval '15 minutes');
  insert into public.session_coordination (session_id, student_id, tutor_id, expected_party, proposed_at, revision, state, student_consented)
    values (v_s3, v_student, v_tutor1, 'tutor', now() + interval '3 hours', 1, 'open', true);
  v_res := public.coordinate_session(v_s3, v_tutor2, 1, 'reject', null);
  if v_res->>'action' is distinct from 'race_declined' then raise exception 'Expected race_declined, got %', v_res; end if;
  if (select tutor_id from public.sessions where id = v_s3) is distinct from v_tutor1 then raise exception 'A decline must not claim the session'; end if;
  if (select v_tutor2 = any(candidate_tutor_ids) from public.sessions where id = v_s3) then raise exception 'Decliner should leave the race'; end if;
  -- The primary tutor declining hands the thread to a remaining tutor.
  v_res := public.coordinate_session(v_s3, v_tutor1, 1, 'reject', null);
  if (select tutor_id from public.sessions where id = v_s3) is distinct from v_tutor3 then raise exception 'Offer should pass to the remaining tutor, got %', v_res; end if;
  -- A proposal from someone who is no longer a candidate does not claim either.
  v_res := public.coordinate_session(v_s3, v_tutor1, 1, 'propose', now() + interval '4 hours');
  if (select tutor_id from public.sessions where id = v_s3) is distinct from v_tutor3 then raise exception 'A proposal must not claim the session'; end if;
  v_res := public.coordinate_session(v_s3, v_tutor3, 1, 'accept', null);
  if v_res->>'action' is distinct from 'agreed' then raise exception 'Expected remaining tutor to win, got %', v_res; end if;

  -- F) Winning before the student agrees still ends the race and reports who lost.
  insert into public.sessions (id, student_id, tutor_id, starts_at, duration, status, schedule_state, lifecycle_state, candidate_tutor_ids, offer_expires_at)
    values (v_s4, v_student, v_tutor1, now() + interval '30 hours', 60, 'requested', 'awaiting_tutor', 'TUTOR_OFFERED', array[v_tutor1, v_tutor2], now() + interval '15 minutes');
  insert into public.session_coordination (session_id, student_id, tutor_id, expected_party, proposed_at, revision, state, student_consented)
    values (v_s4, v_student, v_tutor1, 'tutor', now() + interval '30 hours', 1, 'open', false);
  v_res := public.coordinate_session(v_s4, v_tutor2, 1, 'accept', null);
  if v_res->'other_tutors' is distinct from to_jsonb(array[v_tutor1]) then raise exception 'Losing tutor not reported, got %', v_res; end if;
  if (select candidate_tutor_ids from public.sessions where id = v_s4) is distinct from array[v_tutor2] then raise exception 'Race should be over'; end if;

  -- G) Proposing another time (not accepting) from any candidate also wins the race and closes it for the others.
  insert into public.sessions (id, student_id, tutor_id, starts_at, duration, status, schedule_state, lifecycle_state, candidate_tutor_ids, offer_expires_at)
    values (v_s5, v_student, v_tutor1, now() + interval '30 hours', 60, 'requested', 'awaiting_tutor', 'TUTOR_OFFERED', array[v_tutor1, v_tutor2, v_tutor3], now() + interval '15 minutes');
  insert into public.session_coordination (session_id, student_id, tutor_id, expected_party, proposed_at, revision, state, student_consented)
    values (v_s5, v_student, v_tutor1, 'tutor', now() + interval '30 hours', 1, 'open', false);
  v_res := public.coordinate_session(v_s5, v_tutor2, 1, 'propose', now() + interval '31 hours');
  if v_res->>'ok' is distinct from 'true' then raise exception 'Candidate proposal should succeed, got %', v_res; end if;
  if (select array_agg(x order by x) from jsonb_array_elements_text(v_res->'other_tutors') x) is distinct from (select array_agg(x::text order by x::text) from unnest(array[v_tutor1, v_tutor3]) x) then raise exception 'Both losers must be reported, got %', v_res; end if;
  if (select candidate_tutor_ids from public.sessions where id = v_s5) is distinct from array[v_tutor2] then raise exception 'Proposal should end the race'; end if;
  if (select tutor_id from public.session_coordination where session_id = v_s5) is distinct from v_tutor2 then raise exception 'Proposer should own the thread'; end if;
  if (select expected_party from public.session_coordination where session_id = v_s5) is distinct from 'student' then raise exception 'Student should be next'; end if;
  -- A losing tutor can no longer answer.
  v_res := public.coordinate_session(v_s5, v_tutor3, 2, 'propose', now() + interval '32 hours');
  if v_res->>'ok' = 'true' then raise exception 'Loser must not be able to propose, got %', v_res; end if;
end $$;

rollback;

