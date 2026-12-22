-- Scenario 15: the same receipt image sent for two different classes is rejected automatically (session-payment.ts).
begin;
alter table public.sessions add column if not exists payment_proof_hash text;
create index if not exists sessions_payment_proof_hash on public.sessions (payment_proof_hash) where payment_proof_hash is not null;
commit;
