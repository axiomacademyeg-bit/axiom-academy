-- Supabase's default privileges gave anon access to staff_invites when 0004 created it.
-- RLS already returned zero rows, but staff invites are internal: remove the grant entirely.
revoke all on table public.staff_invites from anon;
revoke all on table public.staff_invites from authenticated;
grant select, insert, update, delete on table public.staff_invites to authenticated;
