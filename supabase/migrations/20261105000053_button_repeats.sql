-- Request buttons answer every press; this only filters near-instant repeats.
alter table public.wa_questions add column last_press_at timestamptz;
