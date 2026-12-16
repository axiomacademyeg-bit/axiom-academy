-- Enterprise Asynchronous Assignments & Admin Assignment Control Center (Ziina + Screenshot Edition)
-- Implements:
--   1. Granular RBAC (OWNER, OPS_MANAGER, QA_REVIEWER, FINANCE_ADMIN, TUTOR, STUDENT)
--   2. Multi-dimensional state machine on public.assignments + private financials
--   3. 3-Tier file quarantine (assignment_files) & SHA-256 payment proof verification (assignment_payment_proofs)
--   4. Tutor payout accounting (tutor_payouts) & immutable financial ledger (assignment_financial_events)
--   5. Transactional reminder outbox (assignment_outbox_messages) & 3-tier alerts (assignment_alerts)
--   6. Centralized transactional RPC transition_assignment with hard invariants & idempotency

-- ── 1. Enums ──────────────────────────────────────────────────────────────
do $$ begin
  create type public.assignment_service_type as enum (
    'TUTORING_GUIDANCE',
    'FEEDBACK_REVIEW',
    'PROOFREADING',
    'CAPSTONE_MENTORSHIP'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_lifecycle_state as enum (
    'INTAKE_IN_PROGRESS',
    'AWAITING_ADMIN_ASSIGNMENT',
    'TUTOR_OFFERED',
    'PENDING_TUTOR_PRICE',
    'ADMIN_PRICING_REVIEW',
    'AWAITING_STUDENT_PAYMENT',
    'IN_PROGRESS',
    'AWAITING_ADMIN_QA',
    'DELIVERED',
    'CANCELLED'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_payment_state as enum (
    'UNPAID',
    'LINK_SENT',
    'PROOF_SUBMITTED',
    'PROOF_REJECTED',
    'VERIFIED',
    'PARTIALLY_REFUNDED',
    'REFUNDED'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_payout_state as enum (
    'NOT_ELIGIBLE',
    'PENDING_ELIGIBILITY',
    'AUTHORIZED',
    'PAID_EXTERNALLY'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_exception_state as enum (
    'NONE',
    'MANUAL_REVIEW_REQUIRED',
    'TUTOR_REASSIGNMENT_REQUIRED',
    'REVISION_REQUESTED',
    'REVISION_IN_PROGRESS',
    'AWAITING_REVISION_QA',
    'DISPUTED'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_qa_status as enum (
    'NOT_STARTED',
    'PENDING',
    'APPROVED',
    'REJECTED'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_file_stage as enum (
    'INTAKE',
    'SANITIZED_DERIVATIVE',
    'PAYMENT_PROOF',
    'SUBMISSION_DRAFT',
    'SUBMISSION_FINAL',
    'REVISION_SUBMISSION'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_file_classification as enum (
    'ORIGINAL_PRIVATE',
    'PAYMENT_RECEIPT_PRIVATE',
    'SANITIZED_PENDING_REVIEW',
    'SANITIZED_APPROVED',
    'QUARANTINED_UNSAFE'
  );
exception when duplicate_object then null; end $$;

-- ── 2. RBAC Sub-Roles on profiles & staff_invites ─────────────────────────
alter table public.profiles
  add column if not exists admin_role text
    check (admin_role is null or admin_role in ('OWNER', 'OPS_MANAGER', 'QA_REVIEWER', 'FINANCE_ADMIN'));

-- Bootstrap the earliest admin as OWNER and any subsequent existing admins as OPS_MANAGER unless already set
with first_admin as (
  select id from public.profiles where role = 'admin' order by created_at asc limit 1
)
update public.profiles
set admin_role = case when id in (select id from first_admin) then 'OWNER' else 'OPS_MANAGER' end
where role = 'admin' and admin_role is null;

alter table public.staff_invites
  add column if not exists admin_role text
    check (admin_role is null or admin_role in ('OWNER', 'OPS_MANAGER', 'QA_REVIEWER', 'FINANCE_ADMIN'))
    default 'OPS_MANAGER';

create or replace function public.current_assignment_role(p_user uuid default auth.uid())
returns text
language sql stable security definer set search_path = public as $$
  select case
    when p_user is null then 'OWNER'
    else coalesce((
      select case
        when p.role = 'admin' then coalesce(p.admin_role, 'OPS_MANAGER')
        when p.role = 'tutor' then 'TUTOR'
        else 'STUDENT'
      end
      from public.profiles p
      where p.id = p_user
    ), 'STUDENT')
  end
$$;

create or replace function public.can_assignment_action(p_role text, p_action text)
returns boolean
language plpgsql immutable as $$
begin
  if p_role = 'OWNER' then
    return true;
  elsif p_role = 'OPS_MANAGER' then
    return p_action in (
      'START_INTAKE', 'FINISH_INTAKE', 'TRIAGE_INTAKE', 'OVERRIDE_BUFFER', 'OVERRIDE_DEADLINE',
      'ASSIGN_TUTOR', 'REASSIGN_TUTOR', 'SET_PRICING_AND_LINK', 'SEND_ZIINA_LINK',
      'VERIFY_PAYMENT', 'REJECT_PAYMENT_PROOF', 'PROMOTE_SANITIZED_FILE', 'QUARANTINE_FILE',
      'SUBMIT_QA_REVIEW', 'APPROVE_QA_AND_DELIVER', 'REQUEST_REVISION', 'CANCEL_ASSIGNMENT',
      'ACKNOWLEDGE_ALERT', 'ASSIGN_ALERT_OWNER', 'RESOLVE_DISPUTE', 'FLAG_DISPUTE'
    );
  elsif p_role = 'QA_REVIEWER' then
    return p_action in (
      'PROMOTE_SANITIZED_FILE', 'QUARANTINE_FILE', 'SUBMIT_QA_REVIEW',
      'APPROVE_QA_AND_DELIVER', 'REQUEST_REVISION', 'ACKNOWLEDGE_ALERT'
    );
  elsif p_role = 'FINANCE_ADMIN' then
    return p_action in (
      'SET_PRICING_AND_LINK', 'SEND_ZIINA_LINK', 'VERIFY_PAYMENT', 'REJECT_PAYMENT_PROOF',
      'RECORD_REFUND', 'AUTHORIZE_PAYOUT', 'MARK_PAID_EXTERNALLY', 'ACKNOWLEDGE_ALERT',
      'FLAG_DISPUTE', 'RESOLVE_DISPUTE'
    );
  elsif p_role = 'TUTOR' then
    return p_action in (
      'TUTOR_ACCEPT_OFFER', 'TUTOR_REJECT_OFFER', 'TUTOR_PROPOSE_PRICE',
      'TUTOR_CONFIRM_PRICE', 'TUTOR_UPLOAD_SUBMISSION', 'TUTOR_START_REVISION'
    );
  elsif p_role = 'STUDENT' then
    return p_action in (
      'START_INTAKE', 'FINISH_INTAKE', 'STUDENT_ACCEPT_QUOTE',
      'STUDENT_UPLOAD_PAYMENT_PROOF', 'STUDENT_REQUEST_REVISION'
    );
  end if;
  return false;
end $$;

-- Prevent staff from self-escalating their own role or admin_role
create or replace function public.guard_profile_role_changes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.role is distinct from old.role or new.admin_role is distinct from old.admin_role) then
    if auth.uid() is not null and public.current_assignment_role(auth.uid()) <> 'OWNER' then
      raise exception 'only_owner_can_change_roles' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_profile_role_changes on public.profiles;
create trigger guard_profile_role_changes
  before update on public.profiles
  for each row execute function public.guard_profile_role_changes();

revoke all on function public.current_assignment_role(uuid) from public;
revoke all on function public.can_assignment_action(text, text) from public;
grant execute on function public.current_assignment_role(uuid) to authenticated, service_role;
grant execute on function public.can_assignment_action(text, text) to authenticated, service_role;

-- ── 3. Extend public.assignments Table ────────────────────────────────────
alter table public.assignments
  add column if not exists a_code text unique,
  add column if not exists assigned_admin_id uuid references public.profiles(id) on delete set null,
  add column if not exists service_type public.assignment_service_type not null default 'TUTORING_GUIDANCE',
  add column if not exists version integer not null default 1,
  add column if not exists lifecycle_state public.assignment_lifecycle_state not null default 'AWAITING_ADMIN_ASSIGNMENT',
  add column if not exists payment_collection_state public.assignment_payment_state not null default 'UNPAID',
  add column if not exists tutor_payout_state public.assignment_payout_state not null default 'NOT_ELIGIBLE',
  add column if not exists exception_state public.assignment_exception_state not null default 'NONE',
  add column if not exists student_deadline timestamptz,
  add column if not exists tutor_deadline timestamptz,
  add column if not exists buffer_hours_snapshot integer not null default 24,
  add column if not exists deadline_version integer not null default 1,
  add column if not exists offer_expires_at timestamptz,
  add column if not exists candidate_tutor_ids uuid[] not null default '{}',
  add column if not exists currency varchar(3) not null default 'GBP',
  add column if not exists quote_version integer not null default 1,
  add column if not exists tutor_price_proposed numeric(12,2),
  add column if not exists tutor_price_confirmed_at timestamptz,
  add column if not exists tutor_cost_agreed numeric(12,2),
  add column if not exists student_price_final numeric(12,2),
  add column if not exists ziina_payment_url text,
  add column if not exists student_notes text,
  add column if not exists ai_sanitized_brief text,
  add column if not exists ai_qa_report jsonb,
  add column if not exists qa_status public.assignment_qa_status not null default 'NOT_STARTED',
  add column if not exists first_pass_qa_approved boolean,
  add column if not exists admin_handling_seconds integer not null default 0,
  add column if not exists intake_Whatsapp_binding_open boolean not null default false,
  add column if not exists legacy_migrated boolean not null default false;

-- Backfill existing assignments compatibly without inventing fake payment or QA approvals
update public.assignments
set
  a_code = coalesce(a_code, 'A-' || (1000 + ref)::text),
  service_type = case when kind = 'capstone' then 'CAPSTONE_MENTORSHIP'::public.assignment_service_type else 'TUTORING_GUIDANCE'::public.assignment_service_type end,
  student_deadline = coalesce(student_deadline, due_at),
  tutor_deadline = coalesce(tutor_deadline, case when due_at is not null then due_at - interval '24 hours' else null end),
  student_notes = coalesce(student_notes, details),
  ai_sanitized_brief = coalesce(ai_sanitized_brief, ai_summary),
  lifecycle_state = case status
    when 'requested' then 'AWAITING_ADMIN_ASSIGNMENT'::public.assignment_lifecycle_state
    when 'assigned' then 'TUTOR_OFFERED'::public.assignment_lifecycle_state
    when 'in_progress' then 'IN_PROGRESS'::public.assignment_lifecycle_state
    when 'delivered' then 'DELIVERED'::public.assignment_lifecycle_state
    when 'cancelled' then 'CANCELLED'::public.assignment_lifecycle_state
  end,
  legacy_migrated = true
where a_code is null;

alter table public.assignments alter column a_code set not null;

-- ── 4. Private Financials Table (isolated from student reads) ─────────────
create table if not exists public.assignment_financials (
  assignment_id            uuid primary key references public.assignments(id) on delete cascade,
  currency                 varchar(3) not null default 'GBP',
  quote_version            integer not null default 1,
  tutor_price_proposed     numeric(12,2),
  tutor_price_confirmed_at timestamptz,
  tutor_cost_agreed        numeric(12,2),
  student_price_final      numeric(12,2),
  gross_margin             numeric(12,2) generated always as (coalesce(student_price_final, 0) - coalesce(tutor_cost_agreed, 0)) stored,
  ziina_payment_url        text,
  updated_at               timestamptz not null default now()
);

-- ── 5. assignment_files (3-Tier Quarantine + Payment Proofs) ──────────────
create table if not exists public.assignment_files (
  id                   uuid primary key default gen_random_uuid(),
  assignment_id        uuid not null references public.assignments(id) on delete cascade,
  version_number       integer not null default 1,
  uploaded_by_role     text not null,
  uploaded_by_id       uuid references public.profiles(id) on delete set null,
  file_stage           public.assignment_file_stage not null,
  classification       public.assignment_file_classification not null,
  storage_key          text not null,
  sha256_hash          text not null,
  safe_file_name       text not null,
  original_file_name   text,
  mime_type            text not null default 'application/octet-stream',
  size_bytes           bigint not null default 0,
  pii_scan_report      jsonb not null default '{}'::jsonb,
  approved_by_admin_id uuid references public.profiles(id) on delete set null,
  approved_at          timestamptz,
  revoked_tutor_ids    uuid[] not null default '{}',
  created_at           timestamptz not null default now()
);

create index if not exists idx_assignment_files_assignment
  on public.assignment_files(assignment_id, file_stage, version_number desc);
create index if not exists idx_assignment_files_sha256
  on public.assignment_files(sha256_hash);

-- ── 6. Financial Tables: assignment_payment_proofs, tutor_payouts, assignment_financial_events ──
create table if not exists public.assignment_payment_proofs (
  id                      uuid primary key default gen_random_uuid(),
  assignment_id           uuid not null references public.assignments(id) on delete cascade,
  file_id                 uuid not null references public.assignment_files(id) on delete cascade,
  sha256_hash             text not null,
  submitted_by_student_id uuid references public.profiles(id) on delete set null,
  quote_version           integer not null default 1,
  expected_amount         numeric(12,2) not null,
  currency                varchar(3) not null default 'GBP',
  ziina_reference         text,
  ocr_report              jsonb not null default '{}'::jsonb,
  duplicate_of_proof_id   uuid references public.assignment_payment_proofs(id) on delete set null,
  status                  text not null default 'PENDING_REVIEW'
    check (status in ('PENDING_REVIEW', 'VERIFIED', 'REJECTED')),
  verified_by_admin_id    uuid references public.profiles(id) on delete set null,
  verified_at             timestamptz,
  rejection_reason        text,
  admin_notes             text,
  created_at              timestamptz not null default now()
);

create index if not exists idx_assignment_payment_proofs_sha256
  on public.assignment_payment_proofs(sha256_hash);
create index if not exists idx_assignment_payment_proofs_assignment
  on public.assignment_payment_proofs(assignment_id, created_at desc);

create table if not exists public.tutor_payouts (
  id                          uuid primary key default gen_random_uuid(),
  assignment_id               uuid not null unique references public.assignments(id) on delete cascade,
  tutor_id                    uuid not null references public.profiles(id) on delete restrict,
  amount                      numeric(12,2) not null,
  currency                    varchar(3) not null default 'GBP',
  status                      text not null default 'PENDING_ELIGIBILITY'
    check (status in ('PENDING_ELIGIBILITY', 'AUTHORIZED', 'PAID_EXTERNALLY')),
  authorized_by               uuid references public.profiles(id) on delete set null,
  authorized_at               timestamptz,
  paid_at                     timestamptz,
  external_transfer_reference text,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

create index if not exists idx_tutor_payouts_tutor
  on public.tutor_payouts(tutor_id, status);

create table if not exists public.assignment_financial_events (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  event_type    text not null,
  actor_id      uuid references public.profiles(id) on delete set null,
  actor_role    text not null,
  amount        numeric(12,2),
  currency      varchar(3),
  quote_version integer,
  reference     text,
  payload       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create index if not exists idx_assignment_financial_events_assignment
  on public.assignment_financial_events(assignment_id, created_at desc);

-- Prevent updates or deletes on the immutable financial ledger
create or replace function public.prevent_immutable_ledger_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'immutable_ledger_cannot_be_modified' using errcode = '42501';
end $$;

drop trigger if exists immutable_assignment_financial_events on public.assignment_financial_events;
create trigger immutable_assignment_financial_events
  before update or delete on public.assignment_financial_events
  for each row execute function public.prevent_immutable_ledger_mutation();

-- ── 7. Transactional Outbox & 3-Tier Alerts ───────────────────────────────
create table if not exists public.assignment_outbox_messages (
  id                  uuid primary key default gen_random_uuid(),
  assignment_id       uuid not null references public.assignments(id) on delete cascade,
  message_type        text not null,
  deadline_version    integer not null default 1,
  business_key        text not null unique,
  recipient_role      text not null default 'tutor' check (recipient_role in ('tutor', 'student', 'admin')),
  recipient_id        uuid references public.profiles(id) on delete set null,
  status              text not null default 'PENDING'
    check (status in ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'UNKNOWN', 'SKIPPED')),
  lease_expires_at    timestamptz,
  provider_message_id text,
  retry_count         integer not null default 0,
  last_error          text,
  payload             jsonb not null default '{}'::jsonb,
  scheduled_for       timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  unique (assignment_id, message_type, deadline_version)
);

create index if not exists idx_assignment_outbox_due
  on public.assignment_outbox_messages(status, scheduled_for)
  where status in ('PENDING', 'PROCESSING');

create table if not exists public.assignment_alerts (
  id                   uuid primary key default gen_random_uuid(),
  assignment_id        uuid not null references public.assignments(id) on delete cascade,
  severity             text not null check (severity in ('CRITICAL', 'HIGH', 'INFO')),
  alert_type           text not null,
  dedup_key            text not null unique,
  status               text not null default 'OPEN'
    check (status in ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'ESCALATED')),
  assigned_to_admin_id uuid references public.profiles(id) on delete set null,
  acknowledged_by      uuid references public.profiles(id) on delete set null,
  acknowledged_at      timestamptz,
  escalate_at          timestamptz,
  payload              jsonb not null default '{}'::jsonb,
  created_at           timestamptz not null default now()
);

create index if not exists idx_assignment_alerts_open
  on public.assignment_alerts(status, severity, created_at desc);

-- ── 8. Immutable Audit Logs & Idempotency Store ───────────────────────────
create table if not exists public.assignment_audit_logs (
  id              bigint generated always as identity primary key,
  assignment_id   uuid not null references public.assignments(id) on delete cascade,
  event           text not null,
  from_state      text,
  to_state        text,
  actor_id        uuid references public.profiles(id) on delete set null,
  actor_role      text,
  version         integer,
  idempotency_key text,
  detail          jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists idx_assignment_audit_logs_assignment
  on public.assignment_audit_logs(assignment_id, created_at desc);

create table if not exists public.assignment_idempotency_keys (
  idempotency_key text primary key,
  assignment_id   uuid not null references public.assignments(id) on delete cascade,
  action          text not null,
  response        jsonb not null,
  created_at      timestamptz not null default now()
);

-- ── 9. Authoritative Lifecycle Sync & Hard Gate Trigger on assignments ────
create or replace function public.enforce_assignment_invariants()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.a_code is null then
      new.a_code := 'A-' || (1000 + new.ref)::text;
    end if;
    if new.student_deadline is null and new.due_at is not null then
      new.student_deadline := new.due_at;
    end if;
    if new.student_deadline is not null and new.tutor_deadline is null then
      new.tutor_deadline := new.student_deadline - make_interval(hours => coalesce(new.buffer_hours_snapshot, 24));
    end if;
    if new.student_notes is null and new.details is not null then
      new.student_notes := new.details;
    end if;
  end if;

  -- Keep due_at and student_deadline synchronized
  if tg_op = 'UPDATE' then
    if new.student_deadline is distinct from old.student_deadline and new.student_deadline is not null then
      new.due_at := new.student_deadline;
    elsif new.due_at is distinct from old.due_at and new.due_at is not null then
      new.student_deadline := new.due_at;
    end if;
  end if;

  -- If someone updates legacy `status` directly without changing lifecycle_state, map it through lifecycle_state
  if tg_op = 'UPDATE' and new.status is distinct from old.status and new.lifecycle_state is not distinct from old.lifecycle_state then
    new.lifecycle_state := case new.status
      when 'requested' then 'AWAITING_ADMIN_ASSIGNMENT'::public.assignment_lifecycle_state
      when 'assigned' then 'TUTOR_OFFERED'::public.assignment_lifecycle_state
      when 'in_progress' then 'IN_PROGRESS'::public.assignment_lifecycle_state
      when 'delivered' then 'DELIVERED'::public.assignment_lifecycle_state
      when 'cancelled' then 'CANCELLED'::public.assignment_lifecycle_state
    end;
  end if;

  -- HARD GATE 1: Screenshot Payment Verification Gate
  -- Cannot enter IN_PROGRESS unless payment_collection_state = 'VERIFIED' backed by an Admin-verified proof
  if new.lifecycle_state = 'IN_PROGRESS' and not coalesce(new.legacy_migrated, false) then
    if new.payment_collection_state <> 'VERIFIED' then
      raise exception 'payment_verification_required_before_in_progress' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.assignment_payment_proofs p
      where p.assignment_id = new.id
        and p.status = 'VERIFIED'
        and p.verified_by_admin_id is not null
        and p.quote_version = new.quote_version
    ) then
      raise exception 'admin_verified_payment_proof_required' using errcode = '42501';
    end if;
  end if;

  -- HARD GATE 2: QA Approval & Final Submission Gate
  -- Cannot enter DELIVERED unless qa_status = 'APPROVED' and a valid final submission file exists
  if new.lifecycle_state = 'DELIVERED' and not coalesce(new.legacy_migrated, false) then
    if new.qa_status <> 'APPROVED' then
      raise exception 'qa_approval_required_before_delivery' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.assignment_files f
      where f.assignment_id = new.id
        and f.file_stage in ('SUBMISSION_FINAL', 'REVISION_SUBMISSION')
    ) then
      raise exception 'final_submission_file_required_before_delivery' using errcode = '42501';
    end if;
  end if;

  -- HARD GATE 3: Disputed exception blocks payout authorization / external payment
  if new.exception_state = 'DISPUTED' and new.tutor_payout_state in ('AUTHORIZED', 'PAID_EXTERNALLY') then
    if tg_op = 'INSERT' or old.tutor_payout_state not in ('AUTHORIZED', 'PAID_EXTERNALLY') then
      raise exception 'disputed_assignment_blocks_tutor_payout' using errcode = '42501';
    end if;
  end if;

  -- Authoritatively derive legacy `status` from `lifecycle_state`
  new.status := case new.lifecycle_state
    when 'INTAKE_IN_PROGRESS' then 'requested'::public.assignment_status
    when 'AWAITING_ADMIN_ASSIGNMENT' then 'requested'::public.assignment_status
    when 'TUTOR_OFFERED' then 'assigned'::public.assignment_status
    when 'PENDING_TUTOR_PRICE' then 'assigned'::public.assignment_status
    when 'ADMIN_PRICING_REVIEW' then 'assigned'::public.assignment_status
    when 'AWAITING_STUDENT_PAYMENT' then 'assigned'::public.assignment_status
    when 'IN_PROGRESS' then 'in_progress'::public.assignment_status
    when 'AWAITING_ADMIN_QA' then 'in_progress'::public.assignment_status
    when 'DELIVERED' then 'delivered'::public.assignment_status
    when 'CANCELLED' then 'cancelled'::public.assignment_status
  end;

  return new;
end $$;

drop trigger if exists aaa_enforce_assignment_invariants on public.assignments;
create trigger aaa_enforce_assignment_invariants
  before insert or update on public.assignments
  for each row execute function public.enforce_assignment_invariants();

-- Students may write their own request row (RLS), but never its payment, payout, QA or price fields.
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
       or new.tutor_price_proposed is not null or new.tutor_price_confirmed_at is not null
       or new.tutor_cost_agreed is not null or new.student_price_final is not null
       or new.ziina_payment_url is not null then
      raise exception 'protected_assignment_fields' using errcode = '42501';
    end if;
  elsif (new.payment_collection_state, new.tutor_payout_state, new.exception_state, new.qa_status,
         new.legacy_migrated, new.first_pass_qa_approved, new.quote_version, new.tutor_price_proposed,
         new.tutor_price_confirmed_at, new.tutor_cost_agreed, new.student_price_final, new.ziina_payment_url)
        is distinct from
        (old.payment_collection_state, old.tutor_payout_state, old.exception_state, old.qa_status,
         old.legacy_migrated, old.first_pass_qa_approved, old.quote_version, old.tutor_price_proposed,
         old.tutor_price_confirmed_at, old.tutor_cost_agreed, old.student_price_final, old.ziina_payment_url) then
    raise exception 'protected_assignment_fields' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists aab_guard_assignment_student_writes on public.assignments;
create trigger aab_guard_assignment_student_writes
  before insert or update on public.assignments
  for each row execute function public.guard_assignment_student_writes();

-- Sync private financials table after insert/update
create or replace function public.sync_assignment_financials()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.assignment_financials (
    assignment_id, currency, quote_version, tutor_price_proposed,
    tutor_price_confirmed_at, tutor_cost_agreed, student_price_final, ziina_payment_url, updated_at
  )
  values (
    new.id, new.currency, new.quote_version, new.tutor_price_proposed,
    new.tutor_price_confirmed_at, new.tutor_cost_agreed, new.student_price_final, new.ziina_payment_url, now()
  )
  on conflict (assignment_id) do update set
    currency = excluded.currency,
    quote_version = excluded.quote_version,
    tutor_price_proposed = excluded.tutor_price_proposed,
    tutor_price_confirmed_at = excluded.tutor_price_confirmed_at,
    tutor_cost_agreed = excluded.tutor_cost_agreed,
    student_price_final = excluded.student_price_final,
    ziina_payment_url = excluded.ziina_payment_url,
    updated_at = now();
  return new;
end $$;

drop trigger if exists zzz_sync_assignment_financials on public.assignments;
create trigger zzz_sync_assignment_financials
  after insert or update on public.assignments
  for each row execute function public.sync_assignment_financials();

-- ── 10. Centralized Transactional RPC: public.transition_assignment ───────
create or replace function public.transition_assignment(
  p_assignment_id    uuid,
  p_expected_version integer,
  p_action           text,
  p_actor_id         uuid default auth.uid(),
  p_actor_role       text default null,
  p_idempotency_key  text default null,
  p_payload          jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_cached       jsonb;
  v_a            public.assignments;
  v_role         text;
  v_from_state   text;
  v_new_version  integer;
  v_proof_id     uuid;
  v_dup_proof_id uuid;
  v_file_id      uuid;
  v_hash         text;
  v_amount       numeric(12,2);
  v_curr         varchar(3);
  v_ziina_url    text;
  v_ziina_ref    text;
  v_tutor_id     uuid;
  v_buffer       integer;
  v_stu_deadline timestamptz;
  v_tut_deadline timestamptz;
  v_resp         jsonb;
begin
  -- 1. Idempotency check
  if p_idempotency_key is not null and btrim(p_idempotency_key) <> '' then
    select response into v_cached
    from public.assignment_idempotency_keys
    where idempotency_key = p_idempotency_key;
    if found then
      return v_cached || jsonb_build_object('idempotent_replay', true);
    end if;
  end if;

  -- 2. Lock assignment row with SELECT ... FOR UPDATE
  select * into v_a
  from public.assignments
  where id = p_assignment_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  -- Verify optimistic concurrency version
  if p_expected_version is not null and v_a.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'error', 'version_conflict',
      'expected_version', p_expected_version,
      'current_version', v_a.version,
      'lifecycle_state', v_a.lifecycle_state
    );
  end if;

  -- 3. Resolve and verify actorRole permission
  if auth.uid() is not null then
    v_role := public.current_assignment_role(auth.uid());
  else
    v_role := coalesce(p_actor_role, public.current_assignment_role(p_actor_id), 'OWNER');
  end if;

  if not public.can_assignment_action(v_role, p_action) then
    insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
    values (
      v_a.id, 'CRITICAL', 'UNAUTHORIZED_ACTION_ATTEMPT',
      'unauth:' || v_a.id::text || ':' || p_action || ':' || coalesce(p_actor_id::text, 'anon') || ':' || v_a.version::text,
      jsonb_build_object('action', p_action, 'actor_id', p_actor_id, 'actor_role', v_role)
    )
    on conflict (dedup_key) do nothing;
    return jsonb_build_object('ok', false, 'error', 'forbidden_role', 'role', v_role, 'action', p_action);
  end if;

  -- Verify Tutor/Student ownership when acting as TUTOR or STUDENT
  if v_role = 'TUTOR' then
    if p_action = 'TUTOR_ACCEPT_OFFER' then
      if v_a.tutor_id is not null and v_a.tutor_id <> p_actor_id and not (p_actor_id = any(v_a.candidate_tutor_ids)) then
        return jsonb_build_object('ok', false, 'error', 'not_assigned_tutor');
      end if;
    elsif v_a.tutor_id is distinct from p_actor_id then
      return jsonb_build_object('ok', false, 'error', 'not_assigned_tutor');
    end if;
  elsif v_role = 'STUDENT' and v_a.student_id is distinct from p_actor_id then
    return jsonb_build_object('ok', false, 'error', 'not_assignment_student');
  end if;

  v_from_state := v_a.lifecycle_state::text;
  v_new_version := v_a.version + 1;

  -- 4. Execute Action & Enforce Cross-Dimensional Guards
  case p_action

    when 'FINISH_INTAKE', 'TRIAGE_INTAKE' then
      v_buffer := coalesce((p_payload->>'buffer_hours')::integer, v_a.buffer_hours_snapshot, 24);
      v_stu_deadline := coalesce((p_payload->>'student_deadline')::timestamptz, v_a.student_deadline);
      v_tut_deadline := case when v_stu_deadline is not null then v_stu_deadline - make_interval(hours => v_buffer) else null end;

      update public.assignments set
        lifecycle_state = 'AWAITING_ADMIN_ASSIGNMENT',
        buffer_hours_snapshot = v_buffer,
        student_deadline = v_stu_deadline,
        tutor_deadline = v_tut_deadline,
        intake_whatsapp_binding_open = false,
        ai_sanitized_brief = coalesce(p_payload->>'ai_sanitized_brief', ai_sanitized_brief),
        exception_state = case
          when v_tut_deadline is not null and v_tut_deadline <= now() + interval '12 hours' then 'MANUAL_REVIEW_REQUIRED'::public.assignment_exception_state
          else exception_state
        end,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      if v_tut_deadline is not null and v_tut_deadline <= now() + interval '12 hours' then
        insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
        values (
          v_a.id, 'HIGH', 'SHORT_TUTOR_DEADLINE_BUFFER',
          'short_buffer:' || v_a.id::text || ':' || v_a.deadline_version::text,
          jsonb_build_object('tutor_deadline', v_tut_deadline, 'student_deadline', v_stu_deadline, 'buffer_hours', v_buffer)
        )
        on conflict (dedup_key) do nothing;
      end if;

    when 'OVERRIDE_DEADLINE', 'OVERRIDE_BUFFER' then
      v_buffer := coalesce((p_payload->>'buffer_hours')::integer, v_a.buffer_hours_snapshot, 24);
      v_stu_deadline := coalesce((p_payload->>'student_deadline')::timestamptz, v_a.student_deadline);
      v_tut_deadline := coalesce((p_payload->>'tutor_deadline')::timestamptz, case when v_stu_deadline is not null then v_stu_deadline - make_interval(hours => v_buffer) else v_a.tutor_deadline end);

      update public.assignments set
        student_deadline = v_stu_deadline,
        tutor_deadline = v_tut_deadline,
        buffer_hours_snapshot = v_buffer,
        deadline_version = deadline_version + 1,
        exception_state = case
          when exception_state = 'MANUAL_REVIEW_REQUIRED' and (v_tut_deadline is null or v_tut_deadline > now() + interval '12 hours') then 'NONE'::public.assignment_exception_state
          else exception_state
        end,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      -- Cancel stale pending reminders from prior deadline_version
      update public.assignment_outbox_messages
      set status = 'SKIPPED', last_error = 'superseded_by_deadline_version_' || v_a.deadline_version::text
      where assignment_id = v_a.id and deadline_version < v_a.deadline_version and status = 'PENDING';

    when 'PROMOTE_SANITIZED_FILE' then
      v_file_id := (p_payload->>'file_id')::uuid;
      update public.assignment_files set
        classification = 'SANITIZED_APPROVED',
        approved_by_admin_id = p_actor_id,
        approved_at = now()
      where id = v_file_id and assignment_id = v_a.id;
      if not found then
        return jsonb_build_object('ok', false, 'error', 'file_not_found');
      end if;
      update public.assignments set version = v_new_version where id = v_a.id returning * into v_a;

    when 'QUARANTINE_FILE' then
      v_file_id := (p_payload->>'file_id')::uuid;
      update public.assignment_files set
        classification = 'QUARANTINED_UNSAFE',
        approved_by_admin_id = p_actor_id,
        approved_at = now()
      where id = v_file_id and assignment_id = v_a.id;
      update public.assignments set version = v_new_version where id = v_a.id returning * into v_a;

    when 'ASSIGN_TUTOR', 'REASSIGN_TUTOR' then
      -- Guard: if any intake files exist, cannot dispatch files to tutor unless at least one SANITIZED_APPROVED file exists (or no intake files were uploaded)
      if exists (select 1 from public.assignment_files where assignment_id = v_a.id and file_stage = 'INTAKE')
         and not exists (select 1 from public.assignment_files where assignment_id = v_a.id and classification = 'SANITIZED_APPROVED') then
        return jsonb_build_object('ok', false, 'error', 'sanitized_approved_file_required');
      end if;

      v_tutor_id := (p_payload->>'tutor_id')::uuid;
      if v_tutor_id is null then
        return jsonb_build_object('ok', false, 'error', 'tutor_id_required');
      end if;

      -- If reassigning away from a previous tutor, revoke previous tutor's access & buttons
      if v_a.tutor_id is not null and v_a.tutor_id <> v_tutor_id then
        update public.assignment_files
        set revoked_tutor_ids = array_append(revoked_tutor_ids, v_a.tutor_id)
        where assignment_id = v_a.id and not (v_a.tutor_id = any(revoked_tutor_ids));
        update public.wa_questions
        set expires_at = now() - interval '1 second'
        where session_id = v_a.id and party = 'tutor' and answered_at is null;
      end if;

      update public.assignments set
        tutor_id = v_tutor_id,
        candidate_tutor_ids = coalesce(
          array(select jsonb_array_elements_text(p_payload->'candidate_tutor_ids')::uuid),
          array[v_tutor_id]
        ),
        lifecycle_state = case
          when v_a.payment_collection_state = 'VERIFIED' then 'IN_PROGRESS'::public.assignment_lifecycle_state
          else 'TUTOR_OFFERED'::public.assignment_lifecycle_state
        end,
        exception_state = 'NONE',
        offer_expires_at = coalesce((p_payload->>'offer_expires_at')::timestamptz, now() + interval '2 hours'),
        sent_to_tutor_at = now(),
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

    when 'TUTOR_ACCEPT_OFFER' then
      if v_a.lifecycle_state <> 'TUTOR_OFFERED' then
        return jsonb_build_object('ok', false, 'error', 'offer_not_open', 'lifecycle_state', v_a.lifecycle_state);
      end if;
      if v_a.offer_expires_at is not null and now() > v_a.offer_expires_at then
        return jsonb_build_object('ok', false, 'error', 'offer_expired');
      end if;

      update public.assignments set
        tutor_id = p_actor_id,
        lifecycle_state = 'PENDING_TUTOR_PRICE',
        offer_expires_at = null,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

    when 'TUTOR_REJECT_OFFER', 'EXPIRE_TUTOR_OFFER' then
      if v_a.tutor_id is not null then
        update public.assignment_files
        set revoked_tutor_ids = array_append(revoked_tutor_ids, v_a.tutor_id)
        where assignment_id = v_a.id and not (v_a.tutor_id = any(revoked_tutor_ids));
      end if;
      update public.wa_questions
      set expires_at = now() - interval '1 second'
      where session_id = v_a.id and party = 'tutor' and answered_at is null;

      update public.assignments set
        tutor_id = null,
        candidate_tutor_ids = '{}',
        lifecycle_state = 'AWAITING_ADMIN_ASSIGNMENT',
        exception_state = 'TUTOR_REASSIGNMENT_REQUIRED',
        offer_expires_at = null,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
      values (
        v_a.id, 'HIGH', 'TUTOR_REASSIGNMENT_REQUIRED',
        'reassign:' || v_a.id::text || ':' || v_new_version::text,
        jsonb_build_object('reason', p_action, 'previous_tutor_id', p_actor_id)
      )
      on conflict (dedup_key) do nothing;

    when 'TUTOR_PROPOSE_PRICE' then
      v_amount := (p_payload->>'tutor_price_proposed')::numeric(12,2);
      v_curr := upper(coalesce(p_payload->>'currency', v_a.currency, 'GBP'));
      if v_amount is null or v_amount <= 0 then
        return jsonb_build_object('ok', false, 'error', 'invalid_price');
      end if;

      update public.assignments set
        tutor_price_proposed = v_amount,
        currency = v_curr,
        lifecycle_state = 'PENDING_TUTOR_PRICE',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, payload)
      values (v_a.id, 'TUTOR_PRICE_PROPOSED', p_actor_id, v_role, v_amount, v_curr, v_a.quote_version, p_payload);

    when 'TUTOR_CONFIRM_PRICE' then
      v_amount := coalesce((p_payload->>'tutor_price_proposed')::numeric(12,2), v_a.tutor_price_proposed);
      v_curr := upper(coalesce(p_payload->>'currency', v_a.currency, 'GBP'));
      if v_amount is null or v_amount <= 0 then
        return jsonb_build_object('ok', false, 'error', 'tutor_price_required');
      end if;

      update public.assignments set
        tutor_price_proposed = v_amount,
        tutor_price_confirmed_at = now(),
        currency = v_curr,
        lifecycle_state = 'ADMIN_PRICING_REVIEW',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, payload)
      values (v_a.id, 'TUTOR_PRICE_CONFIRMED', p_actor_id, v_role, v_amount, v_curr, v_a.quote_version, p_payload);

      insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
      values (
        v_a.id, 'INFO', 'TUTOR_PRICE_PROPOSED',
        'price_proposed:' || v_a.id::text || ':' || v_new_version::text,
        jsonb_build_object('tutor_price_proposed', v_amount, 'currency', v_curr)
      )
      on conflict (dedup_key) do nothing;

    when 'SET_PRICING_AND_LINK', 'SEND_ZIINA_LINK' then
      v_amount := coalesce((p_payload->>'student_price_final')::numeric(12,2), v_a.student_price_final);
      v_curr := upper(coalesce(p_payload->>'currency', v_a.currency, 'GBP'));
      v_ziina_url := coalesce(nullif(btrim(p_payload->>'ziina_payment_url'), ''), v_a.ziina_payment_url);
      if v_amount is null or v_amount <= 0 or v_ziina_url is null then
        return jsonb_build_object('ok', false, 'error', 'student_price_and_ziina_url_required');
      end if;

      update public.assignments set
        tutor_cost_agreed = coalesce((p_payload->>'tutor_cost_agreed')::numeric(12,2), v_a.tutor_cost_agreed, v_a.tutor_price_proposed),
        student_price_final = v_amount,
        currency = v_curr,
        ziina_payment_url = v_ziina_url,
        quote_version = case when v_a.student_price_final is distinct from v_amount then v_a.quote_version + 1 else v_a.quote_version end,
        lifecycle_state = 'AWAITING_STUDENT_PAYMENT',
        payment_collection_state = 'LINK_SENT',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, reference, payload)
      values (v_a.id, 'ZIINA_LINK_DISPATCHED', p_actor_id, v_role, v_amount, v_curr, v_a.quote_version, v_ziina_url, p_payload);

    when 'STUDENT_UPLOAD_PAYMENT_PROOF' then
      -- SAFEGUARD 1: Student uploading a screenshot NEVER moves lifecycle_state to IN_PROGRESS!
      -- It only moves payment_collection_state to PROOF_SUBMITTED and checks for duplicate SHA-256 hashes.
      v_hash := nullif(btrim(p_payload->>'sha256_hash'), '');
      if v_hash is null then
        return jsonb_build_object('ok', false, 'error', 'sha256_hash_required');
      end if;

      -- SAFEGUARD 2: Duplicate Screenshot Detection across all assignments
      select id into v_dup_proof_id
      from public.assignment_payment_proofs
      where sha256_hash = v_hash
      order by created_at asc
      limit 1;

      v_file_id := (p_payload->>'file_id')::uuid;
      if v_file_id is null then
        insert into public.assignment_files (
          assignment_id, version_number, uploaded_by_role, uploaded_by_id,
          file_stage, classification, storage_key, sha256_hash, safe_file_name,
          original_file_name, mime_type, size_bytes
        ) values (
          v_a.id, v_new_version, 'STUDENT', v_a.student_id,
          'PAYMENT_PROOF', 'PAYMENT_RECEIPT_PRIVATE',
          coalesce(p_payload->>'storage_key', 'receipt:' || v_hash),
          v_hash,
          v_a.a_code || '_Receipt_v' || v_new_version::text || '.png',
          p_payload->>'original_file_name',
          coalesce(p_payload->>'mime_type', 'image/png'),
          coalesce((p_payload->>'size_bytes')::bigint, 0)
        ) returning id into v_file_id;
      end if;

      insert into public.assignment_payment_proofs (
        assignment_id, file_id, sha256_hash, submitted_by_student_id,
        quote_version, expected_amount, currency, ocr_report, duplicate_of_proof_id, status
      ) values (
        v_a.id, v_file_id, v_hash, v_a.student_id,
        v_a.quote_version, coalesce(v_a.student_price_final, 0), v_a.currency,
        coalesce(p_payload->'ocr_report', '{}'::jsonb), v_dup_proof_id, 'PENDING_REVIEW'
      ) returning id into v_proof_id;

      if v_dup_proof_id is not null then
        insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
        values (
          v_a.id, 'CRITICAL', 'DUPLICATE_PAYMENT_SCREENSHOT',
          'dup_hash:' || v_a.id::text || ':' || v_hash,
          jsonb_build_object('sha256_hash', v_hash, 'duplicate_of_proof_id', v_dup_proof_id, 'proof_id', v_proof_id)
        )
        on conflict (dedup_key) do nothing;
      end if;

      insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
      values (
        v_a.id, 'HIGH', 'PAYMENT_SCREENSHOT_AWAITING_VERIFICATION',
        'proof_review:' || v_proof_id::text,
        jsonb_build_object('proof_id', v_proof_id, 'expected_amount', v_a.student_price_final, 'currency', v_a.currency, 'duplicate_detected', v_dup_proof_id is not null)
      )
      on conflict (dedup_key) do nothing;

      update public.assignments set
        payment_collection_state = 'PROOF_SUBMITTED',
        lifecycle_state = 'AWAITING_STUDENT_PAYMENT',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, reference, payload)
      values (v_a.id, 'PAYMENT_SCREENSHOT_SUBMITTED', p_actor_id, v_role, v_a.student_price_final, v_a.currency, v_a.quote_version, v_proof_id::text, p_payload);

    when 'VERIFY_PAYMENT' then
      -- Hard gate: Only OWNER / FINANCE_ADMIN / OPS_MANAGER can verify payment
      v_proof_id := (p_payload->>'proof_id')::uuid;
      v_ziina_ref := nullif(btrim(p_payload->>'ziina_reference'), '');
      if v_proof_id is null then
        select id into v_proof_id
        from public.assignment_payment_proofs
        where assignment_id = v_a.id and status = 'PENDING_REVIEW'
        order by created_at desc limit 1;
      end if;

      if v_proof_id is null then
        return jsonb_build_object('ok', false, 'error', 'payment_proof_required_for_verification');
      end if;

      update public.assignment_payment_proofs set
        status = 'VERIFIED',
        verified_by_admin_id = p_actor_id,
        verified_at = now(),
        ziina_reference = coalesce(v_ziina_ref, ziina_reference),
        admin_notes = coalesce(p_payload->>'admin_notes', admin_notes)
      where id = v_proof_id and assignment_id = v_a.id
        and quote_version = v_a.quote_version;

      if not found then
        return jsonb_build_object('ok', false, 'error', 'proof_quote_version_mismatch_or_not_found');
      end if;

      update public.assignment_alerts
      set status = 'RESOLVED', acknowledged_by = p_actor_id, acknowledged_at = now()
      where assignment_id = v_a.id and alert_type = 'PAYMENT_SCREENSHOT_AWAITING_VERIFICATION' and status in ('OPEN', 'ACKNOWLEDGED');

      update public.assignments set
        payment_collection_state = 'VERIFIED',
        lifecycle_state = 'IN_PROGRESS',
        legacy_migrated = false,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, reference, payload)
      values (v_a.id, 'PAYMENT_VERIFIED_BY_ADMIN', p_actor_id, v_role, v_a.student_price_final, v_a.currency, v_a.quote_version, coalesce(v_ziina_ref, v_proof_id::text), p_payload);

    when 'REJECT_PAYMENT_PROOF' then
      v_proof_id := (p_payload->>'proof_id')::uuid;
      if v_proof_id is null then
        select id into v_proof_id
        from public.assignment_payment_proofs
        where assignment_id = v_a.id and status = 'PENDING_REVIEW'
        order by created_at desc limit 1;
      end if;

      if v_proof_id is not null then
        update public.assignment_payment_proofs set
          status = 'REJECTED',
          verified_by_admin_id = p_actor_id,
          verified_at = now(),
          rejection_reason = coalesce(p_payload->>'rejection_reason', 'Receipt unclear or not received in Ziina')
        where id = v_proof_id and assignment_id = v_a.id;
      end if;

      update public.assignments set
        payment_collection_state = 'PROOF_REJECTED',
        lifecycle_state = 'AWAITING_STUDENT_PAYMENT',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, reference, payload)
      values (v_a.id, 'PAYMENT_PROOF_REJECTED', p_actor_id, v_role, v_a.student_price_final, v_a.currency, v_a.quote_version, v_proof_id::text, p_payload);

    when 'TUTOR_UPLOAD_SUBMISSION' then
      if v_a.lifecycle_state not in ('IN_PROGRESS', 'AWAITING_ADMIN_QA') then
        return jsonb_build_object('ok', false, 'error', 'assignment_not_in_progress');
      end if;

      v_file_id := (p_payload->>'file_id')::uuid;
      if v_file_id is null then
        insert into public.assignment_files (
          assignment_id, version_number, uploaded_by_role, uploaded_by_id,
          file_stage, classification, storage_key, sha256_hash, safe_file_name,
          original_file_name, mime_type, size_bytes
        ) values (
          v_a.id, v_new_version, 'TUTOR', p_actor_id,
          case when v_a.exception_state in ('REVISION_REQUESTED', 'REVISION_IN_PROGRESS') then 'REVISION_SUBMISSION'::public.assignment_file_stage else 'SUBMISSION_FINAL'::public.assignment_file_stage end,
          'SANITIZED_PENDING_REVIEW',
          coalesce(p_payload->>'storage_key', 'submission:' || v_new_version::text),
          coalesce(p_payload->>'sha256_hash', encode(digest(v_a.id::text || ':' || v_new_version::text, 'sha256'), 'hex')),
          v_a.a_code || '_Deliverable_v' || v_new_version::text || '.pdf',
          p_payload->>'original_file_name',
          coalesce(p_payload->>'mime_type', 'application/pdf'),
          coalesce((p_payload->>'size_bytes')::bigint, 0)
        ) returning id into v_file_id;
      end if;

      update public.assignments set
        lifecycle_state = 'AWAITING_ADMIN_QA',
        qa_status = 'PENDING',
        ai_qa_report = coalesce(p_payload->'ai_qa_report', ai_qa_report),
        exception_state = case
          when v_a.exception_state in ('REVISION_REQUESTED', 'REVISION_IN_PROGRESS') then 'AWAITING_REVISION_QA'::public.assignment_exception_state
          else v_a.exception_state
        end,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

    when 'REQUEST_REVISION', 'STUDENT_REQUEST_REVISION' then
      update public.assignments set
        lifecycle_state = 'IN_PROGRESS',
        qa_status = 'REJECTED',
        first_pass_qa_approved = coalesce(first_pass_qa_approved, false),
        exception_state = 'REVISION_REQUESTED',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
      values (
        v_a.id, 'HIGH', 'REVISION_REQUESTED',
        'revision_req:' || v_a.id::text || ':' || v_new_version::text,
        jsonb_build_object('reason', p_payload->>'reason', 'actor_role', v_role)
      )
      on conflict (dedup_key) do nothing;

    when 'TUTOR_START_REVISION' then
      update public.assignments set
        lifecycle_state = 'IN_PROGRESS',
        exception_state = 'REVISION_IN_PROGRESS',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

    when 'APPROVE_QA_AND_DELIVER' then
      if v_role not in ('OWNER', 'QA_REVIEWER', 'OPS_MANAGER') then
        return jsonb_build_object('ok', false, 'error', 'qa_role_required');
      end if;
      if not exists (
        select 1 from public.assignment_files f
        where f.assignment_id = v_a.id
          and f.file_stage in ('SUBMISSION_FINAL', 'REVISION_SUBMISSION')
      ) then
        return jsonb_build_object('ok', false, 'error', 'final_submission_file_required');
      end if;

      update public.assignments set
        qa_status = 'APPROVED',
        first_pass_qa_approved = coalesce(first_pass_qa_approved, true),
        lifecycle_state = 'DELIVERED',
        tutor_payout_state = case when exception_state = 'DISPUTED' then tutor_payout_state else 'PENDING_ELIGIBILITY'::public.assignment_payout_state end,
        exception_state = case when exception_state in ('REVISION_REQUESTED', 'REVISION_IN_PROGRESS', 'AWAITING_REVISION_QA') then 'NONE'::public.assignment_exception_state else exception_state end,
        delivered_at = coalesce(delivered_at, now()),
        legacy_migrated = false,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      if v_a.tutor_id is not null and v_a.exception_state <> 'DISPUTED' then
        insert into public.tutor_payouts (assignment_id, tutor_id, amount, currency, status)
        values (v_a.id, v_a.tutor_id, coalesce(v_a.tutor_cost_agreed, v_a.tutor_price_proposed, 0), v_a.currency, 'PENDING_ELIGIBILITY')
        on conflict (assignment_id) do nothing;
      end if;

    when 'AUTHORIZE_PAYOUT' then
      if v_a.exception_state = 'DISPUTED' then
        return jsonb_build_object('ok', false, 'error', 'disputed_assignment_blocks_tutor_payout');
      end if;
      if v_a.lifecycle_state <> 'DELIVERED' then
        return jsonb_build_object('ok', false, 'error', 'delivery_required_before_payout');
      end if;

      update public.assignments set
        tutor_payout_state = 'AUTHORIZED',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      update public.tutor_payouts set
        status = 'AUTHORIZED',
        authorized_by = p_actor_id,
        authorized_at = now(),
        updated_at = now()
      where assignment_id = v_a.id;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, payload)
      values (v_a.id, 'TUTOR_PAYOUT_AUTHORIZED', p_actor_id, v_role, v_a.tutor_cost_agreed, v_a.currency, v_a.quote_version, p_payload);

    when 'MARK_PAID_EXTERNALLY' then
      if v_a.exception_state = 'DISPUTED' then
        return jsonb_build_object('ok', false, 'error', 'disputed_assignment_blocks_tutor_payout');
      end if;
      if nullif(btrim(p_payload->>'external_transfer_reference'), '') is null then
        return jsonb_build_object('ok', false, 'error', 'external_transfer_reference_required');
      end if;

      update public.assignments set
        tutor_payout_state = 'PAID_EXTERNALLY',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      update public.tutor_payouts set
        status = 'PAID_EXTERNALLY',
        paid_at = now(),
        external_transfer_reference = btrim(p_payload->>'external_transfer_reference'),
        updated_at = now()
      where assignment_id = v_a.id;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, reference, payload)
      values (v_a.id, 'TUTOR_PAID_EXTERNALLY', p_actor_id, v_role, v_a.tutor_cost_agreed, v_a.currency, v_a.quote_version, btrim(p_payload->>'external_transfer_reference'), p_payload);

    when 'FLAG_DISPUTE' then
      update public.assignments set
        exception_state = 'DISPUTED',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_alerts (assignment_id, severity, alert_type, dedup_key, payload)
      values (
        v_a.id, 'CRITICAL', 'ASSIGNMENT_DISPUTED',
        'dispute:' || v_a.id::text || ':' || v_new_version::text,
        p_payload
      )
      on conflict (dedup_key) do nothing;

    when 'RESOLVE_DISPUTE' then
      update public.assignments set
        exception_state = 'NONE',
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

    when 'RECORD_REFUND' then
      update public.assignments set
        payment_collection_state = case
          when (p_payload->>'partial')::boolean is true then 'PARTIALLY_REFUNDED'::public.assignment_payment_state
          else 'REFUNDED'::public.assignment_payment_state
        end,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

      insert into public.assignment_financial_events (assignment_id, event_type, actor_id, actor_role, amount, currency, quote_version, reference, payload)
      values (v_a.id, 'MANUAL_REFUND_LOGGED', p_actor_id, v_role, (p_payload->>'amount')::numeric(12,2), v_a.currency, v_a.quote_version, p_payload->>'reference', p_payload);

    when 'CANCEL_ASSIGNMENT' then
      if v_a.payment_collection_state = 'VERIFIED' and v_role not in ('OWNER', 'FINANCE_ADMIN') then
        return jsonb_build_object('ok', false, 'error', 'owner_or_finance_required_to_cancel_paid_assignment');
      end if;

      update public.assignments set
        lifecycle_state = 'CANCELLED',
        offer_expires_at = null,
        version = v_new_version
      where id = v_a.id
      returning * into v_a;

    else
      return jsonb_build_object('ok', false, 'error', 'unknown_action', 'action', p_action);
  end case;

  -- 5. Write immutable audit entry
  insert into public.assignment_audit_logs (
    assignment_id, event, from_state, to_state, actor_id, actor_role, version, idempotency_key, detail
  ) values (
    v_a.id, p_action, v_from_state, v_a.lifecycle_state::text, p_actor_id, v_role, v_a.version, p_idempotency_key,
    jsonb_build_object(
      'payment_collection_state', v_a.payment_collection_state,
      'tutor_payout_state', v_a.tutor_payout_state,
      'exception_state', v_a.exception_state,
      'qa_status', v_a.qa_status,
      'payload', p_payload
    )
  );

  v_resp := jsonb_build_object(
    'ok', true,
    'assignment_id', v_a.id,
    'a_code', v_a.a_code,
    'version', v_a.version,
    'lifecycle_state', v_a.lifecycle_state,
    'payment_collection_state', v_a.payment_collection_state,
    'tutor_payout_state', v_a.tutor_payout_state,
    'exception_state', v_a.exception_state,
    'qa_status', v_a.qa_status,
    'deadline_version', v_a.deadline_version,
    'proof_id', v_proof_id,
    'duplicate_proof_id', v_dup_proof_id
  );

  if p_idempotency_key is not null and btrim(p_idempotency_key) <> '' then
    insert into public.assignment_idempotency_keys (idempotency_key, assignment_id, action, response)
    values (p_idempotency_key, v_a.id, p_action, v_resp)
    on conflict (idempotency_key) do nothing;
  end if;

  return v_resp;
end $$;

revoke all on function public.transition_assignment(uuid, integer, text, uuid, text, text, jsonb) from public;
-- Server-side only: p_actor_id is caller-supplied, so it must never be reachable with a user's JWT.
revoke execute on function public.transition_assignment(uuid, integer, text, uuid, text, text, jsonb) from anon, authenticated;
grant execute on function public.transition_assignment(uuid, integer, text, uuid, text, text, jsonb) to service_role;

-- ── 11. RLS Policies & Explicit Grants ────────────────────────────────────
alter table public.assignment_financials enable row level security;
alter table public.assignment_files enable row level security;
alter table public.assignment_payment_proofs enable row level security;
alter table public.tutor_payouts enable row level security;
alter table public.assignment_financial_events enable row level security;
alter table public.assignment_outbox_messages enable row level security;
alter table public.assignment_alerts enable row level security;
alter table public.assignment_audit_logs enable row level security;
alter table public.assignment_idempotency_keys enable row level security;

-- Role-aware policies:
-- QA_REVIEWER cannot read payment screenshots or tutor payout ledgers
-- FINANCE_ADMIN cannot read academic assignment_files
-- TUTOR and STUDENT have zero direct table access to these new tables (all access via Edge Functions)

drop policy if exists assignment_financials_admin on public.assignment_financials;
create policy assignment_financials_admin on public.assignment_financials
  for all to authenticated
  using (public.is_admin() and public.current_assignment_role() in ('OWNER', 'OPS_MANAGER', 'FINANCE_ADMIN'))
  with check (public.is_admin() and public.current_assignment_role() in ('OWNER', 'OPS_MANAGER', 'FINANCE_ADMIN'));

drop policy if exists assignment_files_admin on public.assignment_files;
create policy assignment_files_admin on public.assignment_files
  for all to authenticated
  using (
    public.is_admin() and (
      public.current_assignment_role() in ('OWNER', 'OPS_MANAGER')
      or (public.current_assignment_role() = 'QA_REVIEWER' and classification <> 'PAYMENT_RECEIPT_PRIVATE')
      or (public.current_assignment_role() = 'FINANCE_ADMIN' and classification = 'PAYMENT_RECEIPT_PRIVATE')
    )
  )
  with check (public.is_admin());

drop policy if exists assignment_payment_proofs_admin on public.assignment_payment_proofs;
create policy assignment_payment_proofs_admin on public.assignment_payment_proofs
  for all to authenticated
  using (public.is_admin() and public.current_assignment_role() in ('OWNER', 'OPS_MANAGER', 'FINANCE_ADMIN'))
  with check (public.is_admin() and public.current_assignment_role() in ('OWNER', 'OPS_MANAGER', 'FINANCE_ADMIN'));

drop policy if exists tutor_payouts_admin on public.tutor_payouts;
create policy tutor_payouts_admin on public.tutor_payouts
  for all to authenticated
  using (public.is_admin() and public.current_assignment_role() in ('OWNER', 'OPS_MANAGER', 'FINANCE_ADMIN'))
  with check (public.is_admin() and public.current_assignment_role() in ('OWNER', 'FINANCE_ADMIN'));

drop policy if exists assignment_financial_events_admin on public.assignment_financial_events;
create policy assignment_financial_events_admin on public.assignment_financial_events
  for select to authenticated
  using (public.is_admin() and public.current_assignment_role() in ('OWNER', 'OPS_MANAGER', 'FINANCE_ADMIN'));

drop policy if exists assignment_outbox_messages_admin on public.assignment_outbox_messages;
create policy assignment_outbox_messages_admin on public.assignment_outbox_messages
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists assignment_alerts_admin on public.assignment_alerts;
create policy assignment_alerts_admin on public.assignment_alerts
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists assignment_audit_logs_admin on public.assignment_audit_logs;
create policy assignment_audit_logs_admin on public.assignment_audit_logs
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists assignment_idempotency_keys_admin on public.assignment_idempotency_keys;
create policy assignment_idempotency_keys_admin on public.assignment_idempotency_keys
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select, insert, update, delete on public.assignment_financials to authenticated, service_role;
grant select, insert, update, delete on public.assignment_files to authenticated, service_role;
grant select, insert, update, delete on public.assignment_payment_proofs to authenticated, service_role;
grant select, insert, update, delete on public.tutor_payouts to authenticated, service_role;
grant select, insert on public.assignment_financial_events to authenticated, service_role;
grant select, insert, update, delete on public.assignment_outbox_messages to authenticated, service_role;
grant select, insert, update, delete on public.assignment_alerts to authenticated, service_role;
grant select, insert on public.assignment_audit_logs to authenticated, service_role;
grant select, insert, update, delete on public.assignment_idempotency_keys to authenticated, service_role;


-- Seed default Ziina payment links catalog in assistant_state
insert into public.assistant_state (key, value, updated_at)
values ('ziina_payment_links', '[{"id": "ziina_NM8JjyDB2", "label": "Ziina Link (NM8JjyDB2)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/NM8JjyDB2"}, {"id": "ziina_c2PMn4vd_", "label": "Ziina Link (c2PMn4vd_)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/c2PMn4vd_"}, {"id": "ziina_yQNY_P9Rn", "label": "Ziina Link (yQNY_P9Rn)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/yQNY_P9Rn"}, {"id": "ziina_yEvLKYaFB", "label": "Ziina Link (yEvLKYaFB)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/yEvLKYaFB"}, {"id": "ziina_a2fiHacFE", "label": "Ziina Link (a2fiHacFE)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/a2fiHacFE"}, {"id": "ziina_OGRkzclDK", "label": "Ziina Link (OGRkzclDK)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/OGRkzclDK"}, {"id": "ziina_tNtbTstSc", "label": "Ziina Link (tNtbTstSc)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/tNtbTstSc"}, {"id": "ziina_hgGvFLOy0", "label": "Ziina Link (hgGvFLOy0)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/hgGvFLOy0"}, {"id": "ziina_69wikw3th", "label": "Ziina Link (69wikw3th)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/69wikw3th"}, {"id": "ziina_hgHBLK0rz", "label": "Ziina Link (hgHBLK0rz)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/hgHBLK0rz"}, {"id": "ziina_LYFLDmXtM", "label": "Ziina Link (LYFLDmXtM)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/LYFLDmXtM"}, {"id": "ziina_dylGveNHL", "label": "Ziina Link (dylGveNHL)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/dylGveNHL"}, {"id": "ziina_nL-sKUhIT", "label": "Ziina Link (nL-sKUhIT)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/nL-sKUhIT"}, {"id": "ziina_jTEUHVv8J", "label": "Ziina Link (jTEUHVv8J)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/jTEUHVv8J"}, {"id": "ziina_mZ6uAYZCe", "label": "Ziina Link (mZ6uAYZCe)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/mZ6uAYZCe"}, {"id": "ziina_UNvNjO_As", "label": "Ziina Link (UNvNjO_As)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/UNvNjO_As"}, {"id": "ziina_SjJZtB-HB", "label": "Ziina Link (SjJZtB-HB)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/SjJZtB-HB"}, {"id": "ziina_dvTFJVPCJ", "label": "Ziina Link (dvTFJVPCJ)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/dvTFJVPCJ"}, {"id": "ziina_wSDOxR-B_", "label": "Ziina Link (wSDOxR-B_)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/wSDOxR-B_"}, {"id": "ziina_QCe4Spx7n", "label": "Ziina Link (QCe4Spx7n)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/QCe4Spx7n"}, {"id": "ziina_PrcSwFjos", "label": "Ziina Link (PrcSwFjos)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/PrcSwFjos"}, {"id": "ziina_TQBNXNqir", "label": "Ziina Link (TQBNXNqir)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/TQBNXNqir"}, {"id": "ziina_GEE7dMgO7", "label": "Ziina Link (GEE7dMgO7)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/GEE7dMgO7"}, {"id": "ziina_xUG9aOhGk", "label": "Ziina Link (xUG9aOhGk)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/xUG9aOhGk"}, {"id": "ziina_K9c2620PV", "label": "Ziina Link (K9c2620PV)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/K9c2620PV"}, {"id": "ziina_OAoPXqDFn", "label": "Ziina Link (OAoPXqDFn)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/OAoPXqDFn"}, {"id": "ziina_JVTSFFhJB", "label": "Ziina Link (JVTSFFhJB)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/JVTSFFhJB"}, {"id": "ziina_EmJOc5Mbc", "label": "Ziina Link (EmJOc5Mbc)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/EmJOc5Mbc"}, {"id": "ziina_2E-PsqkLp", "label": "Ziina Link (2E-PsqkLp)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/2E-PsqkLp"}, {"id": "ziina_iZyA-_zjz", "label": "Ziina Link (iZyA-_zjz)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/iZyA-_zjz"}, {"id": "ziina_cwkbaHfvh", "label": "Ziina Link (cwkbaHfvh)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/cwkbaHfvh"}, {"id": "ziina_0cXlmdRFL", "label": "Ziina Link (0cXlmdRFL)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/0cXlmdRFL"}, {"id": "ziina_RjZ6-IDL4", "label": "Ziina Link (RjZ6-IDL4)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/RjZ6-IDL4"}, {"id": "ziina_oMeT3vDVzq", "label": "Ziina Link (oMeT3vDVzq)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/oMeT3vDVzq"}, {"id": "ziina_u_WJFKEq_", "label": "Ziina Link (u_WJFKEq_)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/u_WJFKEq_"}, {"id": "ziina_NRvFAG9WA", "label": "Ziina Link (NRvFAG9WA)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/NRvFAG9WA"}, {"id": "ziina_rc3Q1N4yY", "label": "Ziina Link (rc3Q1N4yY)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/rc3Q1N4yY"}, {"id": "ziina_uWW8_sFxs", "label": "Ziina Link (uWW8_sFxs)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/uWW8_sFxs"}, {"id": "ziina_k5l-Xe25X", "label": "Ziina Link (k5l-Xe25X)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/k5l-Xe25X"}, {"id": "ziina_G6czTEWvZ", "label": "Ziina Link (G6czTEWvZ)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/G6czTEWvZ"}, {"id": "ziina_Q-kaBiL3y", "label": "Ziina Link (Q-kaBiL3y)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/Q-kaBiL3y"}, {"id": "ziina_zX9VNcDRx", "label": "Ziina Link (zX9VNcDRx)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/zX9VNcDRx"}, {"id": "ziina_0zjmiVWVjA", "label": "Ziina Link (0zjmiVWVjA)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/0zjmiVWVjA"}, {"id": "ziina_8N_Ryihl_", "label": "Ziina Link (8N_Ryihl_)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/8N_Ryihl_"}, {"id": "ziina_cAH_YUiwm", "label": "Ziina Link (cAH_YUiwm)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/cAH_YUiwm"}, {"id": "ziina_QDN-zC1MA", "label": "Ziina Link (QDN-zC1MA)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/QDN-zC1MA"}, {"id": "ziina_ZR4Z84mQ2", "label": "Ziina Link (ZR4Z84mQ2)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/ZR4Z84mQ2"}, {"id": "ziina_GbJucmtEq", "label": "Ziina Link (GbJucmtEq)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/GbJucmtEq"}, {"id": "ziina_9kKdiEZnA", "label": "Ziina Link (9kKdiEZnA)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/9kKdiEZnA"}, {"id": "ziina_FBgKo1oZY", "label": "Ziina Link (FBgKo1oZY)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/FBgKo1oZY"}, {"id": "ziina_-0pfN5Hav", "label": "Ziina Link (-0pfN5Hav)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/-0pfN5Hav"}, {"id": "ziina_Od7C2dgBZ", "label": "Ziina Link (Od7C2dgBZ)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/Od7C2dgBZ"}, {"id": "ziina_r4PkHRRUT", "label": "Ziina Link (r4PkHRRUT)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/r4PkHRRUT"}, {"id": "ziina_B0pgUW5aJ", "label": "Ziina Link (B0pgUW5aJ)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/B0pgUW5aJ"}, {"id": "ziina_UB-3aci57", "label": "Ziina Link (UB-3aci57)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/UB-3aci57"}, {"id": "ziina_lj06RvCGn", "label": "Ziina Link (lj06RvCGn)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/lj06RvCGn"}, {"id": "ziina_yEmOvdml-", "label": "Ziina Link (yEmOvdml-)", "amount": 0, "currency": "AED", "url": "https://pay.ziina.com/eng.eslammohamm/yEmOvdml-"}]', now())
on conflict (key) do update
  set value = excluded.value,
      updated_at = now();
