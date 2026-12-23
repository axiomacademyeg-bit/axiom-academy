-- Migration 140: the class + tutor survey. Students write only their own answer (never the admin fields), aspects are
-- a fixed list and cannot be both good and needs-work, the login-free link works only while valid and only for a
-- finished class, only admins can mark an answer handled, and any change by the student re-opens it.
begin;
do $$
declare s uuid := gen_random_uuid(); adm uuid := gen_random_uuid(); tut uuid := gen_random_uuid();
        done uuid := gen_random_uuid(); later uuid := gen_random_uuid(); tok uuid; old_tok uuid; j json; ok boolean;
begin
 perform set_config('request.jwt.claims', '{}', true); perform set_config('request.jwt.claim.sub', '', true);
 insert into auth.users (id) values (s), (adm), (tut);
 insert into public.profiles (id, role, full_name) values (s, 'student', 'Mona Adel'), (adm, 'admin', 'Boss'), (tut, 'tutor', 'Karim Fathy')
   on conflict (id) do update set role = excluded.role, full_name = excluded.full_name;
 set local session_replication_role = replica;
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status) values
   (done,s,tut,now()-interval '1 day',60,'completed'), (later,s,tut,now()+interval '1 day',60,'scheduled');
 set local session_replication_role = origin;
 insert into session_feedback_links(session_id, student_id) values (done, s) returning token into tok;
 insert into session_feedback_links(session_id, student_id, expires_at) values (later, s, now() - interval '1 minute') returning token into old_tok;

 -- Portal path (RLS): the full survey saves; bad aspects and admin fields are refused.
 perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
 perform set_config('request.jwt.claim.sub', s::text, true);
 set local role authenticated;
 insert into session_ratings(session_id,student_id,stars,tutor_stars,good,improve,again,tutor_comment)
   values (done,s,4,5,'{explain,interact}','{pace}','yes','Great with examples');
 begin update session_ratings set good = '{magic}' where session_id = done; ok := false; exception when others then ok := true; end;
 if not ok then raise exception 'unknown aspect accepted'; end if;
 begin update session_ratings set good = '{pace}', improve = '{pace}' where session_id = done; ok := false; exception when others then ok := true; end;
 if not ok then raise exception 'aspect both good and needs work'; end if;
 begin update session_ratings set admin_note = 'self-handled' where session_id = done; ok := false; exception when others then ok := true; end;
 if not ok then raise exception 'student wrote the admin note'; end if;
 begin perform feedback_review(done, s, 'x', true); ok := false; exception when others then ok := true; end;
 if not ok then raise exception 'student marked feedback handled'; end if;
 reset role;

 -- Admin marks it handled; a later change by the student re-opens it and the alert.
 perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
 perform set_config('request.jwt.claim.sub', adm::text, true);
 set local role authenticated;
 perform feedback_review(done, s, 'Called the student', true);
 reset role;
 if (select reviewed_by from session_ratings where session_id = done) is distinct from adm then raise exception 'review not saved'; end if;
 update session_ratings set alerted_at = now() where session_id = done;
 update session_ratings set admin_note = 'edited note' where session_id = done;
 if (select reviewed_at from session_ratings where session_id = done) is null then raise exception 'an admin note edit re-opened the answer'; end if;

 -- Link path (anon): reads the class and the saved answer, saves a change, refuses expired links.
 perform set_config('request.jwt.claims', '{}', true); perform set_config('request.jwt.claim.sub', '', true);
 set local role anon;
 j := feedback_form(tok);
 if j is null or j->>'tutor' <> 'Karim' or (j->'rating'->>'tutor_stars')::int <> 5 then raise exception 'form payload wrong: %', j; end if;
 if not feedback_submit(tok, 2, 1, '{}', '{punctual,tech}', 'no', 'Started late', 'Came 15 minutes late') then raise exception 'link submit failed'; end if;
 if feedback_form(old_tok) is not null then raise exception 'expired link opened'; end if;
 if feedback_submit(old_tok, 5, 5, '{}', '{}', 'yes', null, null) then raise exception 'expired link saved'; end if;
 if feedback_form(gen_random_uuid()) is not null then raise exception 'unknown token opened'; end if;
 begin perform feedback_submit(tok, 9, 1, '{}', '{}', null, null, null); ok := false; exception when others then ok := true; end;
 if not ok then raise exception '9 stars accepted'; end if;
 reset role;
 if (select row(stars, tutor_stars, again, source, reviewed_at is null, alerted_at is null) from session_ratings where session_id = done)
    is distinct from row(2::smallint, 1::smallint, 'no'::text, 'link'::text, true, true) then
   raise exception 'link answer not saved or not re-opened: %', (select row_to_json(r) from session_ratings r where session_id = done);
 end if;
 if (select opened_at from session_feedback_links where token = tok) is null then raise exception 'opened_at not stamped'; end if;
end $$;
rollback;
