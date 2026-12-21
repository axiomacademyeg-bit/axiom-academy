begin;
create or replace function public.course_order_paid() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='paid' and old.status is distinct from 'paid' then
  if new.paid_at is null or (new.amount_egp > 0 and (new.reviewed_by is null or new.receipt_path is null)) then
   raise exception 'payment_review_required' using errcode='42501';
  end if;
  insert into enrollments(student_id,course_id,source,order_id)
   values(new.student_id,new.course_id,case when new.amount_egp=0 and new.coupon_id is not null then 'coupon' when new.amount_egp=0 then 'free' else 'purchase' end,new.id)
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
