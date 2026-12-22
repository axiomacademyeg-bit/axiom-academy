-- Scenario 9: nobody answered a tutor offer in time → offered automatically to the next matching tutors.
-- sessions.offered_tutor_ids: every tutor this request was ever offered to (never offered twice).
-- sessions.auto_offer_rounds: automatic re-offers done (max 2 in _shared/substitute.ts widenExpiredOffer); then the admin picks.
begin;

alter table public.sessions
  add column if not exists offered_tutor_ids uuid[] not null default '{}',
  add column if not exists auto_offer_rounds integer not null default 0;

update public.sessions set offered_tutor_ids = candidate_tutor_ids
where cardinality(offered_tutor_ids) = 0 and candidate_tutor_ids is not null and cardinality(candidate_tutor_ids) > 0;

commit;
