import { emailShell } from './email-shell.ts'
import { hasAdminApproval, requireAdminApproval } from './session-approval.ts'
import { computeOfferSla, logSessionAudit, type SlaLabel } from './session-sla.ts'
import { firstName, meetingTopic, personalLinks, registrantEmail } from './zoom-links.ts'
import { notifySessionTutor, type TutorNotificationResult } from './session-tutor.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { notifyAdmin, waNumber } from './relay.ts'
import { pushUser } from './push.ts'
import { activeHosts, alertZoomClash, pickZoomHost, type Host } from './zoom-capacity.ts'
// Tutor assignment starts negotiation; only an approved revision can create Zoom and confirm the student.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

let zoomScope: string | null = null
/** Scopes of the last Zoom token (stored by the capacity sync, so the admin can see what the app may do). */
export const lastZoomScope = () => zoomScope

export async function zoomToken() {
  const id = Deno.env.get('ZOOM_ACCOUNT_ID'), cid = Deno.env.get('ZOOM_CLIENT_ID'), sec = Deno.env.get('ZOOM_CLIENT_SECRET')
  if (!id || !cid || !sec) throw new Error('zoom_not_configured')
  const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(id)}`, {
    method: 'POST', headers: { Authorization: `Basic ${btoa(`${cid}:${sec}`)}` },
  })
  const d = await r.json()
  if (!d.access_token) throw new Error(`zoom_auth: ${d.reason ?? d.error ?? r.status}`)
  zoomScope = typeof d.scope === 'string' ? d.scope : null
  return d.access_token as string
}

function when(iso: string, tz: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

/** The most tutors one request can be offered to at once; the first to answer wins, the rest are told. */
export const MAX_RACE_TUTORS = 6

/**
 * Checkpoint 1: Assign 1 tutor OR 2–6 tutors simultaneously ("Urgent Race Mode") and start negotiation
 * with Dynamic SLA Timer (`offer_expires_at`). Never creates Zoom or confirms the student.
 */
export async function assignSessionTutor(
  db: SupabaseClient,
  session_id: string,
  opts: {
    tutorId?: string | null
    tutorIds?: string[] | null
    slaOverride?: SlaLabel | null
    notes?: string
    lang?: 'ar' | 'en'
    nowMs?: number
  } = {},
) {
  const { data: s } = await db.from('sessions').select('*').eq('id', session_id).maybeSingle()
  if (!s) return { ok: false, error: 'not_found' }
  const nowMs = opts.nowMs ?? Date.now()
  if (Date.parse(s.starts_at) <= nowMs) return { ok: false, error: 'session_ended' }
  const rawList = (opts.tutorIds ?? []).filter(Boolean)
  const candidateIds = [...new Set(rawList.length ? rawList.slice(0, MAX_RACE_TUTORS) : [opts.tutorId || s.tutor_id].filter(Boolean) as string[])]
  const tutorId = candidateIds[0]
  if (!tutorId) return { ok: false, error: 'tutor_required' }
  if (!['requested', 'scheduled'].includes(s.status)) return { ok: false, error: 'invalid_session' }
  if (s.admin_approval_status === 'APPROVED') return { ok: false, error: 'already_approved' }

  const sla = computeOfferSla(s.starts_at, nowMs, opts.slaOverride ?? null)
  const { error } = await db.from('sessions').update({
    tutor_id: tutorId,
    candidate_tutor_ids: candidateIds,
    offered_tutor_ids: [...new Set([...((s.offered_tutor_ids as string[] | null) ?? []), ...candidateIds])],
    lifecycle_state: 'TUTOR_OFFERED',
    offer_expires_at: sla.expiresAt,
    offer_nudge_at: sla.nudgeAt,
    offer_nudge_sent_at: null,
    offer_sla_label: sla.label,
    ...(typeof opts.notes === 'string' ? { notes: opts.notes.trim() || null } : {}),
  }).eq('id', session_id)
  if (error) return { ok: false, error: error.message }

  const { data: c, error: startError } = await db.rpc('coordinate_session', {
    p_session: session_id,
    p_actor: s.status === 'requested' ? s.student_id : null,
    p_revision: 0,
    p_action: 'start',
  })
  if (startError || !c?.ok) return { ok: false, error: 'coordination_start_failed' }

  const raceNotifications: Record<string, TutorNotificationResult> = {}
  let primaryNotification: TutorNotificationResult = { ok: false, error: 'not_sent' }
  for (const tid of candidateIds) {
    const res = await notifySessionTutor(db, session_id, tid, opts.lang ?? 'ar')
    raceNotifications[tid] = res
    if (tid === tutorId) primaryNotification = res
  }

  return {
    ok: true,
    zoom_link: null,
    emailed: false,
    awaiting_tutor: true,
    zoom_error: null,
    tutor_notification: primaryNotification,
    race_notifications: raceNotifications,
    candidate_tutor_ids: candidateIds,
    offer_expires_at: sla.expiresAt,
    offer_nudge_at: sla.nudgeAt,
    offer_sla_label: sla.label,
  }
}

/**
 * Checkpoint 2: Final Admin Approval & Deferred Link.
 * Creates the Zoom meeting and stores `zoom_meeting_id`, `student_join_url`, and `tutor_join_url` in DB.
 * CRITICAL: The immediate confirmation email/message confirms the schedule ONLY and states that
 * the clickable Zoom link will be delivered 5 minutes before start time.
 */
/** True only when an admin has recorded one of the 4 valid payment choices required before confirming. */
export function hasValidPaymentChoice(s: Record<string, unknown> | null | undefined): boolean {
  if (!s) return false
  const pay = String(s.payment_state ?? 'none')
  if (pay === 'paid') return Number(s.payment_amount) > 0 && Boolean(s.payment_verified_by && s.paid_at)
  if (pay === 'trial') return s.is_trial === true && s.trial_minutes === 20
  if (pay === 'pay_later') return Number(s.payment_amount ?? 0) > 0 || Number(s.owed_hours ?? 0) > 0
  if (pay === 'free') return Boolean(String(s.free_reason ?? '').trim())
  return false
}

export async function confirmSession(
  db: SupabaseClient,
  session_id: string,
  opts: {
    tutorId?: string | null
    notes?: string
    zoomLink?: string | null
    lang?: 'ar' | 'en'
    coordinationFinal?: boolean
    coordinationRevision?: number
  } = {},
) {
  const { data: s } = await db.from('sessions').select('*').eq('id', session_id).maybeSingle()
  if (!s) return { ok: false, error: 'not_found' }
  if (!hasAdminApproval(s)) return { ok: false, error: 'admin_approval_required' }
  if (!opts.coordinationFinal || opts.coordinationRevision !== s.admin_approval_revision) return { ok: false, error: 'approved_revision_required' }
  // Payment-choice guard runs ONLY at confirmation; already-confirmed sessions keep their Zoom and reminders.
  if (s.schedule_state !== 'confirmed' && !hasValidPaymentChoice(s)) return { ok: false, error: 'payment_choice_required' }
  if (Date.parse(s.starts_at) <= Date.now()) return { ok: false, error: 'session_ended' }
  if (opts.coordinationFinal && (s.status !== 'scheduled' || s.schedule_state !== 'applying')) return { ok: false, error: 'stale_coordination' }
  const tutorId = opts.tutorId || s.tutor_id
  if (!tutorId) return { ok: false, error: 'tutor_required' }
  const [{ data: student }, { data: subject }] = await Promise.all([
    db.from('profiles').select('full_name, email, timezone').eq('id', s.student_id).maybeSingle(),
    s.subject_id ? db.from('subjects').select('title, course_code').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const title = subject?.title ?? 'Tutoring session'
  const { data: claimed, error: claimError } = await db.rpc('claim_session_confirmation', { p_session: session_id, p_revision: opts.coordinationRevision })
  if (claimError || claimed !== true) return { ok: false, error: 'confirmation_already_claimed' }

  // 1) Zoom: a link typed by the admin wins; otherwise create the meeting, or move the existing one.
  let zoomLink: string | null = (typeof opts.zoomLink === 'string' && opts.zoomLink.trim()) || (opts.coordinationFinal && !s.zoom_meeting_id ? (s.student_join_url ?? s.zoom_link) : null)
  let meetingId: string | null = s.zoom_meeting_id
  let zoomError: string | null = null
  let passcode: string | null = s.zoom_passcode ?? null
  let tutorLink: string | null = s.tutor_join_url ?? s.tutor_zoom_link ?? null
  let zoomHost: Host | null = null, zoomClash: string[] | null = null, createdOnHost = false

  if (s.is_test && !zoomLink) {
    meetingId = meetingId || `sim-zm-${session_id.slice(0, 8)}`
    zoomLink = `https://zoom.us/w/${meetingId}?tk=student_${s.student_id.slice(0, 6)}`
    tutorLink = `https://zoom.us/w/${meetingId}?tk=tutor_${String(tutorId).slice(0, 6)}`
    passcode = '123456'
  } else if (!zoomLink) {
    try {
      await requireAdminApproval(db, session_id, opts.coordinationRevision)
      const token = await zoomToken()
      // One meeting per Zoom host at a time: take a host that is free at this time (scenario 59).
      // Advisory only: if the capacity check fails, the meeting still goes on the main account.
      let pick: Awaited<ReturnType<typeof pickZoomHost>> | null = null, hosts: Host[] = []
      try {
        pick = await pickZoomHost(db, session_id, s.starts_at, s.duration ?? 60, s.zoom_host_id)
        const h = await activeHosts(db)
        hosts = Array.isArray(h) ? h : []
      } catch (e) { pick = null; console.error('[zoom] capacity check', e) }
      zoomHost = pick?.host ?? null
      if (pick && !pick.free) zoomClash = pick.clashWith
      // The meeting sits on a busy host while another host is free: recreate it there.
      const currentHost = hosts.find((h) => h.id === s.zoom_host_id) ?? hosts[0] ?? null
      if (meetingId && pick?.free && zoomHost && currentHost && zoomHost.id !== currentHost.id) {
        await fetch(`https://api.zoom.us/v2/meetings/${meetingId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => null)
        meetingId = null; zoomLink = null
      } else if (meetingId) zoomHost = currentHost                       // an existing meeting stays on its host
      const body = {
        // Tutors join this meeting, so the title must not name the academy.
        topic: meetingTopic(title),
        type: 2, start_time: s.starts_at, duration: s.duration, timezone: 'UTC',
        settings: { join_before_host: true, jbh_time: 15, waiting_room: false, mute_upon_entry: true, auto_recording: 'cloud', meeting_authentication: false },
      }
      if (meetingId) {
        const r = await fetch(`https://api.zoom.us/v2/meetings/${meetingId}`, { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        if (r.status === 404) meetingId = null                       // deleted in Zoom → make a new one
        else if (!r.ok) throw new Error(`zoom_update: ${r.status}`)
        else zoomLink = s.student_join_url ?? s.zoom_link
      }
      if (!meetingId || !zoomLink) {
        const r = await fetch(`https://api.zoom.us/v2/users/${encodeURIComponent(zoomHost?.zoom_user_id ?? 'me')}/meetings`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        const m = await r.json()
        if (!m.join_url) throw new Error(`zoom_create: ${m.message ?? r.status}`)
        createdOnHost = true
        zoomLink = m.join_url; meetingId = String(m.id); passcode = m.password ?? null
      }
      // Personal tracked links for each side (falls back to the shared link).
      if (meetingId && !zoomError) {
        const { data: people } = await db.from('profiles').select('id, full_name, email').in('id', [tutorId, s.student_id])
        const links = await personalLinks(db, token, meetingId, session_id, 1, zoomLink, (people ?? []).find((p) => p.id === tutorId) ?? null, (people ?? []).find((p) => p.id === s.student_id) ?? null)
          .catch(() => ({ tutor: null, student: null }))
        if (links.student) zoomLink = links.student
        tutorLink = links.tutor ?? zoomLink
      }
    } catch (e) {
      zoomError = String((e as Error).message ?? e)              // still confirm; the admin sees the warning
    }
  } else if (!tutorLink) {
    tutorLink = zoomLink
  }

  if (opts.coordinationFinal && zoomError) return { ok: false, error: 'zoom_sync_failed', zoom_error: zoomError }

  // 2) Save: scheduled + CONFIRMED + tutor + stored Zoom URLs (deferred dispatch until T-5m).
  let save = db.from('sessions').update({
    status: 'scheduled',
    lifecycle_state: 'CONFIRMED',
    tutor_id: opts.tutorId || s.tutor_id,
    zoom_link: zoomLink,
    tutor_zoom_link: tutorLink,
    student_join_url: zoomLink,
    tutor_join_url: tutorLink,
    zoom_meeting_id: meetingId,
    zoom_passcode: passcode,
    ...(createdOnHost && zoomHost ? { zoom_host_id: zoomHost.id } : {}),
    ...(zoomClash ? {} : { zoom_conflict_at: null }),
    ...(typeof opts.notes === 'string' ? { notes: opts.notes.trim() || null } : {}),
  }).eq('id', session_id)
  if (opts.coordinationFinal) save = save.eq('status', 'scheduled').eq('schedule_state', 'applying').eq('starts_at', s.starts_at).eq('tutor_id', tutorId).eq('admin_approval_status', 'APPROVED').eq('admin_approval_revision', opts.coordinationRevision)
  const { data: saved, error: upErr } = await save.select('id')
  if (!upErr && !saved?.length) return { ok: false, error: 'stale_coordination' }
  if (upErr) return { ok: false, error: upErr.message }
  if (zoomClash && !s.is_test) await alertZoomClash(db, s, zoomClash).catch((e) => console.error('[zoom] clash alert', e))
  if (opts.coordinationFinal && !s.is_test) {
    const tz = s.student_timezone ?? student?.timezone ?? 'Africa/Cairo'
    const at = (l: string) => new Date(s.starts_at).toLocaleString(l === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    await pushUser(db, s.student_id, {
      url: '/dashboard/sessions',
      en: { title: `Session confirmed · ${title}`, body: `${at('en')}. Your Zoom link arrives 5 minutes before.` },
      ar: { title: `تم تأكيد الحصة · ${title}`, body: `${at('ar')}. رابط Zoom يوصلك قبلها بـ 5 دقائق.` },
    })
  }

  const tutorNotification: TutorNotificationResult = { ok: true }

  // 3) Email the student, in their own timezone, English + Arabic.
  // CRITICAL: Confirm the schedule ONLY and state that the clickable Zoom link will be delivered 5 minutes before start time.
  // Do NOT send the Zoom URLs in the initial confirmation message.
  let emailed = false
  const key = Deno.env.get('RESEND_API_KEY')
  if (opts.coordinationFinal && key && student?.email && !s.is_test) {
    await requireAdminApproval(db, session_id, opts.coordinationRevision)
    const tz = s.student_timezone ?? student.timezone ?? 'Africa/Cairo'
    const first = esc((student.full_name ?? '').split(' ')[0] || 'there')
    const en = esc(when(s.starts_at, tz, 'en-GB')), ar = esc(when(s.starts_at, tz, 'ar'))
    const html = emailShell({ cmd: 'session --confirm', kicker: 'Session confirmed',
      title: `${esc(title)}${subject?.course_code ? ` · ${esc(subject.course_code)}` : ''}`,
      body: `Hi ${first}, your session is locked in.`,
      box: `${en}\n${s.duration} min · your time (${esc(tz)})\n\nZoom link arrives 5 minutes before start.`,
      cta: { href: 'https://axiomacademyeg.com/dashboard/sessions', label: 'Open my sessions' },
      ar: `تم تأكيد موعد جلستك: ${ar} · ${s.duration} دقيقة. سيصلك رابط Zoom قبل البداية بـ 5 دقائق.` })
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [student.email], subject: `Confirmed: ${title} — ${en}`, html }),
      })
      emailed = r.ok
    } catch { emailed = false }
  }

  return {
    ok: true,
    zoom_link: zoomLink,
    student_join_url: zoomLink,
    tutor_join_url: tutorLink,
    zoom_meeting_id: meetingId,
    emailed,
    awaiting_tutor: false,
    zoom_error: zoomError,
    tutor_notification: tutorNotification,
  }
}

/** Works through the Zoom delete queue. A meeting that already started is kept, because deleting it would lose its recording. */
export async function processZoomRevocations(db: SupabaseClient, opts?: { meetingId?: string; nowMs?: number }) {
  const now = opts?.nowMs ?? Date.now()
  let query = db.from('zoom_revocations').select('*').eq('status', 'pending')
  if (opts?.meetingId) query = query.eq('meeting_id', opts.meetingId)
  const { data } = await query
  const due = (data ?? []).filter((r) => opts?.meetingId || !r.next_attempt_at || Date.parse(r.next_attempt_at) <= now)
  if (!due.length) return []
  const token = await zoomToken().catch(() => null)
  const results: Array<{ meeting_id: string; status: string; error: string | null }> = []
  for (const r of due) {
    const nowIso = new Date(now).toISOString()
    const { data: meeting } = await db.from('session_meetings').select('started_at').eq('meeting_id', r.meeting_id).maybeSingle()
    if (meeting?.started_at) {
      await db.from('zoom_revocations').update({ status: 'kept_started', done_at: nowIso }).eq('meeting_id', r.meeting_id)
      results.push({ meeting_id: r.meeting_id, status: 'kept_started', error: null })
      continue
    }
    let error: string | null = token ? null : 'zoom_token_failed'
    if (token) {
      try {
        const res = await fetch(`https://api.zoom.us/v2/meetings/${encodeURIComponent(r.meeting_id)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
        if (!res.ok && res.status !== 404) error = `zoom_delete: ${res.status}`
      } catch (e) {
        error = String((e as Error).message ?? e)
      }
    }
    if (!error) {
      await db.from('zoom_revocations').update({ status: 'done', done_at: nowIso, last_error: null }).eq('meeting_id', r.meeting_id)
      if (r.session_id) await logSessionAudit(db, { session_id: r.session_id, event: 'ZOOM_REVOKED', to_state: r.reason ?? null, zoom_meeting_id: r.meeting_id, zoom_status: 'REVOKED', detail: { reason: r.reason ?? null, attempts: (r.attempts ?? 0) + 1 } })
      results.push({ meeting_id: r.meeting_id, status: 'done', error: null })
      continue
    }
    const attempts = (r.attempts ?? 0) + 1
    const gaveUp = attempts >= 8
    const alert = attempts >= 3 && !r.alerted_at
    await db.from('zoom_revocations').update({
      attempts,
      last_error: error,
      status: gaveUp ? 'failed' : 'pending',
      next_attempt_at: new Date(now + 2 ** attempts * 60_000).toISOString(),
      ...(alert ? { alerted_at: nowIso } : {}),
    }).eq('meeting_id', r.meeting_id)
    if (alert) await notifyAdmin(db, `⚠️ Zoom meeting ${r.meeting_id} should be deleted (${r.reason ?? 'session changed'}) but Zoom refused: ${error}. Links already sent still work until it is gone. Still retrying; please delete it in Zoom if this continues.`)
    results.push({ meeting_id: r.meeting_id, status: gaveUp ? 'failed' : 'pending', error })
  }
  return results
}

/**
 * Automated Zoom Tombstoning:
 * Clears the stored links and queues the meeting for deletion (the database trigger queues it on every other path too),
 * then tries the delete straight away. `zoom_status` is only REVOKED once Zoom has confirmed it.
 */
export async function revokeSessionZoom(
  db: SupabaseClient,
  session_id: string,
  reason: 'CANCELLED' | 'RESCHEDULED' | 'UNAPPROVED' = 'CANCELLED',
  actorId?: string | null,
) {
  const { data: s } = await db.from('sessions').select('*').eq('id', session_id).maybeSingle()
  if (!s) return { ok: false, error: 'not_found' }

  const meetingId: string | null = s.zoom_meeting_id ?? null
  if (meetingId && !s.is_test) {
    const { error: queueError } = await db.from('zoom_revocations').upsert({ meeting_id: meetingId, session_id, reason, status: 'pending' }, { onConflict: 'meeting_id', ignoreDuplicates: true })
    if (queueError) return { ok: false, error: queueError.message }
  }

  const fromState = s.lifecycle_state ?? 'CONFIRMED'
  const updateFields: Record<string, unknown> = {
    lifecycle_state: reason,
    zoom_meeting_id: null,
    zoom_link: null,
    tutor_zoom_link: null,
    student_join_url: null,
    tutor_join_url: null,
    zoom_passcode: null,
    links_dispatched_at: null,
    ...(reason === 'CANCELLED'
      ? { status: 'cancelled' }
      : {
          admin_approval_status: 'PENDING',
          admin_approved_by: null,
          admin_approved_at: null,
          admin_approval_revision: null,
          confirmation_claimed_at: null,
          schedule_state: 'needs_admin',
        }),
  }

  const { error } = await db.from('sessions').update(updateFields).eq('id', session_id)
  if (error) return { ok: false, error: error.message }

  if (!meetingId) return { ok: true, revoked_meeting_id: null, zoom_status: null, api_deleted: false, zoom_error: null }
  if (s.is_test) {
    await logSessionAudit(db, { session_id, event: 'ZOOM_REVOKED', from_state: fromState, to_state: reason, actor_id: actorId ?? null, revision: s.admin_approval_revision ?? null, zoom_meeting_id: meetingId, zoom_status: 'REVOKED', detail: { reason, simulated: true } })
    return { ok: true, revoked_meeting_id: meetingId, zoom_status: 'REVOKED', api_deleted: true, zoom_error: null }
  }
  const [outcome] = await processZoomRevocations(db, { meetingId }).catch((e) => [{ meeting_id: meetingId, status: 'pending', error: String(e) }])
  const apiDeleted = outcome?.status === 'done'
  return { ok: true, revoked_meeting_id: meetingId, zoom_status: apiDeleted ? 'REVOKED' : (outcome?.status ?? 'pending').toUpperCase(), api_deleted: apiDeleted, zoom_error: outcome?.error ?? null }
}

/**
 * Emergency Tutor Reassignment (`emergency_reassign_tutor`):
 * Increments `revision`, invalidates the old tutor's link, issues a fresh tutor tracking link for the new tutor,
 * preserves the student's session & link, and logs the change in `session_audit_logs`.
 */
export async function emergencyReassignTutor(
  db: SupabaseClient,
  session_id: string,
  new_tutor_id: string,
  admin_id?: string | null,
) {
  const { data: s } = await db.from('sessions').select('*').eq('id', session_id).maybeSingle()
  if (!s) return { ok: false, error: 'not_found' }
  if (!new_tutor_id) return { ok: false, error: 'tutor_required' }

  if (!admin_id) return { ok: false, error: 'admin_required' }

  const oldTutorId = s.tutor_id
  const oldTutorUrl = s.tutor_join_url ?? s.tutor_zoom_link ?? null
  const preservedStudentUrl = s.student_join_url ?? s.zoom_link ?? null
  const meetingId = s.zoom_meeting_id
  const { data: newTutor } = await db.from('profiles').select('id, full_name, email, phone, timezone').eq('id', new_tutor_id).maybeSingle()
  const { data: meeting } = meetingId
    ? await db.from('session_meetings').select('join_url, tutor_registrant_id').eq('meeting_id', meetingId).maybeSingle()
    : { data: null }

  // Get the new tutor's real link first. If there is none, nothing changes and the admin sees the failure.
  let freshTutorUrl: string | null = null
  let freshRegistrant: string | null = null
  let zoomToUse: string | null = null
  if (meetingId && s.is_test) {
    freshTutorUrl = `https://zoom.us/w/${meetingId}?tk=sim_tutor_${new_tutor_id.replace(/-/g, '').slice(0, 8)}`
  } else if (meetingId) {
    try {
      zoomToUse = await zoomToken()
      const r = await fetch(`https://api.zoom.us/v2/meetings/${encodeURIComponent(meetingId)}/registrants`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${zoomToUse}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: registrantEmail('tutor', new_tutor_id), first_name: firstName(newTutor?.full_name ?? null, 'tutor'), last_name: '.' }),
      })
      const d = await r.json().catch(() => ({}))
      if (d?.join_url) {
        freshTutorUrl = String(d.join_url)
        freshRegistrant = d.registrant_id || d.id ? String(d.registrant_id ?? d.id) : null
      }
    } catch (e) {
      console.error('[reassign] zoom registrant', e)
    }
    // Same fallback as confirmation: the meeting's shared link.
    if (!freshTutorUrl) freshTutorUrl = meeting?.join_url ?? null
    if (!freshTutorUrl) return { ok: false, error: 'tutor_link_failed' }
  }

  const { data: rpcRes, error: rpcErr } = await db.rpc('emergency_reassign_tutor', {
    p_session: session_id,
    p_new_tutor: new_tutor_id,
    p_admin: admin_id,
    p_tutor_url: freshTutorUrl,
    p_tutor_registrant: freshRegistrant,
  })
  if (rpcErr || !rpcRes?.ok) {
    return { ok: false, error: rpcRes?.error ?? rpcErr?.message ?? 'reassign_failed' }
  }
  const newRevision: number = rpcRes.revision

  // Cancel the old tutor's personal link in Zoom. If this fails the reassignment still stands, and the audit log says so.
  let oldLinkCancelled = false
  if (zoomToUse && meeting?.tutor_registrant_id && meeting.tutor_registrant_id !== freshRegistrant) {
    try {
      const r = await fetch(`https://api.zoom.us/v2/meetings/${encodeURIComponent(meetingId)}/registrants/${encodeURIComponent(meeting.tutor_registrant_id)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${zoomToUse}` } })
      oldLinkCancelled = r.ok || r.status === 404
    } catch (e) {
      console.error('[reassign] old registrant', e)
    }
  }

  await logSessionAudit(db, {
    session_id,
    event: 'EMERGENCY_REASSIGN',
    from_state: s.lifecycle_state ?? 'CONFIRMED',
    to_state: s.lifecycle_state ?? 'CONFIRMED',
    actor_id: admin_id ?? s.admin_approved_by ?? null,
    revision: newRevision,
    zoom_meeting_id: meetingId,
    detail: {
      old_tutor_id: oldTutorId,
      new_tutor_id,
      invalidated_tutor_url: oldTutorUrl,
      old_link_cancelled_in_zoom: oldLinkCancelled,
      fresh_tutor_url: freshTutorUrl,
      preserved_student_url: preservedStudentUrl,
    },
  })

  // If links were already dispatched or session is starting/live, send the fresh link to the new tutor on the Neutral Tutor Line.
  const tutorTo = waNumber(newTutor?.phone ?? null)
  if (tutorTo && freshTutorUrl && !s.is_test && (s.links_dispatched_at || Date.parse(s.starts_at) - Date.now() <= 5 * 60_000)) {
    const { data: subject } = s.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
    const title = subject?.title ?? 'Tutoring'
    await sendSessionUpdate(db, tutorTo, 'tutor', `🚨 Urgent reassignment: ${title} session is starting now. Join with your personal link:\n${freshTutorUrl}`, [
      { name: 'session_live_update', params: [title, `Urgent reassignment — join now: ${freshTutorUrl}`] },
    ]).catch(() => {})
  } else if (s.is_test) {
    await logSessionAudit(db, {
      session_id,
      event: 'SIMULATOR_MESSAGE',
      to_state: s.lifecycle_state ?? 'CONFIRMED',
      actor_id: new_tutor_id,
      revision: newRevision,
      detail: {
        party: 'tutor',
        tutor_id: new_tutor_id,
        tutor_name: newTutor?.full_name ?? 'New Tutor',
        body: `🚨 تم تحويل الحصة إليك بشكل عاجل — رابط الدخول الخاص بك:\n${freshTutorUrl}`,
      },
    })
  }

  return {
    ok: true,
    revision: newRevision,
    old_tutor_id: oldTutorId,
    new_tutor_id,
    invalidated_tutor_url: oldTutorUrl,
    tutor_join_url: freshTutorUrl,
    student_join_url: preservedStudentUrl,
  }
}
