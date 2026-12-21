-- Group sessions: every friend pays for their own seat. The organizer's payment still lives on the session row.
begin;

alter table public.session_participants
  add column if not exists pay_state text not null default 'none',
  add column if not exists pay_amount numeric,
  add column if not exists pay_price_at timestamptz,
  add column if not exists pay_proof_path text,
  add column if not exists pay_proof_at timestamptz,
  add column if not exists pay_reject_reason text,
  add column if not exists paid_at timestamptz,
  add column if not exists pay_verified_by uuid references public.profiles(id) on delete set null;
alter table public.session_participants drop constraint if exists session_participants_pay_state_chk;
alter table public.session_participants add constraint session_participants_pay_state_chk
  check (pay_state in ('none', 'awaiting', 'proof_submitted', 'paid', 'rejected', 'waived'));
alter table public.session_participants drop constraint if exists session_participants_pay_amount_chk;
alter table public.session_participants add constraint session_participants_pay_amount_chk
  check (pay_amount is null or (pay_amount >= 0 and pay_amount <= 100000));

-- The organizer's own seat is paid through the session itself; code ignores the organizer's row here.
-- Friends can read their own row but never write it (no update policy); only the service role changes payment fields.
commit;
