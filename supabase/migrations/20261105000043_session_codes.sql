-- Every booking gets a short code (shown as S-1001) used in all alerts, messages and assistant actions.
create sequence public.session_ref_seq start 1001;
alter table public.sessions add column ref integer not null unique default nextval('public.session_ref_seq');
alter sequence public.session_ref_seq owned by public.sessions.ref;
grant usage on sequence public.session_ref_seq to authenticated, service_role;
