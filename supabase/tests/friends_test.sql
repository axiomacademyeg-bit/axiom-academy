begin;
do $$
declare a uuid:='f0000000-0000-0000-0000-00000000000a'; b uuid:='f0000000-0000-0000-0000-00000000000b'; c uuid:='f0000000-0000-0000-0000-00000000000c';
        t uuid:='f0000000-0000-0000-0000-0000000000d1'; h uuid:='f0000000-0000-0000-0000-0000000000e1';
        r text; n int; req uuid;
begin
  insert into auth.users(id,aud,role,email) values
    (a,'authenticated','authenticated','fa@test.local'),(b,'authenticated','authenticated','fb@test.local'),(c,'authenticated','authenticated','fc@test.local'),
    (t,'authenticated','authenticated','ftutor@test.local'),(h,'authenticated','authenticated','fhidden@test.local');
  update profiles set role='student',full_name='Ali Alpha',phone='+201011111111',university='Cairo' where id=a;
  update profiles set role='student',full_name='Bassem Beta',phone='+20 101 222 2222',university='AUC' where id=b;
  update profiles set role='student',full_name='Carla Gamma',phone='+201033333333' where id=c;
  update profiles set role='tutor',full_name='Tarek Tutor',phone='+201044444444' where id=t;
  update profiles set role='student',full_name='Hana Hidden',phone='+201055555555' where id=h;
  update profiles set discoverable=false where id=h;

  perform set_config('request.jwt.claims',json_build_object('sub',a,'role','authenticated')::text,true);
  set local role authenticated;

  -- exact email (any case) and every phone format find B
  if (select count(*) from find_student('fb@test.local'))<>1 then raise exception 'email lookup'; end if;
  if (select count(*) from find_student(' FB@TEST.LOCAL '))<>1 then raise exception 'email case'; end if;
  if (select count(*) from find_student('01012222222'))<>1 then raise exception 'phone 010'; end if;
  if (select count(*) from find_student('+201012222222'))<>1 then raise exception 'phone +20'; end if;
  if (select count(*) from find_student('201012222222'))<>1 then raise exception 'phone 20'; end if;
  if (select count(*) from find_student('+20 101 222 2222'))<>1 then raise exception 'phone spaced'; end if;
  -- the result carries only a first name and the university
  if (select first_name from find_student('fb@test.local'))<>'Bassem' then raise exception 'first name'; end if;
  -- no partial, no name, no junk match
  if (select count(*) from find_student('Bassem'))<>0 then raise exception 'name lookup'; end if;
  if (select count(*) from find_student('fb@test'))<>0 then raise exception 'partial email'; end if;
  if (select count(*) from find_student('0101222'))<>0 then raise exception 'partial phone'; end if;
  if (select count(*) from find_student('abc'))<>0 then raise exception 'junk query'; end if;
  -- tutor, hidden profile and myself are never found
  if (select count(*) from find_student('ftutor@test.local'))<>0 then raise exception 'tutor found'; end if;
  if (select count(*) from find_student('01044444444'))<>0 then raise exception 'tutor found by phone'; end if;
  if (select count(*) from find_student('fhidden@test.local'))<>0 then raise exception 'hidden found'; end if;
  if (select count(*) from find_student('fa@test.local'))<>0 then raise exception 'self found'; end if;

  -- requests
  if (select relation from find_student('fb@test.local'))<>'none' then raise exception 'relation none'; end if;
  r:=send_friend_request(b); if r<>'sent' then raise exception 'send %',r; end if;
  if send_friend_request(b)<>'already_pending' then raise exception 'duplicate'; end if;
  if (select relation from find_student('fb@test.local'))<>'pending_out' then raise exception 'relation out'; end if;
  begin perform send_friend_request(a); raise exception 'self allowed'; exception when others then if sqlerrm='self allowed' then raise; end if; end;
  begin perform send_friend_request(t); raise exception 'tutor allowed'; exception when others then if sqlerrm='tutor allowed' then raise; end if; end;
  begin perform send_friend_request(h); raise exception 'hidden allowed'; exception when others then if sqlerrm='hidden allowed' then raise; end if; end;
  begin insert into student_friendships(requester_id,addressee_id,status) values(a,c,'pending'); raise exception 'client insert'; exception when insufficient_privilege then null; end;
  begin update student_friendships set status='accepted'; raise exception 'client update'; exception when insufficient_privilege then null; end;

  -- B sees it; A cannot answer their own request; B accepts
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',b,'role','authenticated')::text,true); set local role authenticated;
  select request_id into req from list_friend_requests() where direction='incoming'; if req is null then raise exception 'incoming missing'; end if;
  if (select relation from find_student('fa@test.local'))<>'pending_in' then raise exception 'relation in'; end if;
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',a,'role','authenticated')::text,true); set local role authenticated;
  begin perform respond_friend_request(req,true); raise exception 'requester responded'; exception when others then if sqlerrm='requester responded' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',b,'role','authenticated')::text,true); set local role authenticated;
  perform respond_friend_request(req,true);
  if (select count(*) from list_friends())<>1 then raise exception 'friend not listed'; end if;
  if (select relation from find_student('fa@test.local'))<>'friends' then raise exception 'relation friends'; end if;
  if send_friend_request(a)<>'already_friends' then raise exception 'already friends'; end if;

  -- a request from each side at once auto-accepts
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',c,'role','authenticated')::text,true); set local role authenticated;
  perform send_friend_request(a);
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',a,'role','authenticated')::text,true); set local role authenticated;
  if send_friend_request(c)<>'accepted' then raise exception 'cross accept'; end if;
  if (select count(*) from list_friends())<>2 then raise exception 'two friends'; end if;

  perform remove_friend(c);
  if (select count(*) from list_friends())<>1 then raise exception 'remove failed'; end if;

  -- block: invisible both ways, friendship cleaned, listed under blocked, unblock restores search
  perform block_student(b);
  if (select count(*) from list_friends())<>0 then raise exception 'block kept friend'; end if;
  if (select count(*) from find_student('fb@test.local'))<>0 then raise exception 'blocked found'; end if;
  if (select count(*) from list_blocked())<>1 then raise exception 'list_blocked'; end if;
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',b,'role','authenticated')::text,true); set local role authenticated;
  if (select count(*) from find_student('fa@test.local'))<>0 then raise exception 'blocker found by blocked'; end if;
  begin perform send_friend_request(a); raise exception 'blocked sent'; exception when others then if sqlerrm='blocked sent' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',a,'role','authenticated')::text,true); set local role authenticated;
  perform unblock_student(b);
  if (select count(*) from find_student('fb@test.local'))<>1 then raise exception 'unblock'; end if;

  -- privacy toggle
  perform set_discoverable(false);
  if (select discoverable from my_friend_settings()) then raise exception 'toggle off'; end if;
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',b,'role','authenticated')::text,true); set local role authenticated;
  if (select count(*) from find_student('fa@test.local'))<>0 then raise exception 'hidden me found'; end if;
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',a,'role','authenticated')::text,true); set local role authenticated;
  perform set_discoverable(true);

  -- reports: not readable by students, 10 a day, no self or tutor targets
  perform report_student(b,'spam');
  if (select count(*) from friend_reports)<>0 then raise exception 'student read reports'; end if;
  begin perform report_student(a,'x'); raise exception 'self report'; exception when others then if sqlerrm='self report' then raise; end if; end;
  begin perform report_student(t,'x'); raise exception 'tutor report'; exception when others then if sqlerrm='tutor report' then raise; end if; end;
  for n in 2..10 loop perform report_student(b,'spam '||n); end loop;
  begin perform report_student(b,'one too many'); raise exception 'report limit'; exception when others then if sqlerrm='report limit' then raise; end if; end;

  -- rate limit: 20 lookups an hour, the 21st fails
  reset role; delete from friend_lookups; set local role authenticated;
  for n in 1..20 loop perform * from find_student('nobody@test.local'); end loop;
  begin perform * from find_student('nobody@test.local'); raise exception 'no rate limit'; exception when others then if sqlerrm<>'rate_limited' then raise; end if; end;

  -- tutors cannot search
  reset role; perform set_config('request.jwt.claims',json_build_object('sub',t,'role','authenticated')::text,true); set local role authenticated;
  begin perform * from find_student('fb@test.local'); raise exception 'tutor searched'; exception when others then if sqlerrm='tutor searched' then raise; end if; end;
  reset role;
end $$;
rollback;
