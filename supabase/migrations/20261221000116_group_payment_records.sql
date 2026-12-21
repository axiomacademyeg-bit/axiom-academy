-- A friend's confirmed seat payment becomes a normal row in Admin > Payments (so revenue reports and the friend's own
-- payment history include it), found by the session code in payments.package like every session payment (no session_id: the table ties that to the session's own student).
begin;

alter table public.session_participants
  add column if not exists pay_reminder_at timestamptz,
  add column if not exists pay_overdue_alerted_at timestamptz;

create or replace function public.record_group_seat_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare s record; pkg text;
begin
  if new.pay_state = 'paid' and old.pay_state is distinct from 'paid' and coalesce(new.pay_amount, 0) > 0 then
    select id, ref, is_test, student_id into s from public.sessions where id = new.session_id;
    if found and new.student_id <> s.student_id and coalesce(s.is_test, false) = false then
      pkg := 'S-' || coalesce(s.ref::text, left(s.id::text, 6));
      if not exists (select 1 from public.payments p where p.student_id = new.student_id and p.package = pkg) then
        insert into public.payments (student_id, package, amount, currency, status, paid_at)
        values (new.student_id, pkg, new.pay_amount, 'EGP', 'paid', coalesce(new.paid_at, now()));
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists session_participants_record_payment on public.session_participants;
create trigger session_participants_record_payment after update of pay_state on public.session_participants
  for each row execute function public.record_group_seat_payment();

commit;
