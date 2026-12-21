begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare st uuid:='00000000-0000-0000-0000-0000000000c1'; tut uuid:='00000000-0000-0000-0000-0000000000b1';
 cid uuid:=gen_random_uuid(); oid uuid; oid_again uuid; price numeric; state text; n integer;
begin
 insert into courses(id,slug,title,instructor_id,status,price_egp,published_at) values(cid,'checkout-test','Checkout test',tut,'published',400,now());
 insert into coupons(code,percent_off,max_uses,course_id) values('SAVE25',25,1,cid);
 select order_id,amount_egp,order_status into oid,price,state from create_course_order(st,cid,'save25');
 if price<>300 or state<>'pending' then raise exception 'wrong discount % %',price,state;end if;
 select order_id into oid_again from create_course_order(st,cid,'SAVE25');
 if oid_again<>oid then raise exception 'duplicate open order';end if;
 select uses into n from coupons where code='SAVE25';if n<>1 then raise exception 'coupon used twice';end if;
 update course_orders set status='rejected' where id=oid;
 select uses into n from coupons where code='SAVE25';if n<>0 then raise exception 'coupon not released';end if;
 select order_id,amount_egp into oid_again,price from create_course_order(st,cid,'SAVE25');
 if oid_again=oid or price<>300 then raise exception 'retry failed';end if;
 update course_orders set status='paid',paid_at=now(),reviewed_by='00000000-0000-0000-0000-0000000000a1',receipt_path='receipt/test' where id=oid_again;
 select count(*) into n from enrollments where student_id=st and course_id=cid;if n<>1 then raise exception 'not enrolled';end if;
 begin perform create_course_order(st,cid,null);raise exception 'enrolled again';exception when raise_exception then
  if sqlerrm='enrolled again' then raise;end if;
 end;
 insert into courses(slug,title,instructor_id,status,price_egp,published_at) values('free-course-test','Free',tut,'published',0,now()) returning id into cid;
 select order_id,amount_egp,order_status into oid,price,state from create_course_order(st,cid,null);
 if price<>0 or state<>'paid' then raise exception 'free checkout failed';end if;
 if (select source from enrollments where order_id=oid)<>'free' then raise exception 'free source wrong';end if;
end $$;
rollback;
