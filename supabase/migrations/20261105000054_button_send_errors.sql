-- Keep Meta's error when a button message couldn't be sent.
alter table public.wa_questions add column send_error text;
