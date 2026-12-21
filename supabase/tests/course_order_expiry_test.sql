begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare cid uuid:=gen_random_uuid(); oid uuid; cp uuid; n integer; ok boolean;
begin
 insert into courses(id,slug,title,instructor_id,status,price_egp) values(cid,'expiry-check','Expiry','00000000-0000-0000-0000-0000000000b1','published',200);
 insert into coupons(code,percent_off,max_uses,course_id) values('EXPIRY20',20,2,cid) returning id into cp;
 select order_id into oid from create_course_order('00000000-0000-0000-0000-0000000000c1',cid,'EXPIRY20');
 update course_orders set created_at=now()-interval '49 hours' where id=oid;
 select expire_course_orders() into n;
 if n<>1 or (select status from course_orders where id=oid)<>'rejected' or (select uses from coupons where id=cp)<>0 then raise exception 'expiry did not release coupon'; end if;
 select order_id into oid from create_course_order('00000000-0000-0000-0000-0000000000c1',cid,'EXPIRY20');
 select cancel_course_order('00000000-0000-0000-0000-0000000000c1',oid) into ok;
 if not ok or (select uses from coupons where id=cp)<>0 then raise exception 'cancel did not release coupon'; end if;
 select order_id into oid from create_course_order('00000000-0000-0000-0000-0000000000c1',cid,'EXPIRY20');
 update course_orders set status='paid',paid_at=now(),reviewed_by='00000000-0000-0000-0000-0000000000a1',receipt_path='receipt/test' where id=oid;
 update course_orders set status='refunded' where id=oid;
 if (select uses from coupons where id=cp)<>0 then raise exception 'refund did not release coupon'; end if;
end $$;
rollback;
