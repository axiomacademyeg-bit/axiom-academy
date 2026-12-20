begin;
do $$
declare st uuid; tut uuid; sid uuid:=gen_random_uuid(); n int; amt numeric; stat text;
begin
 select id into st from profiles where role='student' limit 1;
 select id into tut from profiles where role='tutor' limit 1;
 insert into sessions(id,student_id,tutor_id,starts_at,duration,status,payment_amount) values(sid,st,tut,now()+interval '120 days',60,'requested',400);
 update sessions set payment_state='awaiting_price' where id=sid;
 select count(*) into n from payments where student_id=st and package like 'S-%';
 if n<>0 then raise exception 'row created before paid'; end if;
 update sessions set payment_state='paid', paid_at=now() where id=sid;
 update sessions set payment_state='pay_later' where id=sid;
 update sessions set payment_state='paid' where id=sid;
 select count(*), max(amount), max(status::text) into n, amt, stat from payments where student_id=st and package like 'S-%';
 if n<>1 or amt<>400 or stat<>'paid' then raise exception 'expected one paid 400 row, got % % %', n, amt, stat; end if;
 -- a zero-amount session never writes a payment
 update sessions set payment_state='none', payment_amount=0 where id=sid;
 update payments set package='old' where student_id=st;
 update sessions set payment_state='paid' where id=sid;
 select count(*) into n from payments where student_id=st and package like 'S-%';
 if n<>0 then raise exception 'zero-amount session wrote a payment'; end if;
end $$;
rollback;
