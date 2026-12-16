-- 2-Checkpoint Admin-Assigned State Machine, Dynamic Tutor Offer SLA Timers,
-- T-5m Deferred Zoom Link Dispatch, Automated Zoom Tombstoning, and Emergency Tutor Reassignment.

alter table public.sessions
  add column if not exists lifecycle_state text not null default 'NEW_BOOKING'
    check (lifecycle_state in (
      'NEW_BOOKING',
      'AWAITING_ADMIN_ASSIGNMENT',
      'TUTOR_OFFERED',
      'SLOT_NEGOTIATING',
      'PENDING_ADMIN_APPROVAL',
      'CONFIRMED',
      'LIVE_IN_PROGRESS',
      'COMPLETED',
      'OFFER_EXPIRED',
      'CANCELLED',
      'RESCHEDULED',
      'UNAPPROVED'
    )),
  add column if not exists offer_expires_at timestamptz,
  add column if not exists offer_nudge_at timestamptz,
  add column if not exists offer_nudge_sent_at timestamptz,
  add column if not exists offer_sla_label text
    check (offer_sla_label is null or offer_sla_label in ('15m', '30m', '2h')),
  add column if not exists candidate_tutor_ids uuid[] not null default '{}',
  add column if not exists student_join_url text,
  add column if not exists tutor_join_url text,
  add column if not exists links_dispatched_at timestamptz,
  add column if not exists readiness_reminder_sent_at timestamptz,
  add column if not exists tutor_joined_at timestamptz,
  add column if not exists student_joined_at timestamptz,
  add column if not exists watchdog_alerted_at timestamptz,
  add column if not exists is_test boolean not null default false;

create table if not exists public.session_audit_logs (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.sessions(id) on delete cascade,
  event text not null,
  from_state text,
  to_state text,
  actor_id uuid references public.profiles(id),
  revision integer,
  zoom_meeting_id text,
  zoom_status text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_session_audit_logs_session_id
  on public.session_audit_logs(session_id, created_at desc);

alter table public.session_audit_logs enable row level security;

drop policy if exists session_audit_logs_admin on public.session_audit_logs;
create policy session_audit_logs_admin on public.session_audit_logs
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select, insert, update, delete on public.session_audit_logs to authenticated, service_role;
grant usage, select on sequence public.session_audit_logs_id_seq to authenticated, service_role;

-- Meetings to delete in Zoom. Filled by a trigger whenever a stored meeting id is cleared, whichever path cleared it;
-- session-reminders works through it with retries and alerts the admin if Zoom keeps refusing.
create table if not exists public.zoom_revocations (
  meeting_id text primary key,
  session_id uuid references public.sessions(id) on delete set null,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'done', 'kept_started', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  alerted_at timestamptz,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.zoom_revocations enable row level security;
revoke all on public.zoom_revocations from public, anon, authenticated;
grant select, insert, update, delete on public.zoom_revocations to service_role;

-- Backfill URLs and lifecycle_state on existing rows.
update public.sessions set
  student_join_url = coalesce(student_join_url, zoom_link),
  tutor_join_url = coalesce(tutor_join_url, tutor_zoom_link),
  links_dispatched_at = coalesce(links_dispatched_at, reminder_sent_at),
  lifecycle_state = case
    when status = 'cancelled' then 'CANCELLED'
    when status in ('completed', 'needs_review', 'no_show') then 'COMPLETED'
    when status = 'scheduled' and admin_approval_status = 'APPROVED' then 'CONFIRMED'
    when schedule_state = 'awaiting_admin' then 'PENDING_ADMIN_APPROVAL'
    when schedule_state = 'negotiating' then 'SLOT_NEGOTIATING'
    when tutor_id is not null and schedule_state = 'awaiting_tutor' then 'TUTOR_OFFERED'
    when request_alerted_at is not null then 'AWAITING_ADMIN_ASSIGNMENT'
    else 'NEW_BOOKING'
  end;

-- Update guard_session_coordination_state so non-admin student bookings work with default awaiting_tutor
-- while still preventing non-admins from mutating schedule_state or lifecycle_state directly.
create or replace function public.guard_session_coordination_state() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' and (new.schedule_state not in ('awaiting_tutor', 'confirmed') or new.lifecycle_state not in ('NEW_BOOKING', 'AWAITING_ADMIN_ASSIGNMENT')) then
      raise exception 'Scheduling state is managed by the coordinator' using errcode='42501';
    elsif tg_op = 'UPDATE' and (
      new.schedule_state is distinct from old.schedule_state or
      (new.lifecycle_state is distinct from old.lifecycle_state and new.status <> 'cancelled')
    ) then
      raise exception 'Scheduling state is managed by the coordinator' using errcode='42501';
    end if;
  end if;
  return new;
end $$;

-- Update invalidate_session_coordination to respect Urgent Race Mode claims (academy.race_claim) and admin approvals.
create or replace function public.invalidate_session_coordination() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.status not in ('requested', 'scheduled') then
    update session_coordination set state = 'done', updated_at = now() where session_id = new.id and state <> 'done';
  elsif (new.starts_at, new.duration, new.tutor_id, new.student_id, new.subject_id) is distinct from
        (old.starts_at, old.duration, old.tutor_id, old.student_id, old.subject_id)
        and coalesce(current_setting('academy.approving_admin', true), '') = ''
        and coalesce(current_setting('academy.race_claim', true), '') = '' then
    update session_coordination set state = 'needs_admin', revision = revision + 1, updated_at = now() where session_id = new.id;
    if found then new.schedule_state := 'needs_admin'; end if;
  end if;
  return new;
end $$;

create or replace function public.enforce_session_admin_approval() returns trigger
language plpgsql security definer set search_path=public as $$
declare
  recording_approval boolean;
  race_claim boolean;
  changed_slot boolean := false;
begin
  recording_approval := exists(select 1 from profiles where role = 'admin' and id::text = current_setting('academy.approving_admin', true));
  race_claim := coalesce(current_setting('academy.race_claim', true), '') = '1';

  -- Keep student_join_url <-> zoom_link and tutor_join_url <-> tutor_zoom_link in sync.
  if tg_op = 'INSERT' then
    new.zoom_link := coalesce(new.zoom_link, new.student_join_url);
    new.student_join_url := coalesce(new.student_join_url, new.zoom_link);
    new.tutor_zoom_link := coalesce(new.tutor_zoom_link, new.tutor_join_url);
    new.tutor_join_url := coalesce(new.tutor_join_url, new.tutor_zoom_link);
  else
    if new.zoom_link is distinct from old.zoom_link and new.student_join_url is not distinct from old.student_join_url then
      new.student_join_url := new.zoom_link;
    elsif new.student_join_url is distinct from old.student_join_url and new.zoom_link is not distinct from old.zoom_link then
      new.zoom_link := new.student_join_url;
    end if;
    if new.tutor_zoom_link is distinct from old.tutor_zoom_link and new.tutor_join_url is not distinct from old.tutor_join_url then
      new.tutor_join_url := new.tutor_zoom_link;
    elsif new.tutor_join_url is distinct from old.tutor_join_url and new.tutor_zoom_link is not distinct from old.tutor_zoom_link then
      new.tutor_zoom_link := new.tutor_join_url;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    changed_slot := (new.starts_at, new.duration, new.tutor_id, new.student_id, new.subject_id) is distinct from
                    (old.starts_at, old.duration, old.tutor_id, old.student_id, old.subject_id);
    if changed_slot and old.schedule_state = 'applying' and old.confirmation_claimed_at is not null and not recording_approval then
      raise exception 'confirmation_in_progress' using errcode='42501';
    end if;
    if (new.admin_approval_status, new.admin_approved_by, new.admin_approved_at, new.admin_approval_revision) is distinct from
       (old.admin_approval_status, old.admin_approved_by, old.admin_approved_at, old.admin_approval_revision)
       and new.admin_approval_status = 'APPROVED' and not recording_approval then
      raise exception 'admin_approval_must_be_explicit' using errcode='42501';
    end if;
  elsif new.admin_approval_status = 'APPROVED' and not recording_approval then
    raise exception 'admin_approval_must_be_explicit' using errcode='42501';
  end if;

  if changed_slot and not recording_approval and not race_claim then
    new.admin_approval_status := 'PENDING';
    new.admin_approved_by := null;
    new.admin_approved_at := null;
    new.admin_approval_revision := null;
    new.confirmation_claimed_at := null;
    new.zoom_link := null;
    new.tutor_zoom_link := null;
    new.student_join_url := null;
    new.tutor_join_url := null;
    new.zoom_meeting_id := null;
    new.zoom_passcode := null;
    new.links_dispatched_at := null;
    new.schedule_state := 'needs_admin';
    if old.admin_approval_status = 'APPROVED' or old.zoom_meeting_id is not null or old.lifecycle_state in ('CONFIRMED', 'LIVE_IN_PROGRESS') then
      if (new.starts_at, new.duration) is distinct from (old.starts_at, old.duration) then
        new.lifecycle_state := 'RESCHEDULED';
      else
        new.lifecycle_state := 'UNAPPROVED';
      end if;
    end if;
  end if;

  -- Cancellation and unapproval clear Zoom URLs immediately.
  if new.status = 'cancelled' or (tg_op = 'UPDATE' and new.lifecycle_state = 'CANCELLED' and old.lifecycle_state <> 'CANCELLED') then
    new.status := 'cancelled';
    new.lifecycle_state := 'CANCELLED';
    new.zoom_link := null;
    new.tutor_zoom_link := null;
    new.student_join_url := null;
    new.tutor_join_url := null;
    new.zoom_meeting_id := null;
    new.zoom_passcode := null;
    new.links_dispatched_at := null;
  elsif tg_op = 'UPDATE' and new.lifecycle_state in ('RESCHEDULED', 'UNAPPROVED') and old.lifecycle_state is distinct from new.lifecycle_state and not recording_approval then
    new.admin_approval_status := 'PENDING';
    new.admin_approved_by := null;
    new.admin_approved_at := null;
    new.admin_approval_revision := null;
    new.confirmation_claimed_at := null;
    new.zoom_link := null;
    new.tutor_zoom_link := null;
    new.student_join_url := null;
    new.tutor_join_url := null;
    new.zoom_meeting_id := null;
    new.zoom_passcode := null;
    new.links_dispatched_at := null;
  end if;

  -- Synchronize lifecycle_state when status/schedule_state is updated without an explicit lifecycle_state change.
  if tg_op = 'INSERT' or new.lifecycle_state is not distinct from old.lifecycle_state then
    if new.status = 'cancelled' then
      new.lifecycle_state := 'CANCELLED';
    elsif new.status in ('completed', 'needs_review', 'no_show') then
      new.lifecycle_state := 'COMPLETED';
    elsif new.schedule_state in ('applying', 'confirmed') and new.admin_approval_status = 'APPROVED' then
      if new.lifecycle_state not in ('CONFIRMED', 'LIVE_IN_PROGRESS', 'COMPLETED') then
        new.lifecycle_state := 'CONFIRMED';
      end if;
    elsif new.schedule_state = 'awaiting_admin' then
      new.lifecycle_state := 'PENDING_ADMIN_APPROVAL';
    elsif new.schedule_state = 'negotiating' then
      new.lifecycle_state := 'SLOT_NEGOTIATING';
    elsif new.schedule_state = 'awaiting_tutor' and new.tutor_id is not null and new.lifecycle_state in ('NEW_BOOKING', 'AWAITING_ADMIN_ASSIGNMENT') then
      new.lifecycle_state := 'TUTOR_OFFERED';
    elsif new.request_alerted_at is not null and new.lifecycle_state = 'NEW_BOOKING' and new.tutor_id is null then
      new.lifecycle_state := 'AWAITING_ADMIN_ASSIGNMENT';
    end if;
  else
    -- Explicit lifecycle_state transition: validate transition rules and sync status/schedule_state.
    if old.lifecycle_state in ('NEW_BOOKING', 'AWAITING_ADMIN_ASSIGNMENT') and new.lifecycle_state in ('LIVE_IN_PROGRESS', 'COMPLETED') then
      raise exception 'invalid_lifecycle_transition' using errcode='42501';
    end if;
    if old.lifecycle_state = 'CANCELLED' and new.lifecycle_state in ('LIVE_IN_PROGRESS', 'COMPLETED') then
      raise exception 'invalid_lifecycle_transition' using errcode='42501';
    end if;
    if new.lifecycle_state = 'COMPLETED' and new.status not in ('completed', 'needs_review', 'no_show') then
      new.status := 'completed';
    elsif new.lifecycle_state = 'PENDING_ADMIN_APPROVAL' then
      new.schedule_state := 'awaiting_admin';
    elsif new.lifecycle_state = 'SLOT_NEGOTIATING' then
      new.schedule_state := 'negotiating';
    elsif new.lifecycle_state = 'TUTOR_OFFERED' then
      new.schedule_state := 'awaiting_tutor';
    elsif new.lifecycle_state = 'OFFER_EXPIRED' then
      new.schedule_state := 'needs_admin';
    end if;
  end if;

  if new.admin_approval_status = 'APPROVED' and (new.admin_approved_by is null or new.admin_approved_at is null or new.admin_approval_revision is null) then
    raise exception 'admin_approval_evidence_required' using errcode='42501';
  end if;

  if new.admin_approval_status <> 'APPROVED' and (
    new.zoom_link is not null or
    new.tutor_zoom_link is not null or
    new.student_join_url is not null or
    new.tutor_join_url is not null or
    new.zoom_meeting_id is not null or
    new.schedule_state in ('applying', 'confirmed') or
    new.lifecycle_state in ('CONFIRMED', 'LIVE_IN_PROGRESS') or
    (new.status = 'scheduled' and (tg_op = 'INSERT' or old.status is distinct from 'scheduled'))
  ) then
    raise exception 'admin_approval_required' using errcode='42501';
  end if;

  return new;
end $$;

create or replace function public.log_session_lifecycle_audit() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.session_audit_logs(session_id, event, from_state, to_state, revision, detail)
    values (new.id, 'STATE_TRANSITION', null, new.lifecycle_state, new.admin_approval_revision, jsonb_build_object('status', new.status, 'schedule_state', new.schedule_state));
    return new;
  end if;

  -- Clearing the id does not stop the meeting: queue the Zoom delete. REVOKED is only logged once Zoom has confirmed it.
  if old.zoom_meeting_id is not null and new.zoom_meeting_id is null and not old.is_test then
    insert into public.zoom_revocations(meeting_id, session_id, reason)
    values (old.zoom_meeting_id, new.id, new.lifecycle_state)
    on conflict (meeting_id) do nothing;
    insert into public.session_audit_logs(session_id, event, from_state, to_state, revision, zoom_meeting_id, zoom_status, detail)
    values (
      new.id,
      'ZOOM_REVOKE_QUEUED',
      old.lifecycle_state,
      new.lifecycle_state,
      coalesce(new.admin_approval_revision, old.admin_approval_revision),
      old.zoom_meeting_id,
      'PENDING',
      jsonb_build_object('reason', new.lifecycle_state, 'status', new.status)
    );
  end if;

  if old.lifecycle_state is distinct from new.lifecycle_state then
    insert into public.session_audit_logs(session_id, event, from_state, to_state, actor_id, revision, zoom_meeting_id, detail)
    values (
      new.id,
      'STATE_TRANSITION',
      old.lifecycle_state,
      new.lifecycle_state,
      new.admin_approved_by,
      new.admin_approval_revision,
      new.zoom_meeting_id,
      jsonb_build_object('status', new.status, 'schedule_state', new.schedule_state)
    );
  end if;

  return new;
end $$;

drop trigger if exists zzz_log_session_lifecycle_audit on public.sessions;
create trigger zzz_log_session_lifecycle_audit after insert or update on public.sessions
for each row execute function public.log_session_lifecycle_audit();

-- Update coordinate_session for Dynamic SLA checks, Urgent Race Mode locking, and 2-Checkpoint lifecycle states.
create or replace function public.coordinate_session(p_session uuid, p_actor uuid, p_revision integer, p_action text, p_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  c session_coordination;
  s sessions;
  party text;
  newstate text;
  lock_id text;
  other_tutors uuid[];
  remaining uuid[];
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
    if c.proposed_at < now() + interval '10 minutes' or exists(
      select 1 from sessions x
      where x.id <> s.id and x.status = 'scheduled' and (x.tutor_id = c.tutor_id or x.student_id = c.student_id)
        and tstzrange(x.starts_at, x.starts_at + make_interval(mins => x.duration), '[)') && tstzrange(c.proposed_at, c.proposed_at + make_interval(mins => s.duration), '[)')
    ) then
      p_action := 'escalate';
    else
      if not exists(select 1 from profiles where id::text = current_setting('academy.approving_admin', true) and role = 'admin') then
        update session_coordination set state = 'agreed', updated_at = now() where session_id = s.id;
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
      update session_coordination set state = 'applying', updated_at = now() where session_id = s.id;
      insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision, 'finish') on conflict do nothing;
    end if;
  elsif p_action = 'propose' then
    if p_at is null or p_at < now() + interval '10 minutes' or p_at > now() + interval '180 days' then
      return jsonb_build_object('ok', false, 'error', 'invalid_time');
    end if;
    if c.rounds >= 4 then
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
    update session_coordination set state = 'needs_admin', updated_at = now() where session_id = s.id;
    update sessions set schedule_state = 'needs_admin' where id = s.id;
    insert into session_coordination_jobs(session_id, revision, kind) values(s.id, c.revision, 'admin') on conflict do nothing;
  end if;

  insert into session_coordination_events(session_id, revision, actor, kind, payload)
    values(s.id, c.revision, p_actor, p_action, jsonb_build_object('proposed_at', p_at));
  return jsonb_build_object('ok', true, 'action', p_action, 'other_tutors', coalesce(other_tutors, '{}'));
end $$;

-- Atomic SLA expiry RPC: increments revision, transitions to OFFER_EXPIRED, disables old WhatsApp buttons.
create or replace function public.expire_tutor_offer(p_session uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  s sessions;
  c session_coordination;
  new_rev integer;
begin
  select * into s from sessions where id = p_session for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'session_not_found'); end if;
  if s.lifecycle_state <> 'TUTOR_OFFERED' then
    return jsonb_build_object('ok', false, 'error', 'not_tutor_offered', 'lifecycle_state', s.lifecycle_state);
  end if;
  select * into c from session_coordination where session_id = p_session for update;
  new_rev := coalesce(c.revision, 1) + 1;
  if c.session_id is not null then
    update session_coordination set state = 'needs_admin', revision = new_rev, updated_at = now() where session_id = p_session;
    insert into session_coordination_events(session_id, revision, kind, payload)
      values(p_session, new_rev, 'offer_expired', jsonb_build_object('expired_at', now(), 'offer_expires_at', s.offer_expires_at));
  end if;
  update sessions set
    lifecycle_state = 'OFFER_EXPIRED',
    schedule_state = 'needs_admin',
    updated_at = now()
  where id = p_session;
  update wa_questions set
    expires_at = now() - interval '1 second'
  where session_id = p_session and kind = 'offer_tutor' and answered_at is null;
  insert into session_audit_logs(session_id, event, from_state, to_state, revision, detail)
    values(p_session, 'OFFER_EXPIRED', 'TUTOR_OFFERED', 'OFFER_EXPIRED', new_rev,
      jsonb_build_object('tutor_id', s.tutor_id, 'candidate_tutor_ids', s.candidate_tutor_ids, 'offer_expires_at', s.offer_expires_at, 'sla_label', s.offer_sla_label));
  return jsonb_build_object(
    'ok', true,
    'revision', new_rev,
    'tutor_id', s.tutor_id,
    'candidate_tutor_ids', s.candidate_tutor_ids
  );
end $$;

-- Emergency Tutor Reassignment RPC. Service role only: the edge function has already verified the admin, so p_admin is trusted.
-- The new tutor's link comes in with the call and is saved in the same transaction, so a reassigned session can never lack it.
create or replace function public.emergency_reassign_tutor(p_session uuid, p_new_tutor uuid, p_admin uuid, p_tutor_url text default null, p_tutor_registrant text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  s sessions;
  c session_coordination;
  new_rev integer;
  old_tutor uuid;
  old_tutor_url text;
begin
  if p_admin is null or not exists(select 1 from profiles where id = p_admin and role = 'admin') then
    return jsonb_build_object('ok', false, 'error', 'admin_required');
  end if;
  if p_new_tutor is null or not exists(select 1 from profiles where id = p_new_tutor and role in ('tutor', 'admin')) then
    return jsonb_build_object('ok', false, 'error', 'invalid_tutor');
  end if;
  select * into s from sessions where id = p_session for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'session_not_found'); end if;
  if s.status <> 'scheduled' or s.admin_approval_status <> 'APPROVED' then
    return jsonb_build_object('ok', false, 'error', 'not_confirmed');
  end if;
  if s.zoom_meeting_id is not null and p_tutor_url is null then
    return jsonb_build_object('ok', false, 'error', 'tutor_link_required');
  end if;
  select * into c from session_coordination where session_id = p_session for update;

  old_tutor := s.tutor_id;
  old_tutor_url := coalesce(s.tutor_join_url, s.tutor_zoom_link);
  new_rev := greatest(coalesce(c.revision, 0), coalesce(s.admin_approval_revision, 0)) + 1;

  if c.session_id is not null then
    update session_coordination set
      tutor_id = p_new_tutor,
      revision = new_rev,
      updated_at = now()
    where session_id = p_session;
  else
    insert into session_coordination(session_id, tutor_id, student_id, proposed_at, expected_party, revision, state, student_consented)
      values(s.id, p_new_tutor, s.student_id, s.starts_at, 'tutor', new_rev, 'done', true);
  end if;

  perform set_config('academy.approving_admin', p_admin::text, true);
  update sessions set
    tutor_id = p_new_tutor,
    candidate_tutor_ids = array[p_new_tutor],
    admin_approval_status = 'APPROVED',
    admin_approved_by = p_admin,
    admin_approved_at = now(),
    admin_approval_revision = new_rev,
    tutor_zoom_link = p_tutor_url,
    tutor_join_url = p_tutor_url,
    tutor_joined_at = null,
    updated_at = now()
  where id = p_session;
  perform set_config('academy.approving_admin', '', true);

  update session_meetings set tutor_join_url = p_tutor_url, tutor_registrant_id = p_tutor_registrant
    where session_id = p_session and meeting_id = s.zoom_meeting_id and ended_at is null;

  update wa_questions set
    expires_at = now(),
    answered_at = coalesce(answered_at, now()),
    answer = coalesce(answer, 'reassigned')
  where session_id = p_session and party = 'tutor' and answered_at is null;

  insert into session_audit_logs(session_id, event, from_state, to_state, actor_id, revision, zoom_meeting_id, detail)
    values(
      p_session,
      'EMERGENCY_REASSIGN',
      s.lifecycle_state,
      s.lifecycle_state,
      p_admin,
      new_rev,
      s.zoom_meeting_id,
      jsonb_build_object(
        'old_tutor_id', old_tutor,
        'new_tutor_id', p_new_tutor,
        'invalidated_tutor_url', old_tutor_url,
        'preserved_student_url', coalesce(s.student_join_url, s.zoom_link)
      )
    );

  return jsonb_build_object(
    'ok', true,
    'revision', new_rev,
    'old_tutor_id', old_tutor,
    'new_tutor_id', p_new_tutor,
    'zoom_meeting_id', s.zoom_meeting_id,
    'student_join_url', coalesce(s.student_join_url, s.zoom_link)
  );
end $$;

revoke all on function public.expire_tutor_offer(uuid), public.emergency_reassign_tutor(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.expire_tutor_offer(uuid), public.emergency_reassign_tutor(uuid, uuid, uuid, text, text) to service_role;
