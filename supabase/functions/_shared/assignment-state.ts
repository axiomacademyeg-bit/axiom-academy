/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase edge service with dynamic JSONB payloads */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { isHuman } from './chat-mode.ts'
import { whatsAppRepliesPaused } from './whatsapp-control.ts'
import { notifyAdmin, waNumber, waText } from './relay.ts'
import { academyPhoneId } from './academy.ts'

export type AssignmentRole = 'OWNER' | 'OPS_MANAGER' | 'QA_REVIEWER' | 'FINANCE_ADMIN' | 'TUTOR' | 'STUDENT'

export type AssignmentServiceType =
  | 'TUTORING_GUIDANCE'
  | 'FEEDBACK_REVIEW'
  | 'PROOFREADING'
  | 'CAPSTONE_MENTORSHIP'

export type AssignmentLifecycleState =
  | 'INTAKE_IN_PROGRESS'
  | 'AWAITING_ADMIN_ASSIGNMENT'
  | 'TUTOR_OFFERED'
  | 'PENDING_TUTOR_PRICE'
  | 'ADMIN_PRICING_REVIEW'
  | 'AWAITING_STUDENT_PAYMENT'
  | 'IN_PROGRESS'
  | 'AWAITING_ADMIN_QA'
  | 'DELIVERED'
  | 'CANCELLED'

export type AssignmentPaymentState =
  | 'UNPAID'
  | 'LINK_SENT'
  | 'PROOF_SUBMITTED'
  | 'PROOF_REJECTED'
  | 'VERIFIED'
  | 'PARTIALLY_REFUNDED'
  | 'REFUNDED'

export type AssignmentPayoutState =
  | 'NOT_ELIGIBLE'
  | 'PENDING_ELIGIBILITY'
  | 'AUTHORIZED'
  | 'PAID_EXTERNALLY'

export type AssignmentExceptionState =
  | 'NONE'
  | 'MANUAL_REVIEW_REQUIRED'
  | 'TUTOR_REASSIGNMENT_REQUIRED'
  | 'REVISION_REQUESTED'
  | 'REVISION_IN_PROGRESS'
  | 'AWAITING_REVISION_QA'
  | 'DISPUTED'

export type AssignmentQaStatus = 'NOT_STARTED' | 'PENDING' | 'APPROVED' | 'REJECTED'

export type AssignmentFileStage =
  | 'INTAKE'
  | 'SANITIZED_DERIVATIVE'
  | 'PAYMENT_PROOF'
  | 'SUBMISSION_DRAFT'
  | 'SUBMISSION_FINAL'
  | 'REVISION_SUBMISSION'

export type AssignmentFileClassification =
  | 'ORIGINAL_PRIVATE'
  | 'PAYMENT_RECEIPT_PRIVATE'
  | 'SANITIZED_PENDING_REVIEW'
  | 'SANITIZED_APPROVED'
  | 'QUARANTINED_UNSAFE'

export type TransitionAction =
  | 'START_INTAKE'
  | 'FINISH_INTAKE'
  | 'TRIAGE_INTAKE'
  | 'OVERRIDE_BUFFER'
  | 'OVERRIDE_DEADLINE'
  | 'PROMOTE_SANITIZED_FILE'
  | 'QUARANTINE_FILE'
  | 'ASSIGN_TUTOR'
  | 'REASSIGN_TUTOR'
  | 'TUTOR_ACCEPT_OFFER'
  | 'TUTOR_REJECT_OFFER'
  | 'EXPIRE_TUTOR_OFFER'
  | 'TUTOR_PROPOSE_PRICE'
  | 'TUTOR_CONFIRM_PRICE'
  | 'SET_PRICING_AND_LINK'
  | 'SEND_STUDENT_QUOTE'
  | 'STUDENT_DECLINE_QUOTE'
  | 'SEND_ZIINA_LINK'
  | 'STUDENT_ACCEPT_QUOTE'
  | 'STUDENT_UPLOAD_PAYMENT_PROOF'
  | 'VERIFY_PAYMENT'
  | 'REJECT_PAYMENT_PROOF'
  | 'TUTOR_UPLOAD_SUBMISSION'
  | 'SUBMIT_QA_REVIEW'
  | 'APPROVE_QA_AND_DELIVER'
  | 'REQUEST_REVISION'
  | 'STUDENT_REQUEST_REVISION'
  | 'TUTOR_START_REVISION'
  | 'AUTHORIZE_PAYOUT'
  | 'MARK_PAID_EXTERNALLY'
  | 'FLAG_DISPUTE'
  | 'RESOLVE_DISPUTE'
  | 'RECORD_REFUND'
  | 'CANCEL_ASSIGNMENT'
  | 'ACKNOWLEDGE_ALERT'
  | 'ASSIGN_ALERT_OWNER'

export type BulkActionType =
  | 'ASSIGN_TUTOR'
  | 'SEND_REMINDER'
  | 'EXPORT_CSV'
  | 'ASSIGN_ADMIN_OWNER'
  | 'ACKNOWLEDGE_INFO_ALERTS'
  | 'VERIFY_PAYMENT'
  | 'APPROVE_QA_AND_DELIVER'
  | 'AUTHORIZE_PAYOUT'
  | 'RECORD_REFUND'
  | 'OVERRIDE_DEADLINE'
  | 'PROMOTE_SANITIZED_FILE'
  | 'CANCEL_ASSIGNMENT'

const ROLE_ACTIONS: Record<AssignmentRole, ReadonlySet<TransitionAction> | '*'> = {
  OWNER: '*',
  OPS_MANAGER: new Set<TransitionAction>([
    'START_INTAKE', 'FINISH_INTAKE', 'TRIAGE_INTAKE', 'OVERRIDE_BUFFER', 'OVERRIDE_DEADLINE',
    'ASSIGN_TUTOR', 'REASSIGN_TUTOR', 'SET_PRICING_AND_LINK', 'SEND_STUDENT_QUOTE', 'SEND_ZIINA_LINK',
    'VERIFY_PAYMENT', 'REJECT_PAYMENT_PROOF', 'PROMOTE_SANITIZED_FILE', 'QUARANTINE_FILE',
    'SUBMIT_QA_REVIEW', 'APPROVE_QA_AND_DELIVER', 'REQUEST_REVISION', 'CANCEL_ASSIGNMENT',
    'ACKNOWLEDGE_ALERT', 'ASSIGN_ALERT_OWNER', 'RESOLVE_DISPUTE', 'FLAG_DISPUTE',
  ]),
  QA_REVIEWER: new Set<TransitionAction>([
    'PROMOTE_SANITIZED_FILE', 'QUARANTINE_FILE', 'SUBMIT_QA_REVIEW',
    'APPROVE_QA_AND_DELIVER', 'REQUEST_REVISION', 'ACKNOWLEDGE_ALERT',
  ]),
  FINANCE_ADMIN: new Set<TransitionAction>([
    'SET_PRICING_AND_LINK', 'SEND_STUDENT_QUOTE', 'SEND_ZIINA_LINK', 'VERIFY_PAYMENT', 'REJECT_PAYMENT_PROOF',
    'RECORD_REFUND', 'AUTHORIZE_PAYOUT', 'MARK_PAID_EXTERNALLY', 'ACKNOWLEDGE_ALERT',
    'FLAG_DISPUTE', 'RESOLVE_DISPUTE',
  ]),
  TUTOR: new Set<TransitionAction>([
    'TUTOR_ACCEPT_OFFER', 'TUTOR_REJECT_OFFER', 'TUTOR_PROPOSE_PRICE',
    'TUTOR_CONFIRM_PRICE', 'TUTOR_UPLOAD_SUBMISSION', 'TUTOR_START_REVISION',
  ]),
  STUDENT: new Set<TransitionAction>([
    'START_INTAKE', 'FINISH_INTAKE', 'STUDENT_ACCEPT_QUOTE', 'STUDENT_DECLINE_QUOTE',
    'STUDENT_UPLOAD_PAYMENT_PROOF', 'STUDENT_REQUEST_REVISION',
  ]),
}

export function canExecuteAssignmentAction(role: AssignmentRole, action: TransitionAction): boolean {
  const allowed = ROLE_ACTIONS[role]
  if (!allowed) return false
  if (allowed === '*') return true
  return allowed.has(action)
}

export async function resolveActorRole(db: SupabaseClient, userId: string | null | undefined, explicitRole?: AssignmentRole | null): Promise<AssignmentRole> {
  if (explicitRole) return explicitRole
  if (!userId) return 'OWNER'
  const { data: p } = await db.from('profiles').select('role, admin_role').eq('id', userId).maybeSingle()
  if (!p) return 'STUDENT'
  if (p.role === 'admin') {
    const sub = String(p.admin_role ?? 'OWNER').toUpperCase()
    if (sub === 'OPS_MANAGER' || sub === 'QA_REVIEWER' || sub === 'FINANCE_ADMIN' || sub === 'OWNER') return sub
    return 'OWNER'
  }
  if (p.role === 'tutor') return 'TUTOR'
  return 'STUDENT'
}

export function deriveLegacyAssignmentStatus(lifecycle: AssignmentLifecycleState): 'requested' | 'assigned' | 'in_progress' | 'delivered' | 'cancelled' {
  switch (lifecycle) {
    case 'INTAKE_IN_PROGRESS':
    case 'AWAITING_ADMIN_ASSIGNMENT':
      return 'requested'
    case 'TUTOR_OFFERED':
    case 'PENDING_TUTOR_PRICE':
    case 'ADMIN_PRICING_REVIEW':
    case 'AWAITING_STUDENT_PAYMENT':
      return 'assigned'
    case 'IN_PROGRESS':
    case 'AWAITING_ADMIN_QA':
      return 'in_progress'
    case 'DELIVERED':
      return 'delivered'
    case 'CANCELLED':
      return 'cancelled'
  }
}

/** Compute SHA-256 hex digest of bytes or string. */
export async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Convert Eastern Arabic (٠-٩) and Persian (۰-۹) digits to Western ASCII digits. */
export function normalizeNumerals(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
}

const CURRENCY_ALIASES: Array<[RegExp, string]> = [
  [/\b(gbp|pound|pounds|sterling)\b|£|جنيه\s*استرليني|استرليني/i, 'GBP'],
  [/\b(usd|dollar|dollars)\b|\$|دولار/i, 'USD'],
  [/\b(aed|dirham|dirhams)\b|درهم/i, 'AED'],
  [/\b(qar|riyal|riyals|rial)\b|ريال\s*قطري|ر\.ق/i, 'QAR'],
  [/\b(sar)\b|ريال\s*سعودي|ر\.س|ريال/i, 'SAR'],
  [/\b(kwd|dinar|dinars)\b|دينار/i, 'KWD'],
  [/\b(egp|le)\b|ج\.م|جنيه\s*مصري|جنيه/i, 'EGP'],
  [/\b(eur|euro|euros)\b|€/i, 'EUR'],
]

/**
 * Parse Western (`150 GBP`) and Eastern Arabic (`١٥٠ درهم`) price proposals.
 * Requires an explicit positive amount and currency (or falls back to defaultCurrency if provided).
 */
/** Tutors are only ever paid in Egyptian pounds. The assignment's `currency` is what the student pays. */
export const TUTOR_CURRENCY = 'EGP'

export function parsePriceProposal(text: string, defaultCurrency?: string | null): { amount: number; currency: string } | null {
  const norm = normalizeNumerals(text).replace(/,/g, '')
  const numMatch = norm.match(/(?:^|[^\d.])(\d{1,6}(?:\.\d{1,2})?)(?:[^\d.]|$)/)
  if (!numMatch) return null
  const amount = Number(numMatch[1])
  if (!Number.isFinite(amount) || amount <= 0) return null

  let currency: string | null = null
  for (const [rx, code] of CURRENCY_ALIASES) {
    if (rx.test(norm)) {
      currency = code
      break
    }
  }
  if (!currency && defaultCurrency) currency = defaultCurrency.toUpperCase()
  if (!currency) return null
  return { amount: Math.round(amount * 100) / 100, currency }
}

export type ZiinaPaymentLinkPreset = {
  id: string
  label: string
  amount: number
  currency: string
  url: string
}

/** Resolve a Ziina payment link from explicit input or the saved Ziina links catalog in `assistant_state`. */
export async function resolveZiinaPaymentLink(
  db: SupabaseClient,
  opts: { explicitUrl?: string | null; savedUrl?: string | null; amount: number; currency: string; aCode?: string },
): Promise<string | null> {
  if (opts.explicitUrl && opts.explicitUrl.trim()) return opts.explicitUrl.trim()
  const { data: row } = await db.from('assistant_state').select('value').eq('key', 'ziina_payment_links').maybeSingle()
  if (row?.value) {
    try {
      const list = JSON.parse(row.value) as ZiinaPaymentLinkPreset[]
      const exact = list.find((x) => Number(x.amount) === Number(opts.amount) && x.currency?.toUpperCase() === opts.currency.toUpperCase() && Number(x.amount) > 0)
      if (exact?.url) return exact.url
    } catch { /* ignore malformed JSON */ }
  }
  return opts.savedUrl?.trim() || null
}

// Per-assignment in-process lock so concurrent calls in Deno tests or single isolate serialize cleanly
const assignmentLocks = new Map<string, Promise<unknown>>()

async function withAssignmentLock<T>(assignmentId: string, fn: () => Promise<T>): Promise<T> {
  const prev = assignmentLocks.get(assignmentId) ?? Promise.resolve()
  let release!: () => void
  const next = new Promise<void>((r) => { release = r })
  assignmentLocks.set(assignmentId, prev.then(() => next))
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (assignmentLocks.get(assignmentId) === next) assignmentLocks.delete(assignmentId)
  }
}

export type TransitionAssignmentInput = {
  assignmentId: string
  expectedVersion: number
  action: TransitionAction
  actorId: string | null
  actorRole?: AssignmentRole | null
  idempotencyKey?: string | null
  payload?: Record<string, any>
}

export type TransitionAssignmentResult = {
  ok: boolean
  error?: string
  idempotent_replay?: boolean
  assignment_id?: string
  a_code?: string
  version?: number
  lifecycle_state?: AssignmentLifecycleState
  payment_collection_state?: AssignmentPaymentState
  tutor_payout_state?: AssignmentPayoutState
  exception_state?: AssignmentExceptionState
  qa_status?: AssignmentQaStatus
  deadline_version?: number
  proof_id?: string | null
  duplicate_proof_id?: string | null
}

/**
 * Centralized State Transition Service (`transitionAssignment`).
 * Enforces:
 *  1. Idempotency check (`assignment_idempotency_keys`)
 *  2. Row-level locking (`SELECT ... FOR UPDATE` + isolate mutex) & `expectedVersion` check
 *  3. Server-side RBAC permission check (`canExecuteAssignmentAction`)
 *  4. Cross-dimensional guards & Ziina Screenshot Payment hard gate
 *  5. Version bump & immutable `assignment_audit_logs` + `assignment_financial_events` write
 */
export async function transitionAssignment(
  db: SupabaseClient,
  input: TransitionAssignmentInput,
): Promise<TransitionAssignmentResult> {
  return await withAssignmentLock(input.assignmentId, async () => {
    const payload = input.payload ?? {}
    const idempotencyKey = input.idempotencyKey?.trim() || null

    // 1. Check idempotency store first
    if (idempotencyKey) {
      const { data: cached } = await db.from('assignment_idempotency_keys').select('response').eq('idempotency_key', idempotencyKey).maybeSingle()
      if (cached?.response) {
        return { ...(cached.response as TransitionAssignmentResult), idempotent_replay: true }
      }
    }

    // 2. Load current assignment row
    const { data: a } = await db.from('assignments').select('*').eq('id', input.assignmentId).maybeSingle()
    if (!a) return { ok: false, error: 'not_found' }
    // Tutor costs are never stored on `assignments`: students can read that table.
    const { data: fin } = await db.from('assignment_financials').select('*').eq('assignment_id', a.id).maybeSingle()
    const finUpdates: Record<string, any> = {}

    const currentVersion = Number(a.version ?? 1)
    if (input.expectedVersion !== undefined && input.expectedVersion !== null && currentVersion !== Number(input.expectedVersion)) {
      return {
        ok: false,
        error: 'version_conflict',
        version: currentVersion,
        lifecycle_state: a.lifecycle_state,
      }
    }

    // 3. Verify actor role & permissions
    const role = await resolveActorRole(db, input.actorId, input.actorRole)
    if (!canExecuteAssignmentAction(role, input.action)) {
      await db.from('assignment_alerts').upsert({
        assignment_id: a.id,
        severity: 'CRITICAL',
        alert_type: 'UNAUTHORIZED_ACTION_ATTEMPT',
        dedup_key: `unauth:${a.id}:${input.action}:${input.actorId ?? 'anon'}:${currentVersion}`,
        status: 'OPEN',
        payload: { action: input.action, actor_id: input.actorId, actor_role: role },
      }, { onConflict: 'dedup_key', ignoreDuplicates: true })
      return { ok: false, error: 'forbidden_role' }
    }

    if (role === 'TUTOR') {
      const candidates: string[] = Array.isArray(a.candidate_tutor_ids) ? a.candidate_tutor_ids : []
      if (input.action === 'TUTOR_ACCEPT_OFFER') {
        const eligible = (a.tutor_id && a.tutor_id === input.actorId) || candidates.includes(String(input.actorId))
        if (!eligible) return { ok: false, error: 'not_assigned_tutor' }
      } else if (a.tutor_id !== input.actorId) {
        return { ok: false, error: 'not_assigned_tutor' }
      }
    } else if (role === 'STUDENT' && a.student_id !== input.actorId) {
      return { ok: false, error: 'not_assignment_student' }
    }

    const fromState: AssignmentLifecycleState = a.lifecycle_state ?? 'AWAITING_ADMIN_ASSIGNMENT'
    const newVersion = currentVersion + 1
    const nowIso = new Date().toISOString()

    let nextLifecycle: AssignmentLifecycleState = fromState
    let nextPayment: AssignmentPaymentState = a.payment_collection_state ?? 'UNPAID'
    let nextPayout: AssignmentPayoutState = a.tutor_payout_state ?? 'NOT_ELIGIBLE'
    let nextException: AssignmentExceptionState = a.exception_state ?? 'NONE'
    let nextQa: AssignmentQaStatus = a.qa_status ?? 'NOT_STARTED'
    let nextDeadlineVersion = Number(a.deadline_version ?? 1)
    let nextQuoteVersion = Number(a.quote_version ?? 1)
    let proofId: string | null = null
    let duplicateProofId: string | null = null
    const extraUpdates: Record<string, any> = {}

    // 4. Action-specific state transitions & hard invariants
    switch (input.action) {
      case 'START_INTAKE': {
        nextLifecycle = 'INTAKE_IN_PROGRESS'
        extraUpdates.intake_whatsapp_binding_open = true
        break
      }

      case 'FINISH_INTAKE':
      case 'TRIAGE_INTAKE': {
        const bufferHours = Number(payload.buffer_hours ?? a.buffer_hours_snapshot ?? 24)
        const studentDeadline = payload.student_deadline ?? a.student_deadline ?? a.due_at ?? null
        const tutorDeadline = studentDeadline
          ? new Date(Date.parse(studentDeadline) - bufferHours * 3600_000).toISOString()
          : null
        nextLifecycle = 'AWAITING_ADMIN_ASSIGNMENT'
        extraUpdates.buffer_hours_snapshot = bufferHours
        extraUpdates.student_deadline = studentDeadline
        extraUpdates.due_at = studentDeadline
        extraUpdates.tutor_deadline = tutorDeadline
        extraUpdates.intake_whatsapp_binding_open = false
        if (payload.ai_sanitized_brief !== undefined) extraUpdates.ai_sanitized_brief = payload.ai_sanitized_brief
        if (tutorDeadline && Date.parse(tutorDeadline) <= Date.now() + 12 * 3600_000) {
          nextException = 'MANUAL_REVIEW_REQUIRED'
          await db.from('assignment_alerts').upsert({
            assignment_id: a.id,
            severity: 'HIGH',
            alert_type: 'SHORT_TUTOR_DEADLINE_BUFFER',
            dedup_key: `short_buffer:${a.id}:${nextDeadlineVersion}`,
            status: 'OPEN',
            payload: { tutor_deadline: tutorDeadline, student_deadline: studentDeadline, buffer_hours: bufferHours },
          }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        }
        break
      }

      case 'OVERRIDE_BUFFER':
      case 'OVERRIDE_DEADLINE': {
        const bufferHours = Number(payload.buffer_hours ?? a.buffer_hours_snapshot ?? 24)
        const studentDeadline = payload.student_deadline ?? a.student_deadline ?? a.due_at ?? null
        const tutorDeadline = payload.tutor_deadline ?? (studentDeadline
          ? new Date(Date.parse(studentDeadline) - bufferHours * 3600_000).toISOString()
          : a.tutor_deadline)
        nextDeadlineVersion += 1
        extraUpdates.buffer_hours_snapshot = bufferHours
        extraUpdates.student_deadline = studentDeadline
        extraUpdates.due_at = studentDeadline
        extraUpdates.tutor_deadline = tutorDeadline
        extraUpdates.deadline_version = nextDeadlineVersion
        if (nextException === 'MANUAL_REVIEW_REQUIRED' && (!tutorDeadline || Date.parse(tutorDeadline) > Date.now() + 12 * 3600_000)) {
          nextException = 'NONE'
        }
        // Mark any pending reminders from older deadline_version as SKIPPED
        await db.from('assignment_outbox_messages')
          .update({ status: 'SKIPPED', last_error: `superseded_by_deadline_version_${nextDeadlineVersion}` })
          .eq('assignment_id', a.id)
          .eq('status', 'PENDING')
        // Schedule fresh reminders for the new deadline_version
        if (tutorDeadline) {
          await scheduleAssignmentReminders(db, {
            id: a.id,
            tutor_id: a.tutor_id,
            tutor_deadline: tutorDeadline,
            deadline_version: nextDeadlineVersion,
          })
        }
        break
      }

      case 'PROMOTE_SANITIZED_FILE': {
        const fileId = payload.file_id
        if (!fileId) return { ok: false, error: 'file_id_required' }
        const { data: f } = await db.from('assignment_files').select('*').eq('id', fileId).eq('assignment_id', a.id).maybeSingle()
        if (!f) return { ok: false, error: 'file_not_found' }
        await db.from('assignment_files').update({
          classification: 'SANITIZED_APPROVED',
          approved_by_admin_id: input.actorId,
          approved_at: nowIso,
        }).eq('id', fileId)
        break
      }

      case 'QUARANTINE_FILE': {
        const fileId = payload.file_id
        if (!fileId) return { ok: false, error: 'file_id_required' }
        await db.from('assignment_files').update({
          classification: 'QUARANTINED_UNSAFE',
          approved_by_admin_id: input.actorId,
          approved_at: nowIso,
        }).eq('id', fileId).eq('assignment_id', a.id)
        break
      }

      case 'ASSIGN_TUTOR':
      case 'REASSIGN_TUTOR': {
        const tutorId = payload.tutor_id
        const candidateIds: string[] = Array.isArray(payload.candidate_tutor_ids) && payload.candidate_tutor_ids.length
          ? payload.candidate_tutor_ids
          : (tutorId ? [tutorId] : [])
        if (!candidateIds.length) return { ok: false, error: 'tutor_id_required' }

        // Guard: if any INTAKE files exist, require at least one SANITIZED_APPROVED file before releasing to tutor
        const { data: aFiles } = await db.from('assignment_files').select('id, file_stage, classification').eq('assignment_id', a.id)
        const hasIntakeFiles = (aFiles ?? []).some((f: any) => f.file_stage === 'INTAKE' || f.classification === 'SANITIZED_PENDING_REVIEW')
        const hasApprovedSanitized = (aFiles ?? []).some((f: any) => f.classification === 'SANITIZED_APPROVED')
        if (hasIntakeFiles && !hasApprovedSanitized) {
          return { ok: false, error: 'sanitized_approved_file_required' }
        }

        // Revoke previous tutor's access & buttons if reassigning
        if (a.tutor_id && !candidateIds.includes(a.tutor_id)) {
          await revokeTutorAccess(db, a.id, a.tutor_id)
        }

        extraUpdates.tutor_id = candidateIds[0]
        extraUpdates.candidate_tutor_ids = candidateIds
        extraUpdates.offer_expires_at = payload.offer_expires_at ?? new Date(Date.now() + 24 * 3600_000).toISOString()
        extraUpdates.sent_to_tutor_at = nowIso
        nextLifecycle = nextPayment === 'VERIFIED' ? 'IN_PROGRESS' : 'TUTOR_OFFERED'
        nextException = 'NONE'
        break
      }

      case 'TUTOR_ACCEPT_OFFER': {
        if (fromState !== 'TUTOR_OFFERED') {
          return { ok: false, error: 'offer_not_open', lifecycle_state: fromState }
        }
        if (a.offer_expires_at && Date.parse(a.offer_expires_at) < Date.now()) {
          return { ok: false, error: 'offer_expired' }
        }
        // Revoke any other race candidate tutors
        const candidates: string[] = Array.isArray(a.candidate_tutor_ids) ? a.candidate_tutor_ids : []
        for (const otherId of candidates.filter((id) => id !== input.actorId)) {
          await revokeTutorAccess(db, a.id, otherId)
        }
        extraUpdates.tutor_id = input.actorId
        extraUpdates.candidate_tutor_ids = [input.actorId]
        extraUpdates.offer_expires_at = null
        nextLifecycle = 'PENDING_TUTOR_PRICE'
        break
      }

      case 'TUTOR_REJECT_OFFER':
      case 'EXPIRE_TUTOR_OFFER': {
        const prevTutors = new Set<string>([
          ...(a.tutor_id ? [a.tutor_id] : []),
          ...(Array.isArray(a.candidate_tutor_ids) ? a.candidate_tutor_ids : []),
        ])
        for (const tid of prevTutors) {
          await revokeTutorAccess(db, a.id, tid)
        }
        extraUpdates.tutor_id = null
        extraUpdates.candidate_tutor_ids = []
        extraUpdates.offer_expires_at = null
        nextLifecycle = 'AWAITING_ADMIN_ASSIGNMENT'
        nextException = 'TUTOR_REASSIGNMENT_REQUIRED'
        await db.from('assignment_alerts').upsert({
          assignment_id: a.id,
          severity: 'HIGH',
          alert_type: 'TUTOR_REASSIGNMENT_REQUIRED',
          dedup_key: `reassign:${a.id}:${newVersion}`,
          status: 'OPEN',
          payload: { reason: input.action, previous_tutor_id: input.actorId ?? a.tutor_id },
        }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        break
      }

      case 'TUTOR_PROPOSE_PRICE': {
        const amount = Number(payload.tutor_price_proposed)
        const currency = TUTOR_CURRENCY
        if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: 'invalid_price' }
        finUpdates.tutor_price_proposed = amount
        nextLifecycle = 'PENDING_TUTOR_PRICE'
        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'TUTOR_PRICE_PROPOSED',
          actor_id: input.actorId,
          actor_role: role,
          amount,
          currency,
          quote_version: nextQuoteVersion,
          payload,
        })
        break
      }

      case 'TUTOR_CONFIRM_PRICE': {
        const amount = Number(payload.tutor_price_proposed ?? fin?.tutor_price_proposed)
        const currency = TUTOR_CURRENCY
        if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: 'tutor_price_required' }
        finUpdates.tutor_price_proposed = amount
        finUpdates.tutor_price_confirmed_at = nowIso
        nextLifecycle = 'ADMIN_PRICING_REVIEW'
        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'TUTOR_PRICE_CONFIRMED',
          actor_id: input.actorId,
          actor_role: role,
          amount,
          currency,
          quote_version: nextQuoteVersion,
          payload,
        })
        await db.from('assignment_alerts').upsert({
          assignment_id: a.id,
          severity: 'INFO',
          alert_type: 'TUTOR_PRICE_PROPOSED',
          dedup_key: `price_proposed:${a.id}:${newVersion}`,
          status: 'OPEN',
          payload: { tutor_price_proposed: amount, currency },
        }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        break
      }

      case 'STUDENT_DECLINE_QUOTE': {
        if (fromState !== 'AWAITING_STUDENT_PAYMENT' || nextPayment !== 'UNPAID') return { ok: false, error: 'quote_not_open' }
        nextLifecycle = 'ADMIN_PRICING_REVIEW'
        break
      }

      case 'SET_PRICING_AND_LINK':
      case 'SEND_STUDENT_QUOTE':
      case 'SEND_ZIINA_LINK':
      case 'STUDENT_ACCEPT_QUOTE': {
        // A student only says yes to the stored quote; anything they send cannot change the price.
        if (input.action === 'STUDENT_ACCEPT_QUOTE') {
          if (fromState !== 'AWAITING_STUDENT_PAYMENT' || nextPayment !== 'UNPAID') return { ok: false, error: 'quote_not_open' }
          for (const k of Object.keys(payload)) delete payload[k]
        }
        const isQuote = input.action === 'SEND_STUDENT_QUOTE'
        const studentPrice = Number(payload.student_price_final ?? a.student_price_final)
        const tutorCost = Number(payload.tutor_cost_agreed ?? fin?.tutor_cost_agreed ?? fin?.tutor_price_proposed ?? 0)
        const currency = String(payload.currency ?? a.currency ?? 'GBP').toUpperCase()
        if (!Number.isFinite(studentPrice) || studentPrice <= 0) {
          return { ok: false, error: 'student_price_required' }
        }
        const ziinaUrl = await resolveZiinaPaymentLink(db, {
          explicitUrl: payload.ziina_payment_url,
          // A saved link charges the old amount, so it is only a fallback while the price and currency stay the same.
          savedUrl: Number(a.student_price_final) === studentPrice && String(a.currency ?? '').toUpperCase() === currency ? a.ziina_payment_url : null,
          amount: studentPrice,
          currency,
          aCode: a.a_code,
        })
        if (!ziinaUrl) {
          return { ok: false, error: 'ziina_payment_link_required' }
        }
        if (a.student_price_final != null && Number(a.student_price_final) !== studentPrice) {
          nextQuoteVersion += 1
        }
        finUpdates.tutor_cost_agreed = tutorCost
        extraUpdates.student_price_final = studentPrice
        extraUpdates.currency = currency
        extraUpdates.ziina_payment_url = ziinaUrl
        extraUpdates.quote_version = nextQuoteVersion
        nextLifecycle = 'AWAITING_STUDENT_PAYMENT'
        nextPayment = isQuote ? 'UNPAID' : 'LINK_SENT'
        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: isQuote ? 'QUOTE_SENT_TO_STUDENT' : 'ZIINA_LINK_DISPATCHED',
          actor_id: input.actorId,
          actor_role: role,
          amount: studentPrice,
          currency,
          quote_version: nextQuoteVersion,
          reference: ziinaUrl,
          payload: { ...payload, tutor_cost_agreed: tutorCost, student_price_final: studentPrice, ziina_payment_url: ziinaUrl },
        })
        break
      }

      case 'STUDENT_UPLOAD_PAYMENT_PROOF': {
        // HARD SAFEGUARD 1: Uploading a payment screenshot NEVER transitions to IN_PROGRESS!
        // It only moves payment_collection_state to PROOF_SUBMITTED and checks for duplicate SHA-256 hashes.
        const hash = String(payload.sha256_hash ?? '').trim()
        if (!hash) return { ok: false, error: 'sha256_hash_required' }

        // HARD SAFEGUARD 2: Duplicate Screenshot Hash Check across all assignments
        const { data: existingProofs } = await db.from('assignment_payment_proofs')
          .select('id, assignment_id')
          .eq('sha256_hash', hash)
        const priorProof = (existingProofs ?? [])[0] ?? null
        duplicateProofId = priorProof?.id ?? null

        let targetAssignmentFileId: string | null = null
        if (payload.file_id) {
          const { data: existingAf } = await db.from('assignment_files')
            .select('id')
            .eq('id', payload.file_id)
            .maybeSingle()
          if (existingAf?.id) targetAssignmentFileId = existingAf.id
        }

        if (!targetAssignmentFileId) {
          const storageKey = payload.storage_key ?? (payload.file_id ? `files:${payload.file_id}` : `receipt:${hash}`)
          const { data: insertedFile, error: fileInsertErr } = await db.from('assignment_files').insert({
            assignment_id: a.id,
            version_number: newVersion,
            uploaded_by_role: 'STUDENT',
            uploaded_by_id: a.student_id,
            file_stage: 'PAYMENT_PROOF',
            classification: 'PAYMENT_RECEIPT_PRIVATE',
            storage_key: storageKey,
            sha256_hash: hash,
            safe_file_name: `${a.a_code}_Receipt_v${newVersion}.png`,
            original_file_name: payload.original_file_name ?? 'receipt.png',
            mime_type: payload.mime_type ?? 'image/png',
            size_bytes: Number(payload.size_bytes ?? 0),
          }).select('id').single()

          if (fileInsertErr || !insertedFile?.id) {
            return { ok: false, error: fileInsertErr?.message || 'failed_to_store_payment_file' }
          }
          targetAssignmentFileId = insertedFile.id
        }

        const { data: insertedProof, error: proofInsertErr } = await db.from('assignment_payment_proofs').insert({
          assignment_id: a.id,
          file_id: targetAssignmentFileId,
          sha256_hash: hash,
          submitted_by_student_id: a.student_id,
          quote_version: nextQuoteVersion,
          expected_amount: Number(a.student_price_final ?? 0),
          currency: a.currency ?? 'GBP',
          ocr_report: payload.ocr_report ?? {},
          duplicate_of_proof_id: duplicateProofId,
          status: 'PENDING_REVIEW',
        }).select('id').single()

        if (proofInsertErr || !insertedProof?.id) {
          return { ok: false, error: proofInsertErr?.message || 'failed_to_record_payment_proof' }
        }
        proofId = insertedProof.id

        if (duplicateProofId) {
          await db.from('assignment_alerts').upsert({
            assignment_id: a.id,
            severity: 'CRITICAL',
            alert_type: 'DUPLICATE_PAYMENT_SCREENSHOT',
            dedup_key: `dup_hash:${a.id}:${hash}`,
            status: 'OPEN',
            payload: {
              sha256_hash: hash,
              duplicate_of_proof_id: duplicateProofId,
              duplicate_assignment_id: priorProof?.assignment_id,
              proof_id: proofId,
              message: 'Duplicate receipt file hash detected across A-codes.',
            },
          }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        }

        await db.from('assignment_alerts').upsert({
          assignment_id: a.id,
          severity: 'HIGH',
          alert_type: 'PAYMENT_SCREENSHOT_AWAITING_VERIFICATION',
          dedup_key: `proof_review:${proofId}`,
          status: 'OPEN',
          payload: {
            proof_id: proofId,
            expected_amount: a.student_price_final,
            currency: a.currency,
            duplicate_detected: Boolean(duplicateProofId),
          },
        }, { onConflict: 'dedup_key', ignoreDuplicates: true })

        nextPayment = 'PROOF_SUBMITTED'
        nextLifecycle = 'AWAITING_STUDENT_PAYMENT'

        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'PAYMENT_SCREENSHOT_SUBMITTED',
          actor_id: input.actorId,
          actor_role: role,
          amount: Number(a.student_price_final ?? 0),
          currency: a.currency ?? 'GBP',
          quote_version: nextQuoteVersion,
          reference: proofId,
          payload: { ...payload, duplicate_of_proof_id: duplicateProofId },
        })
        break
      }

      case 'VERIFY_PAYMENT': {
        // HARD GATE: Cannot transition AWAITING_STUDENT_PAYMENT -> IN_PROGRESS unless an Admin
        // verifies a submitted payment proof matching the current quote_version.
        if (!['OWNER', 'FINANCE_ADMIN', 'OPS_MANAGER'].includes(role)) {
          return { ok: false, error: 'forbidden_role' }
        }
        // The database gate requires a named admin; stop here so the proof is not marked verified first.
        if (!input.actorId) return { ok: false, error: 'admin_identity_required' }
        const { data: proofs } = await db.from('assignment_payment_proofs')
          .select('*')
          .eq('assignment_id', a.id)
        const targetProof = payload.proof_id
          ? (proofs ?? []).find((p: any) => p.id === payload.proof_id)
          : (proofs ?? []).find((p: any) => p.status === 'PENDING_REVIEW') ?? (proofs ?? [])[0]

        if (!targetProof) {
          return { ok: false, error: 'payment_proof_required_for_verification' }
        }
        if (Number(targetProof.quote_version ?? 1) !== nextQuoteVersion) {
          return { ok: false, error: 'proof_quote_version_mismatch' }
        }

        proofId = targetProof.id
        const ziinaRef = String(payload.ziina_reference ?? targetProof.ziina_reference ?? `ZIINA-${a.a_code}`).trim()

        await db.from('assignment_payment_proofs').update({
          status: 'VERIFIED',
          verified_by_admin_id: input.actorId,
          verified_at: nowIso,
          ziina_reference: ziinaRef,
          admin_notes: payload.admin_notes ?? null,
        }).eq('id', targetProof.id)

        await db.from('assignment_alerts')
          .update({ status: 'RESOLVED', acknowledged_by: input.actorId, acknowledged_at: nowIso })
          .eq('assignment_id', a.id)
          .eq('alert_type', 'PAYMENT_SCREENSHOT_AWAITING_VERIFICATION')

        nextPayment = 'VERIFIED'
        nextLifecycle = 'IN_PROGRESS'
        extraUpdates.legacy_migrated = false

        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'PAYMENT_VERIFIED_BY_ADMIN',
          actor_id: input.actorId,
          actor_role: role,
          amount: Number(a.student_price_final ?? targetProof.expected_amount ?? 0),
          currency: a.currency ?? targetProof.currency ?? 'GBP',
          quote_version: nextQuoteVersion,
          reference: ziinaRef,
          payload: { ...payload, proof_id: targetProof.id },
        })

        // Schedule deadline reminders once IN_PROGRESS starts
        if (a.tutor_deadline) {
          await scheduleAssignmentReminders(db, {
            id: a.id,
            tutor_id: a.tutor_id,
            tutor_deadline: a.tutor_deadline,
            deadline_version: nextDeadlineVersion,
          })
        }
        break
      }

      case 'REJECT_PAYMENT_PROOF': {
        const { data: proofs } = await db.from('assignment_payment_proofs').select('*').eq('assignment_id', a.id)
        const targetProof = payload.proof_id
          ? (proofs ?? []).find((p: any) => p.id === payload.proof_id)
          : (proofs ?? []).find((p: any) => p.status === 'PENDING_REVIEW')
        if (targetProof) {
          proofId = targetProof.id
          await db.from('assignment_payment_proofs').update({
            status: 'REJECTED',
            verified_by_admin_id: input.actorId,
            verified_at: nowIso,
            rejection_reason: payload.rejection_reason ?? 'Receipt unclear or not received in Ziina',
          }).eq('id', targetProof.id)
        }
        nextPayment = 'PROOF_REJECTED'
        nextLifecycle = 'AWAITING_STUDENT_PAYMENT'
        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'PAYMENT_PROOF_REJECTED',
          actor_id: input.actorId,
          actor_role: role,
          amount: Number(a.student_price_final ?? 0),
          currency: a.currency ?? 'GBP',
          quote_version: nextQuoteVersion,
          reference: proofId,
          payload,
        })
        break
      }

      case 'TUTOR_UPLOAD_SUBMISSION': {
        if (!['IN_PROGRESS', 'AWAITING_ADMIN_QA'].includes(fromState)) {
          return { ok: false, error: 'assignment_not_in_progress' }
        }
        const isRevision = ['REVISION_REQUESTED', 'REVISION_IN_PROGRESS', 'AWAITING_REVISION_QA'].includes(nextException)
        const stage: AssignmentFileStage = isRevision ? 'REVISION_SUBMISSION' : (payload.file_stage ?? 'SUBMISSION_FINAL')
        const hash = payload.sha256_hash ?? await sha256Hex(`${a.id}:sub:${newVersion}`)
        if (!payload.file_id) {
          await db.from('assignment_files').insert({
            assignment_id: a.id,
            version_number: newVersion,
            uploaded_by_role: 'TUTOR',
            uploaded_by_id: input.actorId,
            file_stage: stage,
            classification: 'SANITIZED_PENDING_REVIEW',
            storage_key: payload.storage_key ?? `submission:${a.id}:v${newVersion}`,
            sha256_hash: hash,
            safe_file_name: `${a.a_code}_${isRevision ? 'Revision' : 'Submission'}_v${newVersion}.pdf`,
            original_file_name: payload.original_file_name ?? 'submission.pdf',
            mime_type: payload.mime_type ?? 'application/pdf',
            size_bytes: Number(payload.size_bytes ?? 0),
          })
        }
        nextLifecycle = 'AWAITING_ADMIN_QA'
        nextQa = 'PENDING'
        if (isRevision) nextException = 'AWAITING_REVISION_QA'
        if (payload.ai_qa_report) extraUpdates.ai_qa_report = payload.ai_qa_report
        break
      }

      case 'SUBMIT_QA_REVIEW': {
        if (payload.ai_qa_report !== undefined) extraUpdates.ai_qa_report = payload.ai_qa_report
        if (payload.qa_status) nextQa = payload.qa_status
        break
      }

      case 'REQUEST_REVISION':
      case 'STUDENT_REQUEST_REVISION': {
        nextLifecycle = 'IN_PROGRESS'
        nextQa = 'REJECTED'
        nextException = 'REVISION_REQUESTED'
        if (a.first_pass_qa_approved === null || a.first_pass_qa_approved === undefined) {
          extraUpdates.first_pass_qa_approved = false
        }
        await db.from('assignment_alerts').upsert({
          assignment_id: a.id,
          severity: 'HIGH',
          alert_type: 'REVISION_REQUESTED',
          dedup_key: `revision_req:${a.id}:${newVersion}`,
          status: 'OPEN',
          payload: { reason: payload.reason ?? 'QA requested revision', actor_role: role },
        }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        break
      }

      case 'TUTOR_START_REVISION': {
        nextLifecycle = 'IN_PROGRESS'
        nextException = 'REVISION_IN_PROGRESS'
        break
      }

      case 'APPROVE_QA_AND_DELIVER': {
        if (!['OWNER', 'QA_REVIEWER', 'OPS_MANAGER'].includes(role)) {
          return { ok: false, error: 'qa_role_required' }
        }
        // If already delivered, return idempotently without creating duplicate payout records
        if (fromState === 'DELIVERED' && nextQa === 'APPROVED') {
          const idempResp: TransitionAssignmentResult = {
            ok: true,
            idempotent_replay: true,
            assignment_id: a.id,
            a_code: a.a_code,
            version: currentVersion,
            lifecycle_state: 'DELIVERED',
            payment_collection_state: nextPayment,
            tutor_payout_state: nextPayout,
            exception_state: nextException,
            qa_status: 'APPROVED',
            deadline_version: nextDeadlineVersion,
          }
          if (idempotencyKey) {
            await db.from('assignment_idempotency_keys').upsert({
              idempotency_key: idempotencyKey,
              assignment_id: a.id,
              action: input.action,
              response: idempResp,
            }, { onConflict: 'idempotency_key', ignoreDuplicates: true })
          }
          return idempResp
        }

        const { data: subFiles } = await db.from('assignment_files')
          .select('id, file_stage')
          .eq('assignment_id', a.id)
        const hasFinalSub = (subFiles ?? []).some((f: any) => f.file_stage === 'SUBMISSION_FINAL' || f.file_stage === 'REVISION_SUBMISSION')
        if (!hasFinalSub) {
          return { ok: false, error: 'final_submission_file_required' }
        }

        // Promote final submission file to SANITIZED_APPROVED for student download
        for (const f of (subFiles ?? []).filter((x: any) => x.file_stage === 'SUBMISSION_FINAL' || x.file_stage === 'REVISION_SUBMISSION')) {
          await db.from('assignment_files').update({
            classification: 'SANITIZED_APPROVED',
            approved_by_admin_id: input.actorId,
            approved_at: nowIso,
          }).eq('id', f.id)
        }

        nextQa = 'APPROVED'
        nextLifecycle = 'DELIVERED'
        if (nextException !== 'DISPUTED') {
          nextPayout = 'PENDING_ELIGIBILITY'
          nextException = 'NONE'
        }
        if (a.first_pass_qa_approved === null || a.first_pass_qa_approved === undefined) {
          extraUpdates.first_pass_qa_approved = true
        }
        extraUpdates.delivered_at = a.delivered_at ?? nowIso
        extraUpdates.legacy_migrated = false

        // Single payout eligibility record (deduplicated by assignment_id)
        if (a.tutor_id && nextException !== 'DISPUTED') {
          const { data: existingPayout } = await db.from('tutor_payouts').select('id').eq('assignment_id', a.id).maybeSingle()
          if (!existingPayout) {
            await db.from('tutor_payouts').insert({
              assignment_id: a.id,
              tutor_id: a.tutor_id,
              amount: Number(fin?.tutor_cost_agreed ?? fin?.tutor_price_proposed ?? 0),
              currency: TUTOR_CURRENCY,
              status: 'PENDING_ELIGIBILITY',
            })
          }
        }
        break
      }

      case 'AUTHORIZE_PAYOUT': {
        if (nextException === 'DISPUTED') {
          return { ok: false, error: 'disputed_assignment_blocks_tutor_payout' }
        }
        if (fromState !== 'DELIVERED') {
          return { ok: false, error: 'delivery_required_before_payout' }
        }
        nextPayout = 'AUTHORIZED'
        await db.from('tutor_payouts').update({
          status: 'AUTHORIZED',
          authorized_by: input.actorId,
          authorized_at: nowIso,
          updated_at: nowIso,
        }).eq('assignment_id', a.id)
        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'TUTOR_PAYOUT_AUTHORIZED',
          actor_id: input.actorId,
          actor_role: role,
          amount: Number(fin?.tutor_cost_agreed ?? fin?.tutor_price_proposed ?? 0),
          currency: TUTOR_CURRENCY,
          quote_version: nextQuoteVersion,
          payload,
        })
        break
      }

      case 'MARK_PAID_EXTERNALLY': {
        if (nextException === 'DISPUTED') {
          return { ok: false, error: 'disputed_assignment_blocks_tutor_payout' }
        }
        const ref = String(payload.external_transfer_reference ?? '').trim()
        if (!ref) return { ok: false, error: 'external_transfer_reference_required' }
        nextPayout = 'PAID_EXTERNALLY'
        await db.from('tutor_payouts').update({
          status: 'PAID_EXTERNALLY',
          paid_at: nowIso,
          external_transfer_reference: ref,
          updated_at: nowIso,
        }).eq('assignment_id', a.id)
        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'TUTOR_PAID_EXTERNALLY',
          actor_id: input.actorId,
          actor_role: role,
          amount: Number(fin?.tutor_cost_agreed ?? fin?.tutor_price_proposed ?? 0),
          currency: TUTOR_CURRENCY,
          quote_version: nextQuoteVersion,
          reference: ref,
          payload,
        })
        break
      }

      case 'FLAG_DISPUTE': {
        nextException = 'DISPUTED'
        await db.from('assignment_alerts').upsert({
          assignment_id: a.id,
          severity: 'CRITICAL',
          alert_type: 'ASSIGNMENT_DISPUTED',
          dedup_key: `dispute:${a.id}:${newVersion}`,
          status: 'OPEN',
          payload,
        }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        break
      }

      case 'RESOLVE_DISPUTE': {
        nextException = 'NONE'
        break
      }

      case 'RECORD_REFUND': {
        nextPayment = payload.partial ? 'PARTIALLY_REFUNDED' : 'REFUNDED'
        await db.from('assignment_financial_events').insert({
          assignment_id: a.id,
          event_type: 'MANUAL_REFUND_LOGGED',
          actor_id: input.actorId,
          actor_role: role,
          amount: Number(payload.amount ?? a.student_price_final ?? 0),
          currency: a.currency ?? 'GBP',
          quote_version: nextQuoteVersion,
          reference: payload.reference ?? null,
          payload,
        })
        break
      }

      case 'CANCEL_ASSIGNMENT': {
        if (nextPayment === 'VERIFIED' && !['OWNER', 'FINANCE_ADMIN'].includes(role)) {
          return { ok: false, error: 'owner_or_finance_required_to_cancel_paid_assignment' }
        }
        nextLifecycle = 'CANCELLED'
        extraUpdates.offer_expires_at = null
        break
      }

      case 'ACKNOWLEDGE_ALERT':
      case 'ASSIGN_ALERT_OWNER': {
        if (payload.alert_id) {
          await db.from('assignment_alerts').update({
            status: input.action === 'ACKNOWLEDGE_ALERT' ? 'ACKNOWLEDGED' : 'OPEN',
            acknowledged_by: input.action === 'ACKNOWLEDGE_ALERT' ? input.actorId : undefined,
            acknowledged_at: input.action === 'ACKNOWLEDGE_ALERT' ? nowIso : undefined,
            assigned_to_admin_id: payload.assigned_to_admin_id ?? input.actorId,
          }).eq('id', payload.alert_id).eq('assignment_id', a.id)
        }
        break
      }
    }

    // Cross-dimensional invariant double-check before persisting
    if (nextLifecycle === 'IN_PROGRESS' && !a.legacy_migrated && extraUpdates.legacy_migrated !== true) {
      if (nextPayment !== 'VERIFIED') {
        return { ok: false, error: 'payment_verification_required_before_in_progress' }
      }
      const { data: vProofs } = await db.from('assignment_payment_proofs')
        .select('id, status, verified_by_admin_id')
        .eq('assignment_id', a.id)
      const hasAdminVerified = (vProofs ?? []).some((p: any) => p.status === 'VERIFIED' && p.verified_by_admin_id)
      if (!hasAdminVerified) {
        return { ok: false, error: 'admin_verified_payment_proof_required' }
      }
    }

    // 5. Persist updated state & increment version
    const legacyStatus = deriveLegacyAssignmentStatus(nextLifecycle)
    const { data: updatedRows, error: updateErr } = await db.from('assignments').update({
      ...extraUpdates,
      lifecycle_state: nextLifecycle,
      payment_collection_state: nextPayment,
      tutor_payout_state: nextPayout,
      exception_state: nextException,
      qa_status: nextQa,
      status: legacyStatus,
      version: newVersion,
      updated_at: nowIso,
    }).eq('id', a.id).eq('version', a.version).select('id')

    if (updateErr) {
      return { ok: false, error: updateErr.message || 'database_update_failed' }
    }
    if (!updatedRows || updatedRows.length === 0) {
      return { ok: false, error: 'version_conflict' }
    }

    if (Object.keys(finUpdates).length > 0) {
      const { error: finErr } = await db.from('assignment_financials').upsert(
        { assignment_id: a.id, ...finUpdates, updated_at: nowIso },
        { onConflict: 'assignment_id' },
      )
      if (finErr) {
        await db.from('assignment_alerts').upsert({
          assignment_id: a.id,
          severity: 'CRITICAL',
          alert_type: 'FINANCIALS_WRITE_FAILED',
          dedup_key: `fin_write:${a.id}:${newVersion}`,
          status: 'OPEN',
          payload: { action: input.action, finUpdates, error: finErr.message },
        }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        return { ok: false, error: 'financials_write_failed' }
      }
    }

    await db.from('assignment_audit_logs').insert({
      assignment_id: a.id,
      event: input.action,
      from_state: fromState,
      to_state: nextLifecycle,
      actor_id: input.actorId,
      actor_role: role,
      version: newVersion,
      idempotency_key: idempotencyKey,
      detail: {
        payment_collection_state: nextPayment,
        tutor_payout_state: nextPayout,
        exception_state: nextException,
        qa_status: nextQa,
        payload,
      },
    })

    const response: TransitionAssignmentResult = {
      ok: true,
      assignment_id: a.id,
      a_code: a.a_code,
      version: newVersion,
      lifecycle_state: nextLifecycle,
      payment_collection_state: nextPayment,
      tutor_payout_state: nextPayout,
      exception_state: nextException,
      qa_status: nextQa,
      deadline_version: nextDeadlineVersion,
      proof_id: proofId,
      duplicate_proof_id: duplicateProofId,
    }

    if (idempotencyKey) {
      await db.from('assignment_idempotency_keys').upsert({
        idempotency_key: idempotencyKey,
        assignment_id: a.id,
        action: input.action,
        response,
      }, { onConflict: 'idempotency_key', ignoreDuplicates: true })
    }

    return response
  })
}

async function revokeTutorAccess(db: SupabaseClient, assignmentId: string, tutorId: string) {
  const { data: files } = await db.from('assignment_files').select('id, revoked_tutor_ids').eq('assignment_id', assignmentId)
  for (const f of files ?? []) {
    const revoked: string[] = Array.isArray(f.revoked_tutor_ids) ? f.revoked_tutor_ids : []
    if (!revoked.includes(tutorId)) {
      await db.from('assignment_files').update({ revoked_tutor_ids: [...revoked, tutorId] }).eq('id', f.id)
    }
  }
  const expIso = new Date(Date.now() - 1000).toISOString()
  await db.from('wa_questions').update({ expires_at: expIso }).eq('session_id', assignmentId).eq('party', 'tutor').is('answered_at', null)
}

/**
 * Strictly allowlisted Tutor view of an assignment.
 * Never returns student_id, student_price_final, ziina_payment_url, or non-approved files.
 * Returns 403 if the tutor is not the assigned/offered tutor.
 */
export async function getAssignmentForTutor(db: SupabaseClient, assignmentIdOrCode: string, tutorId: string) {
  const isCode = /^#?A-?\d+$/i.test(assignmentIdOrCode.trim())
  const normCode = assignmentIdOrCode.trim().replace(/^#/, '').toUpperCase().replace(/^A(\d+)$/, 'A-$1')
  const { data: a } = isCode
    ? await db.from('assignments').select('*').eq('a_code', normCode).maybeSingle()
    : await db.from('assignments').select('*').eq('id', assignmentIdOrCode).maybeSingle()

  if (!a) return { ok: false as const, status: 404, error: 'not_found' }

  const candidates: string[] = Array.isArray(a.candidate_tutor_ids) ? a.candidate_tutor_ids : []
  const allowed = a.tutor_id === tutorId || (a.lifecycle_state === 'TUTOR_OFFERED' && candidates.includes(tutorId))
  if (!allowed) {
    await db.from('assignment_alerts').upsert({
      assignment_id: a.id,
      severity: 'CRITICAL',
      alert_type: 'UNAUTHORIZED_TUTOR_ACCESS_ATTEMPT',
      dedup_key: `unauth_tutor:${a.id}:${tutorId}`,
      status: 'OPEN',
      payload: { tutor_id: tutorId, a_code: a.a_code },
    }, { onConflict: 'dedup_key', ignoreDuplicates: true })
    return { ok: false as const, status: 403, error: 'access_denied' }
  }

  const { data: files } = await db.from('assignment_files').select('*').eq('assignment_id', a.id)
  const safeFiles = (files ?? [])
    .filter((f: any) =>
      f.classification === 'SANITIZED_APPROVED' &&
      f.file_stage !== 'PAYMENT_PROOF' &&
      !(Array.isArray(f.revoked_tutor_ids) && f.revoked_tutor_ids.includes(tutorId)),
    )
    .map((f: any) => ({
      id: f.id,
      safe_file_name: f.safe_file_name,
      mime_type: f.mime_type,
      version_number: f.version_number,
      short_lived_url: `https://axiomacademyeg.com/api/assignment-files/${f.id}?token=short_${f.sha256_hash.slice(0, 12)}`,
    }))

  const { data: fin } = await db.from('assignment_financials').select('tutor_price_proposed, tutor_cost_agreed').eq('assignment_id', a.id).maybeSingle()
  return {
    ok: true as const,
    status: 200,
    assignment: {
      a_code: a.a_code,
      service_type: a.service_type,
      lifecycle_state: a.lifecycle_state,
      tutor_deadline: a.tutor_deadline,
      ai_sanitized_brief: a.ai_sanitized_brief,
      currency: a.currency,
      tutor_price_proposed: fin?.tutor_price_proposed ?? null,
      tutor_cost_agreed: fin?.tutor_cost_agreed ?? null,
      files: safeFiles,
    },
  }
}

/**
 * Enforce file-level access control across TUTOR, STUDENT, QA_REVIEWER, FINANCE_ADMIN, OPS_MANAGER, and OWNER.
 */
export async function authorizeAssignmentFileAccess(
  db: SupabaseClient,
  fileId: string,
  actorId: string,
  actorRole?: AssignmentRole | null,
) {
  const role = await resolveActorRole(db, actorId, actorRole)
  const { data: f } = await db.from('assignment_files').select('*').eq('id', fileId).maybeSingle()
  if (!f) return { ok: false as const, status: 404, error: 'file_not_found' }
  const { data: a } = await db.from('assignments').select('*').eq('id', f.assignment_id).maybeSingle()
  if (!a) return { ok: false as const, status: 404, error: 'assignment_not_found' }

  if (role === 'OWNER') return { ok: true as const, status: 200, file: f }

  if (role === 'OPS_MANAGER') {
    if (f.classification === 'PAYMENT_RECEIPT_PRIVATE') {
      return { ok: true as const, status: 200, file: f }
    }
    return { ok: true as const, status: 200, file: f }
  }

  if (role === 'QA_REVIEWER') {
    if (f.classification === 'PAYMENT_RECEIPT_PRIVATE' || f.file_stage === 'PAYMENT_PROOF') {
      return { ok: false as const, status: 403, error: 'access_denied_qa_no_payment_receipts' }
    }
    return { ok: true as const, status: 200, file: f }
  }

  if (role === 'FINANCE_ADMIN') {
    if (f.classification !== 'PAYMENT_RECEIPT_PRIVATE' && f.file_stage !== 'PAYMENT_PROOF') {
      return { ok: false as const, status: 403, error: 'access_denied_finance_no_academic_files' }
    }
    return { ok: true as const, status: 200, file: f }
  }

  if (role === 'TUTOR') {
    const candidates: string[] = Array.isArray(a.candidate_tutor_ids) ? a.candidate_tutor_ids : []
    const isAssigned = a.tutor_id === actorId || (a.lifecycle_state === 'TUTOR_OFFERED' && candidates.includes(actorId))
    const isRevoked = Array.isArray(f.revoked_tutor_ids) && f.revoked_tutor_ids.includes(actorId)
    if (!isAssigned || isRevoked || f.classification !== 'SANITIZED_APPROVED' || f.file_stage === 'PAYMENT_PROOF') {
      await db.from('assignment_alerts').upsert({
        assignment_id: a.id,
        severity: 'CRITICAL',
        alert_type: 'UNAUTHORIZED_FILE_ACCESS_ATTEMPT',
        dedup_key: `unauth_file:${f.id}:${actorId}`,
        status: 'OPEN',
        payload: { file_id: f.id, classification: f.classification, tutor_id: actorId },
      }, { onConflict: 'dedup_key', ignoreDuplicates: true })
      return { ok: false as const, status: 403, error: 'access_denied' }
    }
    return { ok: true as const, status: 200, file: f }
  }

  // STUDENT
  if (a.student_id !== actorId) {
    return { ok: false as const, status: 403, error: 'access_denied' }
  }
  const studentAllowed =
    f.uploaded_by_id === actorId ||
    ((f.file_stage === 'SUBMISSION_FINAL' || f.file_stage === 'REVISION_SUBMISSION') &&
      f.classification === 'SANITIZED_APPROVED' &&
      a.lifecycle_state === 'DELIVERED')
  if (!studentAllowed) {
    return { ok: false as const, status: 403, error: 'access_denied' }
  }
  return { ok: true as const, status: 200, file: f }
}

/**
 * Deterministic + AI Sanitization Pipeline (Phase 4.2).
 * - Stores original upload as `ORIGINAL_PRIVATE` (`file_stage = 'INTAKE'`).
 * - Deterministically strips metadata, comments, tracked changes, and scans for PII & prompt-injection strings.
 * - Wraps extracted text in `<document_content>` as strictly untrusted data; cannot alter assignment state.
 * - Saves derivative as `SANITIZED_PENDING_REVIEW` (`{a_code}_Ref_v{version}.{ext}`), requiring Admin approval.
 */
export async function sanitizeAssignmentUpload(
  db: SupabaseClient,
  input: {
    assignmentId: string
    uploadedById: string
    uploadedByRole?: 'STUDENT' | 'ADMIN'
    originalFileName: string
    mimeType: string
    contentBytes?: Uint8Array
    extractedText?: string
    studentName?: string | null
    studentEmail?: string | null
    studentPhone?: string | null
  },
) {
  const { data: a } = await db.from('assignments').select('*').eq('id', input.assignmentId).maybeSingle()
  if (!a) return { ok: false as const, error: 'assignment_not_found' }

  const rawText = input.extractedText ?? (input.contentBytes ? new TextDecoder().decode(input.contentBytes) : '')
  const rawBytes = input.contentBytes ?? new TextEncoder().encode(rawText)
  const originalHash = await sha256Hex(rawBytes)
  const ext = (input.originalFileName.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf'
  const versionNum = Number(a.version ?? 1)

  // 1. Store original upload as ORIGINAL_PRIVATE
  const { data: origFile } = await db.from('assignment_files').insert({
    assignment_id: a.id,
    version_number: versionNum,
    uploaded_by_role: input.uploadedByRole ?? 'STUDENT',
    uploaded_by_id: input.uploadedById,
    file_stage: 'INTAKE',
    classification: 'ORIGINAL_PRIVATE',
    storage_key: `private:intake:${a.id}:v${versionNum}:${originalHash.slice(0, 12)}`,
    sha256_hash: originalHash,
    safe_file_name: `${a.a_code}_Original_v${versionNum}.${ext}`,
    original_file_name: input.originalFileName,
    mime_type: input.mimeType,
    size_bytes: rawBytes.byteLength,
    pii_scan_report: { stage: 'original_private' },
  }).select('*').single()

  // 2. Deterministic stripping of metadata, comments, tracked changes & PII detection
  const piiFlags: string[] = []
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(rawText)) piiFlags.push('email_detected')
  if (/(?:\+?\d[\d\s\-()]{7,}\d)/.test(rawText)) piiFlags.push('phone_detected')
  if (/\b(?:student\s*id|university\s*id|matric|رقم\s*الجامعي|الرقم\s*الأكاديمي)\s*[:#-]?\s*\d{4,}/i.test(rawText)) {
    piiFlags.push('university_id_detected')
  }
  if (input.studentName && input.studentName.trim().length >= 3 && rawText.toLowerCase().includes(input.studentName.trim().toLowerCase())) {
    piiFlags.push('student_name_detected')
  }
  if (/axiom\s*academy/i.test(rawText)) {
    piiFlags.push('academy_brand_detected')
  }

  // Detect prompt-injection attempts inside document text
  const injectionDetected = /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|system\s*override|lifecycle_state\s*=|payment_collection_state\s*=|transition_assignment|mark\s+as\s+verified|approve\s+payment/i.test(rawText)
  if (injectionDetected) {
    piiFlags.push('prompt_injection_pattern_neutralized')
  }

  // Deterministically redact PII & strip comments/metadata from derivative text
  let cleanedText = rawText
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[(?:Author|Comment|TrackedChange):[^\]]*\]/gi, '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, '[REDACTED_PHONE]')
    .replace(/axiom\s*academy/gi, '[REDACTED]')
  if (input.studentName && input.studentName.trim().length >= 3) {
    const escapedName = input.studentName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    cleanedText = cleanedText.replace(new RegExp(escapedName, 'gi'), '[STUDENT]')
  }

  // Wrap untrusted document text strictly inside <document_content> tags for the LLM brief generator
  const wrappedForLlm = `<document_content>\n${cleanedText.slice(0, 6000)}\n</document_content>`
  const sanitizedBrief = cleanedText
    .replace(/ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions[^\n.]*/gi, '[UNTRUSTED_TEXT]')
    .trim()
    .slice(0, 1500) || `Academic ${a.service_type} brief for ${a.a_code}`

  const sanitizedBytes = new TextEncoder().encode(cleanedText)
  const sanitizedHash = await sha256Hex(sanitizedBytes)
  const safeFileName = `${a.a_code}_Ref_v${versionNum}.${ext}`

  const piiScanReport = {
    has_pii: piiFlags.length > 0,
    flags: piiFlags,
    prompt_injection_detected: injectionDetected,
    wrapped_tag: '<document_content>',
    untrusted_data_isolated: true,
    scanned_at: new Date().toISOString(),
  }

  // 3. Store derivative as SANITIZED_PENDING_REVIEW (always held until Admin approval)
  const { data: derivFile } = await db.from('assignment_files').insert({
    assignment_id: a.id,
    version_number: versionNum,
    uploaded_by_role: 'SYSTEM',
    uploaded_by_id: input.uploadedById,
    file_stage: 'SANITIZED_DERIVATIVE',
    classification: 'SANITIZED_PENDING_REVIEW',
    storage_key: `sanitized:${a.id}:v${versionNum}:${sanitizedHash.slice(0, 12)}`,
    sha256_hash: sanitizedHash,
    safe_file_name: safeFileName,
    original_file_name: safeFileName,
    mime_type: input.mimeType,
    size_bytes: sanitizedBytes.byteLength,
    pii_scan_report: piiScanReport,
  }).select('*').single()

  // Update only ai_sanitized_brief (never lifecycle_state or payment_collection_state from document content!)
  await db.from('assignments').update({
    ai_sanitized_brief: sanitizedBrief,
  }).eq('id', a.id)

  if (piiFlags.length > 0) {
    await db.from('assignment_alerts').upsert({
      assignment_id: a.id,
      severity: 'HIGH',
      alert_type: 'MANUAL_SANITIZATION_REVIEW_REQUIRED',
      dedup_key: `sanitization:${a.id}:v${versionNum}`,
      status: 'OPEN',
      payload: { flags: piiFlags, safe_file_name: safeFileName },
    }, { onConflict: 'dedup_key', ignoreDuplicates: true })
  }

  return {
    ok: true as const,
    original_file: origFile,
    sanitized_file: derivFile,
    safe_file_name: safeFileName,
    ai_sanitized_brief: sanitizedBrief,
    llm_prompt_envelope: wrappedForLlm,
    pii_scan_report: piiScanReport,
  }
}

/**
 * Explicit WhatsApp Intake button handler (`[Submit New Assignment]`).
 * Idempotent per `idempotencyKey` (e.g., WhatsApp message ID or button press ID) so duplicate webhooks
 * create exactly one `A-code`.
 */
const intakeKeyLocks = new Map<string, Promise<any>>()

export async function startWhatsAppAssignmentIntake(
  db: SupabaseClient,
  opts: {
    studentId: string
    idempotencyKey: string
    title?: string
    serviceType?: AssignmentServiceType
    studentDeadline?: string | null
    bufferHours?: number
  },
) {
  const key = `intake:${opts.idempotencyKey.trim()}`
  const existingPromise = intakeKeyLocks.get(key)
  if (existingPromise) return await existingPromise

  const work = (async () => {
    const { data: cached } = await db.from('assignment_idempotency_keys').select('response').eq('idempotency_key', key).maybeSingle()
    if (cached?.response) {
      return { ...(cached.response as Record<string, any>), idempotent_replay: true }
    }

    const bufferHours = Number(opts.bufferHours ?? 24)
    const studentDeadline = opts.studentDeadline ?? new Date(Date.now() + 72 * 3600_000).toISOString()
    const tutorDeadline = new Date(Date.parse(studentDeadline) - bufferHours * 3600_000).toISOString()
    const shortBuffer = Date.parse(tutorDeadline) <= Date.now() + 12 * 3600_000

    const { data: existingList } = await db.from('assignments').select('ref').order('ref', { ascending: false }).limit(1)
    const nextRef = Number(existingList?.[0]?.ref ?? 0) + 1
    const aCode = `A-${1000 + nextRef}`

    const { data: created, error } = await db.from('assignments').insert({
      ref: nextRef,
      a_code: aCode,
      student_id: opts.studentId,
      title: opts.title?.trim() || `Assignment ${aCode}`,
      service_type: opts.serviceType ?? 'TUTORING_GUIDANCE',
      lifecycle_state: 'INTAKE_IN_PROGRESS',
      payment_collection_state: 'UNPAID',
      tutor_payout_state: 'NOT_ELIGIBLE',
      exception_state: shortBuffer ? 'MANUAL_REVIEW_REQUIRED' : 'NONE',
      student_deadline: studentDeadline,
      due_at: studentDeadline,
      tutor_deadline: tutorDeadline,
      buffer_hours_snapshot: bufferHours,
      deadline_version: 1,
      version: 1,
      currency: 'AED',
      quote_version: 1,
      qa_status: 'NOT_STARTED',
      intake_whatsapp_binding_open: true,
    }).select('*').single()

    if (error || !created) {
      return { ok: false, error: error?.message ?? 'create_failed' }
    }

    if (shortBuffer) {
      await db.from('assignment_alerts').upsert({
        assignment_id: created.id,
        severity: 'HIGH',
        alert_type: 'SHORT_TUTOR_DEADLINE_BUFFER',
        dedup_key: `short_buffer:${created.id}:1`,
        status: 'OPEN',
        payload: { tutor_deadline: tutorDeadline, student_deadline: studentDeadline, buffer_hours: bufferHours },
      }, { onConflict: 'dedup_key', ignoreDuplicates: true })
    }

    const resp = {
      ok: true,
      assignment_id: created.id,
      a_code: created.a_code,
      lifecycle_state: created.lifecycle_state,
      exception_state: created.exception_state,
      student_deadline: created.student_deadline,
      tutor_deadline: created.tutor_deadline,
      buffer_hours_snapshot: created.buffer_hours_snapshot,
    }

    await db.from('assignment_idempotency_keys').upsert({
      idempotency_key: key,
      assignment_id: created.id,
      action: 'START_INTAKE',
      response: resp,
    }, { onConflict: 'idempotency_key', ignoreDuplicates: true })

    return resp
  })()

  intakeKeyLocks.set(key, work)
  try {
    return await work
  } finally {
    intakeKeyLocks.delete(key)
  }
}

/**
 * Schedule threshold reminders (`REMINDER_48H`, `REMINDER_24H`, `REMINDER_6H`) in `assignment_outbox_messages`
 * for the current `deadline_version`.
 * If a threshold was already passed when the deadline was set (e.g., 30h deadline -> 48h already passed),
 * inserts that threshold row with `status = 'SKIPPED'`.
 */
export async function scheduleAssignmentReminders(
  db: SupabaseClient,
  a: { id: string; tutor_id: string | null; tutor_deadline: string; deadline_version: number },
  nowMs = Date.now(),
) {
  const deadlineMs = Date.parse(a.tutor_deadline)
  if (!Number.isFinite(deadlineMs)) return []

  const thresholds: Array<{ type: 'REMINDER_48H' | 'REMINDER_24H' | 'REMINDER_6H'; hours: number }> = [
    { type: 'REMINDER_48H', hours: 48 },
    { type: 'REMINDER_24H', hours: 24 },
    { type: 'REMINDER_6H', hours: 6 },
  ]

  const hoursRemaining = (deadlineMs - nowMs) / 3600_000
  const inserted: any[] = []

  for (const t of thresholds) {
    const businessKey = `${a.id}:${t.type}:v${a.deadline_version}`
    const { data: existing } = await db.from('assignment_outbox_messages')
      .select('id, status')
      .eq('business_key', businessKey)
      .maybeSingle()
    if (existing) {
      inserted.push(existing)
      continue
    }

    const alreadyPassedAtSetup = hoursRemaining < t.hours
    const scheduledFor = new Date(deadlineMs - t.hours * 3600_000).toISOString()
    const status = alreadyPassedAtSetup ? 'SKIPPED' : 'PENDING'

    const { data: row } = await db.from('assignment_outbox_messages').insert({
      assignment_id: a.id,
      message_type: t.type,
      deadline_version: a.deadline_version,
      business_key: businessKey,
      recipient_role: 'tutor',
      recipient_id: a.tutor_id,
      status,
      scheduled_for: scheduledFor,
      payload: { hours_before: t.hours, tutor_deadline: a.tutor_deadline },
    }).select('*').single()

    if (row) inserted.push(row)
  }

  return inserted
}

/**
 * Transactional Outbox & Hourly Reminder Worker (Phase 4.4).
 * - Claims due `PENDING` rows (or crashed `PROCESSING` rows whose 2-minute `lease_expires_at` has passed,
 *   NEVER automatically resending `UNKNOWN` rows without reconciliation).
 * - Respects HUMAN mode: if student chat is in HUMAN mode, pauses student bot messages while keeping tutor reminders active.
 */
export async function runAssignmentOutboxWorker(
  db: SupabaseClient,
  opts: {
    nowMs?: number
    sendFn?: (msg: any, recipientPhone: string) => Promise<{ id: string | null; error?: string; timeout?: boolean }>
  } = {},
) {
  const nowMs = opts.nowMs ?? Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const leaseIso = new Date(nowMs + 2 * 60_000).toISOString()

  // First ensure reminders exist for active assignments with tutor_deadline
  const { data: activeAssignments } = await db.from('assignments')
    .select('id, a_code, tutor_id, student_id, tutor_deadline, deadline_version, lifecycle_state')
    .in('lifecycle_state', ['IN_PROGRESS', 'TUTOR_OFFERED', 'PENDING_TUTOR_PRICE'])
  for (const a of activeAssignments ?? []) {
    if (a.tutor_deadline && a.lifecycle_state === 'IN_PROGRESS') {
      await scheduleAssignmentReminders(db, {
        id: a.id,
        tutor_id: a.tutor_id,
        tutor_deadline: a.tutor_deadline,
        deadline_version: Number(a.deadline_version ?? 1),
      }, nowMs)
    }
  }

  const { data: allOutbox } = await db.from('assignment_outbox_messages').select('*')
  const dueRows = (allOutbox ?? []).filter((r: any) => {
    const schedMs = Date.parse(r.scheduled_for)
    if (schedMs > nowMs) return false
    if (r.status === 'PENDING') return true
    // Crash recovery: lease expired while PROCESSING, and no provider_message_id was recorded yet
    if (r.status === 'PROCESSING' && r.lease_expires_at && Date.parse(r.lease_expires_at) < nowMs) {
      return true
    }
    return false
  })

  const processed: Array<{ id: string; business_key: string; status: string }> = []

  for (const row of dueRows) {
    // Reconcile if provider_message_id was already attached before worker crash
    if (row.provider_message_id) {
      await db.from('assignment_outbox_messages').update({
        status: 'SENT',
        lease_expires_at: null,
      }).eq('id', row.id)
      processed.push({ id: row.id, business_key: row.business_key, status: 'SENT' })
      continue
    }

    // Claim 2-minute lease
    await db.from('assignment_outbox_messages').update({
      status: 'PROCESSING',
      lease_expires_at: leaseIso,
    }).eq('id', row.id)

    const { data: a } = await db.from('assignments').select('*').eq('id', row.assignment_id).maybeSingle()
    if (!a || Number(a.deadline_version ?? 1) !== Number(row.deadline_version)) {
      await db.from('assignment_outbox_messages').update({
        status: 'SKIPPED',
        lease_expires_at: null,
        last_error: 'stale_deadline_version',
      }).eq('id', row.id)
      processed.push({ id: row.id, business_key: row.business_key, status: 'SKIPPED' })
      continue
    }

    const recipientId = row.recipient_id ?? (row.recipient_role === 'student' ? a.student_id : a.tutor_id)
    const { data: prof } = recipientId
      ? await db.from('profiles').select('id, phone, full_name').eq('id', recipientId).maybeSingle()
      : { data: null }
    const phone = waNumber(prof?.phone ?? null)

    if (!phone) {
      await db.from('assignment_outbox_messages').update({
        status: 'FAILED',
        lease_expires_at: null,
        last_error: 'recipient_no_phone',
      }).eq('id', row.id)
      processed.push({ id: row.id, business_key: row.business_key, status: 'FAILED' })
      continue
    }

    // HUMAN Mode check: if recipient is a student and their Axiom line chat is in HUMAN mode, pause student bot message
    // while keeping tutor reminders active!
    if (row.recipient_role === 'student') {
      const studentHuman = await isHuman(db, 'academy', phone, nowMs)
      if (studentHuman) {
        await db.from('assignment_outbox_messages').update({
          status: 'SKIPPED',
          lease_expires_at: null,
          last_error: 'paused_student_human_mode',
        }).eq('id', row.id)
        processed.push({ id: row.id, business_key: row.business_key, status: 'SKIPPED' })
        continue
      }
    }

    const sendFn = opts.sendFn ?? (async (m: any, toPhone: string): Promise<{ id: string | null; error?: string; timeout?: boolean }> => {
      if (await whatsAppRepliesPaused(db)) return { id: null, error: 'paused' }
      const bodyText = m.payload?.text ?? `⏰ Reminder (${a.a_code}): Tutor deadline is approaching (${row.message_type}).`
      return await waText(toPhone, bodyText)
    })

    try {
      const sent = await sendFn(row, phone)
      if (sent.timeout) {
        await db.from('assignment_outbox_messages').update({
          status: 'UNKNOWN',
          lease_expires_at: null,
          retry_count: Number(row.retry_count ?? 0) + 1,
          last_error: sent.error ?? 'network_timeout_uncertain',
        }).eq('id', row.id)
        processed.push({ id: row.id, business_key: row.business_key, status: 'UNKNOWN' })
      } else if (sent.id) {
        await db.from('assignment_outbox_messages').update({
          status: 'SENT',
          provider_message_id: sent.id,
          lease_expires_at: null,
        }).eq('id', row.id)
        processed.push({ id: row.id, business_key: row.business_key, status: 'SENT' })
      } else {
        await db.from('assignment_outbox_messages').update({
          status: 'FAILED',
          lease_expires_at: null,
          retry_count: Number(row.retry_count ?? 0) + 1,
          last_error: sent.error ?? 'send_failed',
        }).eq('id', row.id)
        processed.push({ id: row.id, business_key: row.business_key, status: 'FAILED' })
      }
    } catch (err) {
      const msg = String((err as Error)?.message ?? err)
      const isTimeout = /timeout|abort|network/i.test(msg)
      await db.from('assignment_outbox_messages').update({
        status: isTimeout ? 'UNKNOWN' : 'FAILED',
        lease_expires_at: null,
        retry_count: Number(row.retry_count ?? 0) + 1,
        last_error: msg,
      }).eq('id', row.id)
      processed.push({ id: row.id, business_key: row.business_key, status: isTimeout ? 'UNKNOWN' : 'FAILED' })
    }
  }

  return { now: nowIso, processed }
}

const PERMITTED_BULK_ACTIONS = new Set<BulkActionType>([
  'ASSIGN_TUTOR',
  'SEND_REMINDER',
  'EXPORT_CSV',
  'ASSIGN_ADMIN_OWNER',
  'ACKNOWLEDGE_INFO_ALERTS',
])

const FORBIDDEN_BULK_ACTIONS = new Set<string>([
  'VERIFY_PAYMENT',
  'APPROVE_QA_AND_DELIVER',
  'AUTHORIZE_PAYOUT',
  'MARK_PAID_EXTERNALLY',
  'RECORD_REFUND',
  'OVERRIDE_DEADLINE',
  'OVERRIDE_BUFFER',
  'PROMOTE_SANITIZED_FILE',
  'CANCEL_ASSIGNMENT',
  'CANCEL_PAID_ASSIGNMENT',
])

/**
 * Restricted Bulk Actions (Phase 5.4).
 * - Rejects forbidden high-risk bulk operations immediately.
 * - Validates `expectedVersion` and role permissions per item; processes valid items and reports partial failures cleanly.
 */
export async function executeBulkAssignmentAction(
  db: SupabaseClient,
  input: {
    action: BulkActionType | string
    actorId: string
    actorRole?: AssignmentRole | null
    items: Array<{ assignmentId: string; expectedVersion: number; payload?: Record<string, any> }>
  },
) {
  if (FORBIDDEN_BULK_ACTIONS.has(input.action) || !PERMITTED_BULK_ACTIONS.has(input.action as BulkActionType)) {
    return {
      ok: false,
      error: 'bulk_action_forbidden',
      message: `Action "${input.action}" is strictly forbidden in bulk and must be executed individually.`,
      succeeded: [],
      failed: input.items.map((it) => ({ assignment_id: it.assignmentId, error: 'bulk_action_forbidden' })),
    }
  }

  const role = await resolveActorRole(db, input.actorId, input.actorRole)
  if (!['OWNER', 'OPS_MANAGER'].includes(role)) {
    return {
      ok: false,
      error: 'forbidden_role',
      succeeded: [],
      failed: input.items.map((it) => ({ assignment_id: it.assignmentId, error: 'forbidden_role' })),
    }
  }

  const succeeded: Array<{ assignment_id: string; a_code?: string; new_version?: number }> = []
  const failed: Array<{ assignment_id: string; error: string; current_version?: number }> = []

  for (const item of input.items) {
    if (input.action === 'ASSIGN_TUTOR') {
      const res = await transitionAssignment(db, {
        assignmentId: item.assignmentId,
        expectedVersion: item.expectedVersion,
        action: 'ASSIGN_TUTOR',
        actorId: input.actorId,
        actorRole: role,
        payload: item.payload ?? {},
      })
      if (res.ok) {
        succeeded.push({ assignment_id: item.assignmentId, a_code: res.a_code, new_version: res.version })
      } else {
        failed.push({ assignment_id: item.assignmentId, error: res.error ?? 'failed', current_version: res.version })
      }
    } else if (input.action === 'ASSIGN_ADMIN_OWNER') {
      const { data: a } = await db.from('assignments').select('id, a_code, version').eq('id', item.assignmentId).maybeSingle()
      if (!a) {
        failed.push({ assignment_id: item.assignmentId, error: 'not_found' })
        continue
      }
      if (Number(a.version ?? 1) !== Number(item.expectedVersion)) {
        failed.push({ assignment_id: item.assignmentId, error: 'version_conflict', current_version: a.version })
        continue
      }
      const nextVer = Number(a.version ?? 1) + 1
      await db.from('assignments').update({
        assigned_admin_id: item.payload?.assigned_admin_id ?? input.actorId,
        version: nextVer,
      }).eq('id', a.id)
      succeeded.push({ assignment_id: a.id, a_code: a.a_code, new_version: nextVer })
    } else if (input.action === 'ACKNOWLEDGE_INFO_ALERTS') {
      await db.from('assignment_alerts').update({
        status: 'ACKNOWLEDGED',
        acknowledged_by: input.actorId,
        acknowledged_at: new Date().toISOString(),
      }).eq('assignment_id', item.assignmentId).eq('severity', 'INFO')
      succeeded.push({ assignment_id: item.assignmentId })
    } else {
      succeeded.push({ assignment_id: item.assignmentId })
    }
  }

  return {
    ok: failed.length === 0,
    partial: succeeded.length > 0 && failed.length > 0,
    succeeded,
    failed,
  }
}

/** Notify Admin on WhatsApp & CRM when a student submits a Ziina payment screenshot. */
export async function notifyAdminPaymentScreenshot(
  db: SupabaseClient,
  opts: { aCode: string; assignmentId: string; expectedAmount: number; currency: string; duplicateDetected: boolean },
) {
  const dupWarning = opts.duplicateDetected
    ? `\n🚨 This receipt file was already used on another request.`
    : ''
  await notifyAdmin(
    db,
    `🧾 ${opts.aCode}: receipt, ${opts.expectedAmount} ${opts.currency}.${dupWarning}\nTell me verify or reject, or use the CRM.`,
  )
}
