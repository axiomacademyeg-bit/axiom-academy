-- Fixes after migration 73:
-- 1. The financial ledger is immutable again (73 let a parent delete cascade-wipe it).
-- 2. Referral free-session credits can now be spent: one credit makes one session free.

create or replace function public.prevent_immutable_ledger_mutation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  raise exception 'immutable_ledger_cannot_be_modified' using errcode = '42501';
end $$;
revoke all on function public.prevent_immutable_ledger_mutation() from public, anon, authenticated;

-- Atomically spends one credit. Returns false when the student has none left.
create or replace function public.consume_free_session_credit(p_student uuid, p_session uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_left integer;
begin
  update public.profiles set free_session_credits = free_session_credits - 1
   where id = p_student and free_session_credits > 0
   returning free_session_credits into v_left;
  return v_left is not null;
end $$;
revoke all on function public.consume_free_session_credit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.consume_free_session_credit(uuid, uuid) to service_role;
