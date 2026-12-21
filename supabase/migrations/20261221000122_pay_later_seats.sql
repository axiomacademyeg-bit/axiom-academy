-- Pay later for group classes: when the admin confirms a session as "Pay later", every friend seat becomes a
-- "pay_later" debt too (amount = the group price for that size if set, else the session's amount). Friends who join later
-- get the same state. Students read what they owe through my_balance().
begin;

alter table public.session_participants drop constraint if exists session_participants_pay_state_chk;
alter table public.session_participants add constraint session_participants_pay_state_chk
  check (pay_state in ('none', 'awaiting', 'proof_submitted', 'paid', 'rejected', 'waived', 'pay_later'));

create or replace function public._seat_debt(p_session uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(regexp_replace(a.value::text, '[^0-9.]', '', 'g'), '')::numeric from public.assistant_state a
      where a.key = 'group_price_' || s.group_size::text),
    s.payment_amount, 0)
  from public.sessions s where s.id = p_session
$$;
revoke all on function public._seat_debt(uuid) from public, anon, authenticated;

create or replace function public._sessions_pay_later_seats() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_group and new.payment_state = 'pay_later' and new.payment_state is distinct from old.payment_state then
    update public.session_participants
       set pay_state = 'pay_later', pay_amount = public._seat_debt(new.id), pay_price_at = now(), pay_reject_reason = null
     where session_id = new.id and student_id <> new.student_id and pay_state in ('none', 'awaiting');
  end if;
  return new;
end $$;
drop trigger if exists sessions_pay_later_seats on public.sessions;
create trigger sessions_pay_later_seats after update of payment_state on public.sessions
  for each row execute function public._sessions_pay_later_seats();

create or replace function public._participant_pay_later() returns trigger
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select student_id, payment_state into s from public.sessions where id = new.session_id;
  if s.payment_state = 'pay_later' and new.student_id <> s.student_id and new.pay_state = 'none' then
    new.pay_state := 'pay_later'; new.pay_amount := public._seat_debt(new.session_id); new.pay_price_at := now();
  end if;
  return new;
end $$;
drop trigger if exists participant_pay_later on public.session_participants;
create trigger participant_pay_later before insert on public.session_participants
  for each row execute function public._participant_pay_later();

-- What the signed-in student owes: their own pay-later classes plus friend seats in pay_later.
create or replace function public.my_balance() returns table (session_id uuid, subject text, starts_at timestamptz, amount numeric, role text)
language sql stable security definer set search_path = public as $$
  select s.id, sub.title, s.starts_at, coalesce(s.payment_amount, 0), 'organizer'
    from public.sessions s left join public.subjects sub on sub.id = s.subject_id
   where s.student_id = auth.uid() and s.payment_state = 'pay_later' and s.status <> 'cancelled'
  union all
  select s.id, sub.title, s.starts_at, coalesce(p.pay_amount, 0), 'friend'
    from public.session_participants p join public.sessions s on s.id = p.session_id left join public.subjects sub on sub.id = s.subject_id
   where p.student_id = auth.uid() and s.student_id <> auth.uid() and p.pay_state = 'pay_later' and s.status <> 'cancelled'
  order by 3
$$;
revoke all on function public.my_balance() from public, anon;
grant execute on function public.my_balance() to authenticated;

commit;
