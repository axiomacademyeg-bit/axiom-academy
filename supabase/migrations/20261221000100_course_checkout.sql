begin;

-- One transaction calculates the amount, reserves a coupon, and opens the order.
-- Edge functions call this as service_role after authenticating the student.
create function public.create_course_order(p_student uuid, p_course uuid, p_code text default null)
returns table(order_id uuid, amount_egp numeric, order_status text)
language plpgsql security definer set search_path=public as $$
declare c public.courses%rowtype; cp public.coupons%rowtype; existing public.course_orders%rowtype; total numeric; oid uuid;
begin
 if auth.role() is distinct from 'service_role' then
  raise exception 'server_only' using errcode='42501';
 end if;
 select * into c from courses where id=p_course and status='published';
 if not found then raise exception 'course_unavailable'; end if;
 if exists(select 1 from enrollments where student_id=p_student and course_id=p_course) then
  raise exception 'already_enrolled';
 end if;
 select * into existing from course_orders where student_id=p_student and course_id=p_course and status in ('pending','awaiting_receipt') order by created_at desc limit 1;
 if found then
  return query select existing.id,existing.amount_egp,existing.status;
  return;
 end if;
 total:=c.price_egp;
 if nullif(trim(p_code),'') is not null then
  select * into cp from coupons where code=upper(trim(p_code)) for update;
  if not found or not cp.active or cp.expires_at <= now() or (cp.course_id is not null and cp.course_id<>p_course) or (cp.max_uses is not null and cp.uses>=cp.max_uses) then
   raise exception 'invalid_coupon';
  end if;
  total:=greatest(0,round(total - coalesce(round(total*cp.percent_off/100,2),cp.amount_off),2));
  update coupons set uses=uses+1 where id=cp.id;
 end if;
 insert into course_orders(student_id,course_id,amount_egp,coupon_id,status)
 values(p_student,p_course,total,cp.id,'pending') returning id into oid;
 if total=0 then
  update course_orders set status='paid',paid_at=now() where id=oid;
 end if;
 return query select oid,total,case when total=0 then 'paid'::text else 'pending'::text end;
end $$;
revoke all on function public.create_course_order(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.create_course_order(uuid,uuid,text) to service_role;

create function public.course_coupon_release() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='rejected' and old.status in ('pending','awaiting_receipt') and old.coupon_id is not null then
  update coupons set uses=greatest(0,uses-1) where id=old.coupon_id;
 end if;
 return new;
end $$;
create trigger course_coupon_release after update of status on public.course_orders for each row execute function public.course_coupon_release();

create or replace function public.course_order_paid() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='paid' and old.status is distinct from 'paid' then
  if new.paid_at is null or (new.amount_egp > 0 and (new.reviewed_by is null or new.receipt_path is null)) then
   raise exception 'payment_review_required' using errcode='42501';
  end if;
  insert into enrollments(student_id,course_id,source,order_id) values(new.student_id,new.course_id,case when new.amount_egp=0 then 'coupon' else 'purchase' end,new.id)
   on conflict(student_id,course_id) do nothing;
  if new.amount_egp>0 then
   insert into payments(student_id,package,amount,currency,status,paid_at)
    select new.student_id,'COURSE-'||new.id::text,new.amount_egp,'EGP','paid',new.paid_at
    where not exists(select 1 from payments where student_id=new.student_id and package='COURSE-'||new.id::text);
  end if;
  update courses set students_count=(select count(*) from enrollments where course_id=new.course_id) where id=new.course_id;
 end if;
 return new;
end $$;

commit;
