-- Both sides agreeing is now always visible to the admin.
-- Before: a student or tutor accepting a time less than 10 minutes away was recorded only as "sent to admin", and the
-- admin's own approval hit the same rule and silently did nothing.
alter table public.session_coordination
  add column if not exists agreed_at timestamptz,      -- both sides agreed to proposed_at
  add column if not exists review_reason text;         -- why the admin must act: time_passed, clash, too_many_rounds, finish_failed

/** A new time or revision needs a new agreement. A failed Zoom step keeps it: the admin can just retry. */
create or replace function public.session_agreement_marks() returns trigger language plpgsql set search_path = public as $$
begin
  if old.state = 'applying' and new.state = 'needs_admin' and new.proposed_at = old.proposed_at then
    new.agreed_at := old.agreed_at; new.review_reason := 'finish_failed';
  elsif new.revision <> old.revision or new.proposed_at <> old.proposed_at then
    new.agreed_at := null; new.review_reason := null;
  end if;
  return new;
end $$;
drop trigger if exists session_agreement_marks on public.session_coordination;
create trigger session_agreement_marks before update on public.session_coordination for each row execute function public.session_agreement_marks();

create or replace function public.session_time_clash(p_session uuid, p_tutor uuid, p_student uuid, p_at timestamptz, p_minutes integer) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from sessions x
    where x.id <> p_session and x.status = 'scheduled' and (x.tutor_id = p_tutor or x.student_id = p_student)
      and tstzrange(x.starts_at, x.starts_at + make_interval(mins => x.duration), '[)') && tstzrange(p_at, p_at + make_interval(mins => p_minutes), '[)'))
$$;
revoke all on function public.session_time_clash(uuid, uuid, uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.session_time_clash(uuid, uuid, uuid, timestamptz, integer) to service_role;

CREATE OR REPLACE FUNCTION public.coordinate_session(p_session uuid, p_actor uuid, p_revision integer, p_action text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c session_coordination;
  s sessions;
  party text;
  newstate text;
  lock_id text;
  other_tutors uuid[];
  remaining uuid[];
  why text;
begin
  if auth.uid() is not null and p_actor is distinct from auth.uid() then
    return jsonb_build_object('ok', false, 'error', 'wrong_actor');
  end if;
  select * into s from sessions where id = p_session for update;
  if not found then raise exception 'session_not_found'; end if;
  select * into c from session_coordination where session_id = p_session for update;

  if p_action = 'start' then
    if s.tutor_id is null or s.status not in ('requested', 'scheduled') or s.starts_at <= now() then
      return jsonb_build_object('ok', false, 'error', 'invalid_session');
    end if;
    if c.session_id is not null and c.tutor_id = s.tutor_id and c.proposed_at = s.starts_at and c.state in ('open', 'agreed', 'applying', 'done') and s.lifecycle_state <> 'OFFER_EXPIRED' then
      return jsonb_build_object('ok', true);
    end if;
    insert into session_coordination(session_id, tutor_id, student_id, proposed_at, expected_party, revision, student_consented)
      values(s.id, s.tutor_id, s.student_id, s.starts_at, 'tutor', coalesce(c.revision, 0) + 1, coalesce(p_actor = s.student_id, false))
      on conflict(session_id) do update set
        tutor_id = excluded.tutor_id,
        student_id = excluded.student_id,
        proposed_at = excluded.proposed_at,
        expected_party = 'tutor',
        revision = excluded.revision,
        rounds = 0,
        state = 'open',
        student_consented = coalesce(excluded.student_consented, false),
        updated_at = now();
    update sessions set
      schedule_state = 'awaiting_tutor',
      lifecycle_state = 'TUTOR_OFFERED',
      admin_approval_status = 'PENDING',
      admin_approved_by = null,
      admin_approved_at = null,
      admin_approval_revision = null,
      confirmation_claimed_at = null,
      zoom_link = null,
      tutor_zoom_link = null,
      student_join_url = null,
      tutor_join_url = null,
      zoom_meeting_id = null,
      zoom_passcode = null,
      links_dispatched_at = null
    where id = s.id;
    with old as (
      update session_coordination set state = 'done', updated_at = now()
      where student_id = s.student_id and tutor_id = s.tutor_id and session_id <> s.id and state in ('open', 'needs_admin')
        and proposed_at = s.starts_at   -- the same request sent twice; other bookings keep their own negotiation
      returning session_id, revision
    )
    insert into session_coordination_events(session_id, revision, kind, payload)
      select session_id, revision, 'superseded', jsonb_build_object('by', s.id) from old;
    insert into session_coordination_events(session_id, revision, actor, kind, payload)
      select s.id, revision, p_actor, 'started', jsonb_build_object('proposed_at', s.starts_at)
      from session_coordination where session_id = s.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'resolve' then
    if not exists(select 1 from profiles where id = p_actor and role = 'admin')
       or c.session_id is null
       or c.revision <> p_revision
       or c.tutor_id is distinct from s.tutor_id
       or s.status not in ('requested', 'scheduled')
       or c.state not in ('open', 'needs_admin', 'agreed')
       or p_at is null
       or p_at > now() + interval '180 days' then
      return jsonb_build_object('ok', false, 'error', 'invalid_resolution');
    end if;
    if c.state = 'agreed' and p_at is distinct from c.proposed_at then
      return jsonb_build_object('ok', false, 'error', 'stale_agreement');
    end if;
    -- Say why a time can't be booked instead of quietly handing it back to the admin.
    if p_at <= now() then return jsonb_build_object('ok', false, 'error', 'time_passed'); end if;
    if session_time_clash(s.id, c.tutor_id, c.student_id, p_at, s.duration) then return jsonb_build_object('ok', false, 'error', 'clash'); end if;
    update session_coordination set proposed_at = p_at, state = 'open', expected_party = 'tutor', student_consented = true where session_id = s.id;
    perform set_config('academy.approving_admin', p_actor::text, true);
    newstate := coordinate_session(s.id, c.tutor_id, c.revision, 'accept')->>'action';
    perform set_config('academy.approving_admin', '', true);
    insert into session_coordination_events(session_id, revision, actor, kind, payload)
      values(s.id, c.revision, p_actor, 'manual_agreement', jsonb_build_object('proposed_at', p_at, 'result', newstate));
    return jsonb_build_object('ok', true, 'action', newstate);
  end if;

  -- Reject expired tutor offers unless an admin is resolving right now.
  if coalesce(current_setting('academy.approving_admin', true), '') = '' then
    if s.lifecycle_state = 'OFFER_EXPIRED' or (s.lifecycle_state = 'TUTOR_OFFERED' and s.offer_expires_at is not null and now() > s.offer_expires_at) then
      return jsonb_build_object('ok', false, 'error', 'stale_offer', 'reason', 'offer_expired');
    end if;
  end if;

  -- Urgent Race Mode: a tutor declining just leaves the race; the offer stays open for the others.
  if p_action = 'reject' and c.session_id is not null and c.state = 'open' and c.revision = p_revision and c.expected_party = 'tutor'
     and s.lifecycle_state = 'TUTOR_OFFERED' and cardinality(s.candidate_tutor_ids) > 1 and p_actor = any(s.candidate_tutor_ids) then
    remaining := array_remove(s.candidate_tutor_ids, p_actor);
    perform set_config('academy.race_claim', '1', true);
    update sessions set candidate_tutor_ids = remaining, tutor_id = case when tutor_id = p_actor then remaining[1] else tutor_id end where id = s.id;
    update session_coordination set tutor_id = case when tutor_id = p_actor then remaining[1] else tutor_id end where session_id = s.id;
    perform set_config('academy.race_claim', '', true);
    insert into session_coordination_events(session_id, revision, actor, kind, payload)
      values(s.id, c.revision, p_actor, 'race_declined', jsonb_build_object('remaining', remaining));
    return jsonb_build_object('ok', true, 'action', 'race_declined');
  end if;

  -- Urgent Race Mode: only accepting claims the open tutor offer.
  if p_action = 'accept' and c.session_id is not null and c.state = 'open' and c.revision = p_revision and c.expected_party = 'tutor'
     and p_actor = any(s.candidate_tutor_ids) and p_actor is distinct from s.tutor_id then
    perform set_config('academy.race_claim', '1', true);
    update sessions set tutor_id = p_actor where id = s.id;
    update session_coordination set tutor_id = p_actor where session_id = s.id;
    perform set_config('academy.race_claim', '', true);
    s.tutor_id := p_actor;
    c.tutor_id := p_actor;
  end if;

  if c.session_id is null or c.state <> 'open' or c.revision <> p_revision or c.tutor_id is distinct from s.tutor_id or s.status not in ('requested', 'scheduled') then
    return jsonb_build_object('ok', false, 'error', 'stale_offer');
  end if;

  party := case when p_actor = c.tutor_id then 'tutor' when p_actor = c.student_id then 'student' end;
  if party is null or (party is distinct from c.expected_party and p_action <> 'propose') then
    return jsonb_build_object('ok', false, 'error', 'wrong_party');
  end if;

  if p_action = 'accept' and party = 'tutor' and not c.student_consented then
    -- The first acceptance wins the race even when the student still has to agree the time.
    if cardinality(s.candidate_tutor_ids) > 1 then
      other_tutors := array(select x from unnest(s.candidate_tutor_ids) x where x <> c.tutor_id);
      update sessions set candidate_tutor_ids = array[c.tutor_id] where id = s.id;
      update wa_questions set expires_at = now() - interval '1 second'
        where session_id = s.id and kind = 'offer_tutor' and answered_at is null;
      insert into session_audit_logs(session_id, event, from_state, to_state, actor_id, revision, detail)
        values(s.id, 'RACE_CLAIMED', 'TUTOR_OFFERED', 'SLOT_NEGOTIATING', c.tutor_id, c.revision,
      jsonb_build_object('winner_tutor_id', c.tutor_id, 'other_tutor_ids', other_tutors));
    end if;
    update session_coordination set expected_party = 'student', revision = revision + 1, updated_at = now() where session_id = s.id;
    update sessions set schedule_state = 'negotiating', lifecycle_state = 'SLOT_NEGOTIATING', offer_expires_at = null, offer_nudge_at = null where id = s.id;
    insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision + 1, 'offer') on conflict do nothing;
  elsif p_action = 'accept' then
    for lock_id in select x from unnest(array[c.tutor_id::text, c.student_id::text]) x order by x loop
      perform pg_advisory_xact_lock(hashtextextended(lock_id, 0));
    end loop;
    why := case when c.proposed_at <= now() then 'time_passed'
                when session_time_clash(s.id, c.tutor_id, c.student_id, c.proposed_at, s.duration) then 'clash' end;
    if why is not null then
      -- Both agreed, but this time can't be booked: keep the agreement on record for the admin.
      update session_coordination set agreed_at = coalesce(agreed_at, now()) where session_id = s.id;
      insert into session_coordination_events(session_id, revision, actor, kind, payload)
        values(s.id, c.revision, p_actor, 'accept', jsonb_build_object('proposed_at', c.proposed_at));
      p_action := 'escalate';
    else
      if not exists(select 1 from profiles where id::text = current_setting('academy.approving_admin', true) and role = 'admin') then
        update session_coordination set state = 'agreed', agreed_at = now(), review_reason = null, updated_at = now() where session_id = s.id;
        update sessions set schedule_state = 'awaiting_admin', lifecycle_state = 'PENDING_ADMIN_APPROVAL', offer_expires_at = null, offer_nudge_at = null where id = s.id;
        if cardinality(s.candidate_tutor_ids) > 1 then
          other_tutors := array(select x from unnest(s.candidate_tutor_ids) x where x <> c.tutor_id);
          update sessions set candidate_tutor_ids = array[c.tutor_id] where id = s.id;
          update wa_questions set expires_at = now() - interval '1 second'
            where session_id = s.id and kind = 'offer_tutor' and answered_at is null;
          insert into session_audit_logs(session_id, event, from_state, to_state, actor_id, revision, detail)
            values(s.id, 'RACE_CLAIMED', 'TUTOR_OFFERED', 'PENDING_ADMIN_APPROVAL', c.tutor_id, c.revision,
              jsonb_build_object('winner_tutor_id', c.tutor_id, 'other_tutor_ids', other_tutors));
        end if;
        insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision, 'approval') on conflict do nothing;
        insert into session_coordination_events(session_id, revision, actor, kind, payload) values(s.id, c.revision, p_actor, 'agreed', jsonb_build_object('proposed_at', c.proposed_at));
        return jsonb_build_object('ok', true, 'action', 'agreed', 'claimed_by', c.tutor_id, 'other_tutors', coalesce(other_tutors, '{}'));
      end if;
      update sessions set
        status = 'scheduled',
        starts_at = c.proposed_at,
        schedule_state = 'applying',
        lifecycle_state = 'CONFIRMED',
        reminder_sent_at = null,
        links_dispatched_at = null,
        readiness_reminder_sent_at = null,
        offer_expires_at = null,
        offer_nudge_at = null,
        admin_approval_status = 'APPROVED',
        admin_approved_by = current_setting('academy.approving_admin')::uuid,
        admin_approved_at = now(),
        admin_approval_revision = c.revision,
        confirmation_claimed_at = null,
        zoom_link = null,
        tutor_zoom_link = null,
        student_join_url = null,
        tutor_join_url = null,
        zoom_meeting_id = null,
        zoom_passcode = null
      where id = s.id;
      update session_coordination set state = 'applying', agreed_at = coalesce(agreed_at, now()), review_reason = null, updated_at = now() where session_id = s.id;
      insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision, 'finish') on conflict do nothing;
    end if;
  elsif p_action = 'propose' then
    if p_at is null or p_at < now() + interval '10 minutes' or p_at > now() + interval '180 days' then
      return jsonb_build_object('ok', false, 'error', 'invalid_time');
    end if;
    if c.rounds >= 4 then
      why := 'too_many_rounds';
      p_action := 'escalate';
    else
      update session_coordination set
        proposed_at = p_at,
        expected_party = case party when 'tutor' then 'student' else 'tutor' end,
        revision = revision + 1,
        rounds = rounds + 1,
        student_consented = (party = 'student'),
        updated_at = now()
      where session_id = s.id;
      update sessions set schedule_state = 'negotiating', lifecycle_state = 'SLOT_NEGOTIATING', offer_expires_at = null, offer_nudge_at = null where id = s.id;
      insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision + 1, 'offer') on conflict do nothing;
    end if;
  elsif p_action = 'reject' and party = 'student' then
    update session_coordination set expected_party = 'tutor', revision = revision + 1, student_consented = false, updated_at = now() where session_id = s.id;
    update sessions set schedule_state = 'negotiating', lifecycle_state = 'SLOT_NEGOTIATING' where id = s.id;
    insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision + 1, 'ask') on conflict do nothing;
  elsif p_action = 'reject' then
    update sessions set schedule_state = 'negotiating', lifecycle_state = 'SLOT_NEGOTIATING', offer_expires_at = null, offer_nudge_at = null where id = s.id;
  else
    return jsonb_build_object('ok', false, 'error', 'invalid_action');
  end if;

  if p_action = 'escalate' then
    update session_coordination set state = 'needs_admin', review_reason = why, updated_at = now() where session_id = s.id;
    update sessions set schedule_state = 'needs_admin' where id = s.id;
    insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision, 'admin')
      on conflict (session_id, revision, kind) do update set status = 'pending';   -- an earlier urgency alert must not swallow this one
  end if;

  insert into session_coordination_events(session_id, revision, actor, kind, payload)
    values(s.id, c.revision, p_actor, p_action, jsonb_strip_nulls(jsonb_build_object('proposed_at', p_at, 'reason', why)));
  return jsonb_build_object('ok', true, 'action', p_action, 'other_tutors', coalesce(other_tutors, '{}'));
end $function$;

-- Agreements the old rule hid: the last step is an acceptance that was turned into "sent to admin".
with last as (
  select distinct on (session_id) session_id, revision, actor, kind, payload, created_at from session_coordination_events order by session_id, id desc
)
update session_coordination c set agreed_at = l.created_at, review_reason = case when c.proposed_at < now() then 'time_passed' end
from last l where l.session_id = c.session_id and c.state = 'needs_admin' and c.rounds < 4 and l.revision = c.revision and l.kind = 'escalate'
  and l.payload->>'proposed_at' is null and l.actor = case c.expected_party when 'student' then c.student_id else c.tutor_id end;
