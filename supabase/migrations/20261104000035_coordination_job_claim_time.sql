alter table public.session_coordination_jobs add column claimed_at timestamptz;
create index session_coordination_pending on public.session_coordination_jobs(status,created_at);
