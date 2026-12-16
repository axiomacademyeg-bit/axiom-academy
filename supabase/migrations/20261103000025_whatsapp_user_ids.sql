-- WhatsApp usernames: people with a username reach us with an anonymous id (e.g. "EG.1026…") instead of their number.
-- They link once by sending "LINK 123456" (a code shown in the CRM); after that their id identifies them.
alter table public.profiles add column wa_user_id text unique;
alter table public.profiles add column wa_link_code text;
alter table public.profiles add column wa_link_code_at timestamptz;

-- Only the server (service role) sets the WhatsApp id; only admins create link codes.
create or replace function public.guard_wa_link() returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), '') = 'service_role' or current_user in ('postgres', 'supabase_admin') then return new; end if;
  if new.wa_user_id is distinct from old.wa_user_id and not (public.is_admin() and new.wa_user_id is null) then
    raise exception 'wa_user_id is set by the server';
  end if;
  if (new.wa_link_code is distinct from old.wa_link_code or new.wa_link_code_at is distinct from old.wa_link_code_at) and not public.is_admin() then
    raise exception 'only admins create link codes';
  end if;
  return new;
end $$;
create trigger guard_wa_link before update on public.profiles for each row execute function public.guard_wa_link();
