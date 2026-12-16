-- Session payment before confirmation (owner's rule, 2026-11-08):
-- agreed time → admin chooses "send payment link" or "confirm now, pay later" → receipt → admin verifies → confirmed.
alter table public.sessions
  add column if not exists payment_state text not null default 'none'
    check (payment_state in ('none', 'link_sent', 'proof_submitted', 'rejected', 'paid', 'pay_later', 'free')),
  add column if not exists payment_amount numeric,
  add column if not exists payment_currency text,
  add column if not exists payment_url text,
  add column if not exists payment_link_sent_at timestamptz,
  add column if not exists payment_proof_drive_id text,
  add column if not exists payment_proof_at timestamptz,
  add column if not exists paid_at timestamptz,
  add column if not exists payment_verified_by uuid references public.profiles(id);

-- Students and tutors may update some session fields; payment fields belong to the server and admins only.
create or replace function public.guard_session_payment() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() and (
    new.payment_state is distinct from old.payment_state or new.payment_amount is distinct from old.payment_amount
    or new.payment_currency is distinct from old.payment_currency or new.payment_url is distinct from old.payment_url
    or new.payment_link_sent_at is distinct from old.payment_link_sent_at or new.payment_proof_drive_id is distinct from old.payment_proof_drive_id
    or new.payment_proof_at is distinct from old.payment_proof_at or new.paid_at is distinct from old.paid_at
    or new.payment_verified_by is distinct from old.payment_verified_by) then
    raise exception 'session payment fields are admin-only';
  end if;
  return new;
end $$;
drop trigger if exists guard_session_payment on public.sessions;
create trigger guard_session_payment before update on public.sessions for each row execute function public.guard_session_payment();

create or replace function public.guard_session_payment_insert() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.payment_state := 'none'; new.payment_amount := null; new.payment_currency := null; new.payment_url := null;
    new.payment_link_sent_at := null; new.payment_proof_drive_id := null; new.payment_proof_at := null; new.paid_at := null; new.payment_verified_by := null;
  end if;
  return new;
end $$;
drop trigger if exists guard_session_payment_insert on public.sessions;
create trigger guard_session_payment_insert before insert on public.sessions for each row execute function public.guard_session_payment_insert();
