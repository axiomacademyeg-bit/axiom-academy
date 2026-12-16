-- Remove inherited Supabase default grants; only admins may read via RLS and only the service writes.
revoke all on public.session_tutor_notifications from public, anon, authenticated;
grant select on public.session_tutor_notifications to authenticated;
grant all on public.session_tutor_notifications to service_role;
