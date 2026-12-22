-- Scenarios 10/11: a proposed time nobody answers → the party we wait for is reminded at 1 h and 6 h (per revision).
-- Scenario 13: an agreed class waiting for admin approval → the admin is reminded at 30 min and 2 h.
begin;
alter table public.session_coordination
  add column if not exists nudged_revision integer,
  add column if not exists nudges integer not null default 0;
alter table public.sessions add column if not exists approval_nudges integer not null default 0;
commit;
