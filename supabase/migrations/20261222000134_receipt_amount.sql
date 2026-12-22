-- Scenario 16: the amount read from the student's receipt(s), in EGP. A short receipt keeps the class waiting for
-- the rest (the student is told the exact difference) and a follow-up receipt for the difference adds to it.
-- Null when no receipt was read with confidence.
alter table public.sessions add column if not exists payment_received_amount numeric(10, 2);
