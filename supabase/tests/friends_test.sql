begin;
do $$ declare st uuid:='00000000-0000-0000-0000-0000000000c1'; tut uuid; target uuid; r text; n integer;
begin
 select id into target from profiles where role='student' and id<>st limit 1; select id into tut from profiles where role='tutor' limit 1;
 if target is null then raise exception 'seed target missing'; end if;
 perform set_config('request.jwt.claims',json_build_object('sub',st,'role','authenticated')::text,true); set local role authenticated;
 if (select count(*) from find_student('no-such-name'))<>0 then raise exception 'name lookup'; end if;
 if tut is not null and (select count(*) from find_student((select email from profiles where id=tut)))<>0 then raise exception 'tutor found'; end if;
 r:=send_friend_request(target); if r<>'sent' then raise exception 'send %',r; end if;
 if send_friend_request(target)<>'already_pending' then raise exception 'duplicate'; end if;
 begin insert into student_friendships(requester_id,addressee_id,status) values(st,target,'pending'); raise exception 'client insert'; exception when insufficient_privilege then null; end;
 reset role;
end $$;
rollback;
