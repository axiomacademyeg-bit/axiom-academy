-- Repairs migration 62:
--  * its guard blocked every student insert/cancel and every server-side change;
--  * transition_assignment still used the dropped tutor cost columns. Nothing calls it:
--    transitionAssignment (assignment-state.ts) is the only state machine.
create or replace function public.guard_assignment_student_writes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.payment_collection_state <> 'UNPAID' or new.tutor_payout_state <> 'NOT_ELIGIBLE'
       or new.exception_state <> 'NONE' or new.qa_status <> 'NOT_STARTED' or new.legacy_migrated
       or new.first_pass_qa_approved is not null or new.quote_version <> 1
       or new.student_price_final is not null or new.ziina_payment_url is not null then
      raise exception 'protected_assignment_fields' using errcode = '42501';
    end if;
  elsif (new.payment_collection_state, new.tutor_payout_state, new.exception_state, new.qa_status,
         new.legacy_migrated, new.first_pass_qa_approved, new.quote_version,
         new.student_price_final, new.ziina_payment_url)
        is distinct from
        (old.payment_collection_state, old.tutor_payout_state, old.exception_state, old.qa_status,
         old.legacy_migrated, old.first_pass_qa_approved, old.quote_version,
         old.student_price_final, old.ziina_payment_url) then
    raise exception 'protected_assignment_fields' using errcode = '42501';
  end if;
  return new;
end $$;

alter function public.sync_assignment_financials_student_fields() set search_path = public;

drop function if exists public.transition_assignment(uuid, integer, text, uuid, text, text, jsonb);

-- Trigger functions and role helpers are not part of the public API.
revoke all on function public.guard_assignment_student_writes() from public, anon, authenticated;
revoke all on function public.enforce_assignment_invariants() from public, anon, authenticated;
revoke all on function public.sync_assignment_financials_student_fields() from public, anon, authenticated;
revoke all on function public.prevent_immutable_ledger_mutation() from public, anon, authenticated;
revoke all on function public.current_assignment_role(uuid) from anon;
revoke all on function public.can_assignment_action(text, text) from anon;
