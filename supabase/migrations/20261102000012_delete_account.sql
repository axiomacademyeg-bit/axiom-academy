-- In-app account deletion (required by Google Play and the App Store).
-- A student deletes their own login; profiles → subjects, files, sessions, payments, follow-ups cascade.
-- Stored files are removed by the client first (the storage API owns objects; SQL may not delete them).
-- Staff accounts are managed by an admin from Team, so they cannot self-delete here.

create function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if exists (select 1 from public.profiles where id = me and role <> 'student') then
    raise exception 'staff_cannot_self_delete' using errcode = '42501';
  end if;
  delete from auth.users where id = me;
end $$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
