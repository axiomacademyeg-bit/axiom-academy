begin;

-- 1. Student trial tracking on profiles.
-- Note: trial_used flips ONLY when the trial session actually starts (first Zoom participant event or meeting.started),
-- NOT at confirmation, so a trial cancelled before start leaves trial_used = false.
alter table public.profiles
  add column if not exists trial_used boolean not null default false,
  add column if not exists trial_session_id uuid references public.sessions(id) on delete set null;

create or replace function public.guard_profile_growth_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.free_session_credits is distinct from old.free_session_credits
       or new.referral_code is distinct from old.referral_code
       or new.trial_used is distinct from old.trial_used
       or new.trial_session_id is distinct from old.trial_session_id
       or (new.referred_by_id is distinct from old.referred_by_id and current_setting('axiom.claiming_referral', true) is distinct from '1') then
      raise exception 'growth_credits_and_referral_are_protected' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

revoke all on function public.guard_profile_growth_fields() from public, anon, authenticated;

-- 2. Per-tutor settings table (admin-only; never visible to tutors or students).
-- Stores tutors.trial_unpaid (default true: first 20 minutes of a trial session are unpaid to the tutor by default).
create table if not exists public.tutors (
  tutor_id uuid primary key references public.profiles(id) on delete cascade,
  trial_unpaid boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.tutors enable row level security;
revoke all on public.tutors from public, anon, authenticated;
grant select, insert, update, delete on public.tutors to authenticated;
grant all on public.tutors to service_role;

drop policy if exists "tutors: admin only" on public.tutors;
create policy "tutors: admin only"
  on public.tutors for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

insert into public.tutors (tutor_id, trial_unpaid)
select id, true from public.profiles where role = 'tutor'
on conflict (tutor_id) do nothing;

create or replace function public.ensure_tutor_settings_row()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'tutor' then
    insert into public.tutors (tutor_id, trial_unpaid)
    values (new.id, true)
    on conflict (tutor_id) do nothing;
  end if;
  return new;
end $$;

revoke all on function public.ensure_tutor_settings_row() from public, anon, authenticated;
drop trigger if exists trg_ensure_tutor_settings_row on public.profiles;
create trigger trg_ensure_tutor_settings_row
  after insert or update of role on public.profiles
  for each row execute function public.ensure_tutor_settings_row();

-- 3. Session payment choice & 20-minute free trial columns.
alter table public.sessions
  add column if not exists is_trial boolean not null default false,
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_minutes int not null default 0 check (trial_minutes >= 0),
  add column if not exists trial_prompt_sent_at timestamptz,
  add column if not exists trial_student_choice text check (trial_student_choice in ('continue', 'stop')),
  add column if not exists trial_choice_at timestamptz,
  add column if not exists trial_admin_alerted_at timestamptz,
  add column if not exists trial_continue_paused_at timestamptz,
  add column if not exists trial_unpaid_alerted_at timestamptz,
  add column if not exists owed_hours numeric(6,2) check (owed_hours is null or owed_hours >= 0),
  add column if not exists free_reason text;

alter table public.sessions drop constraint if exists sessions_payment_state_check;
alter table public.sessions
  add constraint sessions_payment_state_check
  check (payment_state = any (array[
    'none',
    'awaiting_price',
    'link_sent',
    'proof_submitted',
    'rejected',
    'paid',
    'pay_later',
    'free',
    'trial'
  ]));

-- Protect all payment, owed, free, and trial columns from non-admin direct writes.
create or replace function public.guard_session_payment()
returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.payment_state is distinct from old.payment_state
       or new.payment_amount is distinct from old.payment_amount
       or new.payment_currency is distinct from old.payment_currency
       or new.payment_url is distinct from old.payment_url
       or new.payment_link_sent_at is distinct from old.payment_link_sent_at
       or new.payment_proof_drive_id is distinct from old.payment_proof_drive_id
       or new.payment_proof_at is distinct from old.payment_proof_at
       or new.payment_verified_by is distinct from old.payment_verified_by
       or new.paid_at is distinct from old.paid_at
       or new.payment_due_at is distinct from old.payment_due_at
       or new.payment_reminder_sent_at is distinct from old.payment_reminder_sent_at
       or new.payment_overdue_alerted_at is distinct from old.payment_overdue_alerted_at
       or new.payment_reject_reason is distinct from old.payment_reject_reason
       or new.trial_started_at is distinct from old.trial_started_at
       or new.is_trial is distinct from old.is_trial
       or new.trial_minutes is distinct from old.trial_minutes
       or new.trial_prompt_sent_at is distinct from old.trial_prompt_sent_at
       or new.trial_student_choice is distinct from old.trial_student_choice
       or new.trial_choice_at is distinct from old.trial_choice_at
       or new.trial_admin_alerted_at is distinct from old.trial_admin_alerted_at
       or new.trial_continue_paused_at is distinct from old.trial_continue_paused_at
       or new.trial_unpaid_alerted_at is distinct from old.trial_unpaid_alerted_at
       or new.owed_hours is distinct from old.owed_hours
       or new.free_reason is distinct from old.free_reason then
      raise exception 'only admins may update session payment fields';
    end if;
  end if;
  return new;
end;
$$;

-- Student sees Vodafone Cash / InstaPay instructions when awaiting payment, paying an owed (pay_later) session,
-- or after choosing Continue (pay) on a live trial session.
create or replace function public.student_payment_instructions()
returns jsonb language sql security definer stable set search_path = public as $$
  select case
    when auth.uid() is null then '{}'::jsonb
    when exists (
      select 1 from public.sessions
      where student_id = auth.uid()
        and status <> 'cancelled'
        and (
          payment_state in ('link_sent', 'rejected', 'proof_submitted', 'pay_later')
          or (is_trial = true and trial_student_choice = 'continue' and payment_state <> 'paid')
        )
    ) then jsonb_build_object(
      'vodafone_cash', coalesce((select value from public.assistant_state where key = 'payment_vodafone_cash'), ''),
      'instapay', coalesce((select value from public.assistant_state where key = 'payment_instapay'), '')
    )
    else '{}'::jsonb
  end;
$$;
revoke all on function public.student_payment_instructions() from public;
grant execute on function public.student_payment_instructions() to authenticated;

-- Shared SQL confirmation predicate; legacy confirmed rows are deliberately not backfilled.
create function public.session_payment_choice_valid(s public.sessions) returns boolean
language sql immutable set search_path=public as $$
 select coalesce(case s.payment_state
   when 'paid' then s.payment_amount > 0 and s.payment_verified_by is not null and s.paid_at is not null
   when 'trial' then s.is_trial and s.trial_minutes = 20
   when 'pay_later' then s.payment_amount > 0 or s.owed_hours > 0
   when 'free' then length(trim(s.free_reason)) > 0
   else false end, false)
$$;
revoke all on function public.session_payment_choice_valid(public.sessions) from public, anon, authenticated;

create function public.enforce_session_payment_choice() returns trigger
language plpgsql security definer set search_path=public as $$
declare used boolean;
begin
 if tg_op='INSERT' and auth.uid() is not null and not public.is_admin() and
   (new.payment_state<>'none' or new.is_trial or coalesce(new.payment_amount,0)<>0 or new.owed_hours is not null
    or new.free_reason is not null or new.trial_started_at is not null) then
   raise exception 'only admins may choose payment' using errcode='42501';
 end if;
 -- Serialize trial selection by student, including concurrent bookings.
 if new.is_trial and (tg_op = 'INSERT' or not old.is_trial) then
   select trial_used into used from profiles where id=new.student_id for update;
   if used or exists(select 1 from sessions where student_id=new.student_id and id<>new.id
     and status<>'cancelled' and (is_trial or status='completed' or finished_at is not null)) then
     raise exception 'trial_not_eligible';
   end if;
 end if;
 -- Only new confirmations/finalization claims are gated. Updating an already confirmed legacy row remains valid.
 if (new.schedule_state in ('applying','confirmed') and (tg_op='INSERT' or old.schedule_state is distinct from new.schedule_state))
    or (tg_op='UPDATE' and new.confirmation_claimed_at is not null and old.confirmation_claimed_at is null) then
   if not session_payment_choice_valid(new) then raise exception 'payment_choice_required' using errcode='42501'; end if;
 end if;
 return new;
end $$;
revoke all on function public.enforce_session_payment_choice() from public, anon, authenticated;
create trigger enforce_session_payment_choice before insert or update on public.sessions
 for each row execute function public.enforce_session_payment_choice();

-- Called only after ingesting a Zoom event; a portal click can never consume a trial.
create function public.mark_trial_started(p_session uuid) returns boolean
language plpgsql security definer set search_path=public as $$
declare s sessions; actual_start timestamptz;
begin
 select * into s from sessions where id=p_session for update;
 if not found or not s.is_trial or s.status='cancelled' then return false; end if;
 select min(at) into actual_start from session_events where session_id=s.id and kind in ('meeting.started','joined');
 if actual_start is null then return false; end if;
 update sessions set trial_started_at=least(coalesce(trial_started_at,actual_start),actual_start) where id=s.id;
 update profiles set trial_used=true,trial_session_id=s.id where id=s.student_id and not trial_used;
 return found;
end $$;
revoke all on function public.mark_trial_started(uuid) from public, anon, authenticated;
grant execute on function public.mark_trial_started(uuid) to service_role;

-- 4. Update coordinate_session to support admin 'set_time' (sets agreed time without confirming or bypassing payment)
-- and enforce that 'resolve' cannot run unless a valid payment choice is already recorded on the session.
create or replace function public.coordinate_session(
  p_session uuid,
  p_actor uuid,
  p_revision integer,
  p_action text,
  p_at timestamp with time zone default null::timestamp with time zone
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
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
        and proposed_at = s.starts_at
      returning session_id, revision
    )
    insert into session_coordination_events(session_id, revision, kind, payload)
      select session_id, revision, 'superseded', jsonb_build_object('by', s.id) from old;
    insert into session_coordination_events(session_id, revision, actor, kind, payload)
      select s.id, revision, p_actor, 'started', jsonb_build_object('proposed_at', s.starts_at)
      from session_coordination where session_id = s.id;
    return jsonb_build_object('ok', true);
  end if;

  -- Admin manual time override: records the agreed time and moves to awaiting_price (still requires payment choice).
  if p_action = 'set_time' then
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
    if p_at <= now() then return jsonb_build_object('ok', false, 'error', 'time_passed'); end if;
    if session_time_clash(s.id, c.tutor_id, c.student_id, p_at, s.duration) then return jsonb_build_object('ok', false, 'error', 'clash'); end if;
    update session_coordination
      set proposed_at = p_at,
          state = 'agreed',
          agreed_at = now(),
          review_reason = null,
          student_consented = true,
          updated_at = now()
      where session_id = s.id;
    update sessions
      set schedule_state = 'awaiting_admin',
          lifecycle_state = 'PENDING_ADMIN_APPROVAL',
          offer_expires_at = null,
          offer_nudge_at = null,
          payment_state = case when payment_state = 'none' then 'awaiting_price' else payment_state end,
          payment_currency = coalesce(payment_currency, 'EGP')
      where id = s.id;
    insert into session_coordination_events(session_id, revision, actor, kind, payload)
      values(s.id, c.revision, p_actor, 'manual_agreement', jsonb_build_object('proposed_at', p_at, 'result', 'agreed'));
    return jsonb_build_object('ok', true, 'action', 'agreed');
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
    if p_at <= now() then return jsonb_build_object('ok', false, 'error', 'time_passed'); end if;
    if session_time_clash(s.id, c.tutor_id, c.student_id, p_at, s.duration) then return jsonb_build_object('ok', false, 'error', 'clash'); end if;
    if not session_payment_choice_valid(s) then return jsonb_build_object('ok',false,'error','payment_choice_required'); end if;
    update session_coordination set proposed_at = p_at, state = 'open', expected_party = 'tutor', student_consented = true where session_id = s.id;
    perform set_config('academy.approving_admin', p_actor::text, true);
    newstate := coordinate_session(s.id, c.tutor_id, c.revision, 'accept')->>'action';
    perform set_config('academy.approving_admin', '', true);
    insert into session_coordination_events(session_id, revision, actor, kind, payload)
      values(s.id, c.revision, p_actor, 'manual_agreement', jsonb_build_object('proposed_at', p_at, 'result', newstate));
    return jsonb_build_object('ok', true, 'action', newstate);
  end if;

  if coalesce(current_setting('academy.approving_admin', true), '') = '' then
    if s.lifecycle_state = 'OFFER_EXPIRED' or (s.lifecycle_state = 'TUTOR_OFFERED' and s.offer_expires_at is not null and now() > s.offer_expires_at) then
      return jsonb_build_object('ok', false, 'error', 'stale_offer', 'reason', 'offer_expired');
    end if;
  end if;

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
      update session_coordination set agreed_at = coalesce(agreed_at, now()) where session_id = s.id;
      insert into session_coordination_events(session_id, revision, actor, kind, payload)
        values(s.id, c.revision, p_actor, 'accept', jsonb_build_object('proposed_at', c.proposed_at));
      p_action := 'escalate';
    else
      if not exists(select 1 from profiles where id::text = current_setting('academy.approving_admin', true) and role = 'admin') then
        update session_coordination set state = 'agreed', agreed_at = now(), review_reason = null, updated_at = now() where session_id = s.id;
        update sessions set
          schedule_state = 'awaiting_admin',
          lifecycle_state = 'PENDING_ADMIN_APPROVAL',
          offer_expires_at = null,
          offer_nudge_at = null,
          payment_state = case when payment_state = 'none' then 'awaiting_price' else payment_state end,
          payment_currency = coalesce(payment_currency, 'EGP')
        where id = s.id;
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
      on conflict (session_id, revision, kind) do update set status = 'pending';
  end if;

  insert into session_coordination_events(session_id, revision, actor, kind, payload)
    values(s.id, c.revision, p_actor, p_action, jsonb_strip_nulls(jsonb_build_object('proposed_at', p_at, 'reason', why)));
  return jsonb_build_object('ok', true, 'action', p_action, 'other_tutors', coalesce(other_tutors, '{}'));
end $function$;

commit;
