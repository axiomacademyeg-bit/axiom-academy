-- Scenario 24: Zoom failing while a class is confirmed is retried every minute (session-coordination.ts),
-- the admin hears after 15 failed tries and takes over when less than 30 minutes are left.
begin;
alter table public.session_coordination_jobs add column if not exists attempts integer not null default 0;
commit;
