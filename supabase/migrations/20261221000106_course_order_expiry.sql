begin;
alter table public.course_orders drop constraint course_orders_status_check;
alter table public.course_orders add constraint course_orders_status_check check(status in ('pending','awaiting_receipt','paid','rejected','refunded','cancelled'));

create or replace function public.course_coupon_release() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if old.coupon_id is not null and (
  old.status in ('pending','awaiting_receipt') and new.status in ('rejected','cancelled')
  or old.status='paid' and new.status='refunded'
 ) then
  update coupons set uses=greatest(0,uses-1) where id=old.coupon_id;
 end if;
 return new;
end $$;

create function public.expire_course_orders() returns integer language plpgsql security definer set search_path=public as $$
declare changed integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'server_only' using errcode='42501'; end if;
 update course_orders set status='rejected',admin_note='Expired after 48 hours without a receipt'
 where status='pending' and created_at < now()-interval '48 hours';
 get diagnostics changed=row_count;
 return changed;
end $$;
revoke all on function public.expire_course_orders() from public,anon,authenticated;
grant execute on function public.expire_course_orders() to service_role;

create function public.cancel_course_order(p_student uuid,p_order uuid) returns boolean language plpgsql security definer set search_path=public as $$
declare changed integer;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'server_only' using errcode='42501'; end if;
 update course_orders set status='cancelled' where id=p_order and student_id=p_student and status in ('pending','awaiting_receipt');
 get diagnostics changed=row_count;
 return changed=1;
end $$;
revoke all on function public.cancel_course_order(uuid,uuid) from public,anon,authenticated;
grant execute on function public.cancel_course_order(uuid,uuid) to service_role;
commit;
