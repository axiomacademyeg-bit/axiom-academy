-- Fix: "Set the time yourself" (coordinate_session set_time) lost its agreement.
-- set_time changes proposed_at and sets agreed_at = now() in one update, but session_agreement_marks saw the new
-- proposed_at and cleared agreed_at again, so the CRM showed the hand-set time as not agreed and approval reminders
-- had nothing to count from. Now an update that sets agreed_at itself keeps it; every other time or revision change
-- still clears the old agreement.
begin;

create or replace function public.session_agreement_marks() returns trigger language plpgsql set search_path = public as $$
begin
  if old.state = 'applying' and new.state = 'needs_admin' and new.proposed_at = old.proposed_at then
    new.agreed_at := old.agreed_at; new.review_reason := 'finish_failed';
  elsif (new.revision <> old.revision or new.proposed_at <> old.proposed_at)
        and new.agreed_at is not distinct from old.agreed_at then   -- an update that sets agreed_at itself (set_time) keeps it
    new.agreed_at := null; new.review_reason := null;
  end if;
  return new;
end $$;
revoke all on function public.session_agreement_marks() from public, anon, authenticated;

-- Repair rows already hit: an agreed hand-set time with no agreement mark gets the time it was recorded.
update public.session_coordination c
   set agreed_at = e.created_at
  from (select distinct on (session_id) session_id, created_at, payload
          from public.session_coordination_events where kind = 'manual_agreement' order by session_id, created_at desc) e
 where c.session_id = e.session_id and c.state = 'agreed' and c.agreed_at is null
   and (e.payload->>'proposed_at')::timestamptz = c.proposed_at;

commit;
