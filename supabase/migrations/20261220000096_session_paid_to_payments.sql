-- A session payment that is verified (payment_state becomes 'paid') shows up in Admin → Payments.
-- One row per session, found by its code ("S-1234") in payments.package, so repeated updates never duplicate it.
begin;

create or replace function public.record_session_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare pkg text;
begin
  if new.payment_state = 'paid' and coalesce(old.payment_state, '') <> 'paid'
     and coalesce(new.is_test, false) = false and coalesce(new.payment_amount, 0) > 0 then
    pkg := 'S-' || coalesce(new.ref::text, left(new.id::text, 6));
    if not exists (select 1 from public.payments p where p.student_id = new.student_id and p.package = pkg) then
      insert into public.payments (student_id, package, amount, currency, status, paid_at)
      values (new.student_id, pkg, new.payment_amount, 'EGP', 'paid', coalesce(new.paid_at, now()));
    end if;
  end if;
  return new;
end $$;

drop trigger if exists sessions_record_payment on public.sessions;
create trigger sessions_record_payment after update of payment_state on public.sessions
  for each row execute function public.record_session_payment();

commit;
