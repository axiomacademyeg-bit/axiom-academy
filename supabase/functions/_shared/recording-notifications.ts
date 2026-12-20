/* eslint-disable @typescript-eslint/no-explicit-any -- Existing DB row types */
// Post-session recording cycle (Drive-backed via axiom-media worker):
// 1. notifyReadyRecordings: atomic 2-minute sending lock (recording_notify_lock_at) prevents duplicate sends
//    across overlapping cron ticks. Sends student ONE WhatsApp (with approved session_recording_ready template
//    fallback outside 24h) + ONE email + push pointing ONLY to https://axiomacademyeg.com/dashboard/sessions.
//    Marks recording_ready_notified_at ONLY after WA or email succeeds. Caps retries at 5 attempts, then alerts once.
// 2. checkRecordingTransfers: alerts admins once if a transfer's updated_at is stuck >30 min or fails >=3 times.
// 3. finalizeEndedSessions: reliably sets finished_at + status='completed' after end+15m without overriding
//    session-disruption. Skips cancelled, no_show, open incidents, active replacement meetings, AND sessions with
//    zero Zoom activity (alerts admins once instead of auto-completing).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { emailShell } from './email-shell.ts'
import { pushUser } from './push.ts'

type Row = Record<string, any>
const escHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
export const SESSIONS_URL = 'https://axiomacademyeg.com/dashboard/sessions'
export const RECORDING_TEMPLATE = 'session_recording_ready'
// Template body reads: "It stays available until {{2}}"
export const RECORDING_AVAIL_TEXT = 'further notice in your Axiom Academy portal'
export const NOTIFY_LOCK_MS = 2 * 60 * 1000
export const MAX_NOTIFY_ATTEMPTS = 5
export const STUCK_MS = 30 * 60 * 1000
export const FAIL_ALERT_ATTEMPTS = 3
export const AUTO_COMPLETE_GRACE_MS = 15 * 60 * 1000

/** Builds the student recording-ready WhatsApp text (no Zoom or Drive links ever). */
export function recordingReadyWaBody(subjectTitle: string, code: string | null): string {
  const ref = code ? ` (${code})` : ''
  return `🎬 تسجيل حصتك في مادة ${subjectTitle}${ref} جاهز الآن للمشاهدة.\nيمكنك مشاهدته من صفحة حصصك:\n${SESSIONS_URL}\n\nYour recording for ${subjectTitle}${ref} is ready to watch on your Sessions page:\n${SESSIONS_URL}`
}

/** Approved Meta template fallback when the 24h WhatsApp window is closed (no Zoom or Drive URLs). */
export function recordingReadyTemplate(subjectTitle: string) {
  return [{ name: RECORDING_TEMPLATE, params: [subjectTitle, RECORDING_AVAIL_TEXT, SESSIONS_URL] }]
}

/** Builds the student recording-ready email HTML (formal Arabic + English, no Zoom or Drive links). */
export function recordingReadyEmailHtml(studentFirst: string, subjectTitle: string): string {
  return emailShell({
    cmd: 'recording --ready',
    kicker: 'Recording ready',
    title: escHtml(subjectTitle),
    body: `Hi ${escHtml(studentFirst)}, your session recording is ready to watch securely in your Axiom Academy portal.`,
    cta: { href: SESSIONS_URL, label: 'Watch recording' },
    ar: `مرحبًا ${escHtml(studentFirst)}، تسجيل حصتك في مادة ${escHtml(subjectTitle)} جاهز الآن للمشاهدة من حسابك على المنصة.`,
  })
}

async function sendResendEmail(to: string, subject: string, html: string) {
  const key = env('RESEND_API_KEY')
  if (!key || !to) return false
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Axiom Academy <hello@axiomacademyeg.com>', to, subject, html }),
  })
  return r.ok
}

export async function notifyReadyRecordings(
  db: SupabaseClient,
  deps: {
    now?: number
    sendWa?: (db: SupabaseClient, to: string, body: string, templates: { name: string; params: string[] }[]) => Promise<{ id?: string | null }>
    sendEmail?: (to: string, subject: string, html: string) => Promise<boolean>
    push?: typeof pushUser
    alertAdmin?: (db: SupabaseClient, text: string) => Promise<unknown>
  } = {},
) {
  const now = deps.now ?? Date.now()
  const nowIso = new Date(now).toISOString()
  const lockExpiredBefore = new Date(now - NOTIFY_LOCK_MS).toISOString()
  const sendWa = deps.sendWa ?? ((d, to, body, templates) => sendSessionUpdate(d, to, 'student', body, templates))
  const sendEmail = deps.sendEmail ?? sendResendEmail
  const push = deps.push ?? pushUser
  const alertAdmin = deps.alertAdmin ?? notifyAdmin

  const { data: rows } = await db.from('sessions')
    .select('id, ref, student_id, subject_id, recording_drive_id, recording_ready_notified_at, recording_notify_lock_at, recording_notify_attempts')
    .not('recording_drive_id', 'is', null)
    .is('recording_ready_notified_at', null)
    .lt('recording_notify_attempts', MAX_NOTIFY_ATTEMPTS)
    .limit(50)

  let sent = 0, failed = 0, skipped = 0
  for (const s of (rows ?? []) as Row[]) {
    // Atomic 2-minute lock: two overlapping cron ticks can never send twice.
    const { data: locked } = await db.from('sessions')
      .update({ recording_notify_lock_at: nowIso })
      .eq('id', s.id)
      .is('recording_ready_notified_at', null)
      .or(`recording_notify_lock_at.is.null,recording_notify_lock_at.lt.${lockExpiredBefore}`)
      .select('id')
    if (!locked?.length) { skipped++; continue }

    const [{ data: student }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, phone, email').eq('id', s.student_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = String(subject?.title ?? 'Session')
    const code = s.ref ? `S-${s.ref}` : null
    const first = String(student?.full_name ?? 'Student').trim().split(/\s+/)[0] || 'Student'
    const to = waNumber(student?.phone)

    let waOk = false
    if (to) {
      const res = await sendWa(db, to, recordingReadyWaBody(title, code), recordingReadyTemplate(title)).catch(() => ({ id: null }))
      waOk = Boolean(res?.id)
    }
    let emailOk = false
    if (student?.email) {
      emailOk = await sendEmail(student.email, `Recording ready — ${title}`, recordingReadyEmailHtml(first, title)).catch(() => false)
    }

    if (waOk || emailOk) {
      await db.from('sessions')
        .update({ recording_ready_notified_at: nowIso, recording_notify_lock_at: null })
        .eq('id', s.id)
      await push(db, s.student_id, {
        url: '/dashboard/sessions',
        en: { title: 'Recording ready', body: `Your ${title} recording is ready to watch.` },
        ar: { title: 'التسجيل جاهز', body: `تسجيل حصة ${title} جاهز للمشاهدة.` },
      }).catch(() => {})
      sent++
    } else {
      failed++
      const attempts = Number(s.recording_notify_attempts ?? 0) + 1
      await db.from('sessions')
        .update({ recording_notify_attempts: attempts, recording_notify_lock_at: null })
        .eq('id', s.id)
      if (attempts >= MAX_NOTIFY_ATTEMPTS) {
        const alertKey = `rec_notify_alerted:${s.id}`
        const { data: existing } = await db.from('assistant_state').select('key').eq('key', alertKey).maybeSingle()
        if (!existing) {
          await db.from('assistant_state').upsert({ key: alertKey, value: nowIso, updated_at: nowIso })
          await alertAdmin(db, `🎬⚠️ Recording ready for ${code ?? s.id} (${title}): WhatsApp and email failed ${attempts} times. Automatic retries stopped.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`).catch(() => {})
        }
      }
    }
  }
  return { sent, failed, skipped }
}

/** Pure decision helper for stuck (>30m since updated_at) and failed (>=3 attempts) transfer alerts. */
export function transferAlertReason(t: Row, now = Date.now()): 'stuck' | 'failed' | null {
  if (t.status === 'done') return null
  if (!t.failed_alerted_at && (t.status === 'failed' || Number(t.attempts ?? 0) >= FAIL_ALERT_ATTEMPTS)) return 'failed'
  const rawUpdated = Date.parse(String(t.updated_at ?? ''))
  const refMs = Number.isFinite(rawUpdated) && rawUpdated > 86400e3 ? rawUpdated : Date.parse(String(t.created_at ?? ''))
  if (!t.stuck_alerted_at && t.status === 'pending' && Number.isFinite(refMs) && now - refMs > STUCK_MS) return 'stuck'
  return null
}

export async function checkRecordingTransfers(db: SupabaseClient, now = Date.now()) {
  const { data: rows } = await db.from('recording_transfers')
    .select('id, session_id, status, attempts, error, created_at, updated_at, stuck_alerted_at, failed_alerted_at')
    .neq('status', 'done')
    .limit(50)

  let alerted = 0
  for (const t of (rows ?? []) as Row[]) {
    const reason = transferAlertReason(t, now)
    if (!reason) continue
    const col = reason === 'failed' ? 'failed_alerted_at' : 'stuck_alerted_at'
    const { data: claimed } = await db.from('recording_transfers')
      .update({ [col]: new Date(now).toISOString() })
      .eq('id', t.id)
      .is(col, null)
      .select('id')
    if (!claimed?.length) continue
    const msg = reason === 'failed'
      ? `🎬❌ Recording transfer failed (${t.attempts ?? 0} attempts) for session ${t.session_id}: ${String(t.error ?? 'unknown error').slice(0, 180)}\nhttps://axiomacademyeg.com/admin/sessions?open=${t.session_id}`
      : `🎬⏳ Recording transfer stuck (no progress for >30 min) for session ${t.session_id} (status: ${t.status}, attempts: ${t.attempts ?? 0}).\nhttps://axiomacademyeg.com/admin/sessions?open=${t.session_id}`
    await notifyAdmin(db, msg).catch(() => {})
    alerted++
  }
  return { alerted }
}

/** Pure decision for finalizing a past session without overriding session-disruption. */
export function planSessionFinalization(
  s: Row,
  meetings: Row[],
  hasOpenIncident: boolean,
  hasZoomEvents: boolean,
  now = Date.now(),
): { action: 'complete'; finished_at: string } | { action: 'alert_no_activity' } | null {
  if (s.status !== 'scheduled' || s.finished_at) return null
  if (s.is_trial && (s.trial_student_choice === 'stop' || (s.trial_continue_paused_at && s.payment_state !== 'paid'))) return null
  if (hasOpenIncident) return null
  if (meetings.some((m) => m.started_at && !m.ended_at)) return null

  const hasActivity = hasZoomEvents || meetings.some((m) => Boolean(m.started_at || m.ended_at))
  const endedTimes = meetings.map((m) => Date.parse(String(m.ended_at ?? ''))).filter((ms) => Number.isFinite(ms))
  if (endedTimes.length > 0) {
    const realEndMs = Math.max(...endedTimes)
    if (now < realEndMs + AUTO_COMPLETE_GRACE_MS) return null
    return { action: 'complete', finished_at: new Date(realEndMs).toISOString() }
  }

  const scheduledEndMs = Date.parse(String(s.starts_at ?? '')) + Number(s.duration ?? 60) * 60000
  if (!Number.isFinite(scheduledEndMs) || now < scheduledEndMs + AUTO_COMPLETE_GRACE_MS) return null
  if (!hasActivity) return s.no_activity_alerted_at ? null : { action: 'alert_no_activity' }
  return { action: 'complete', finished_at: new Date(scheduledEndMs).toISOString() }
}

/** Reliably marks past confirmed sessions completed (or alerts admins if zero Zoom activity). */
export async function finalizeEndedSessions(db: SupabaseClient, now = Date.now()) {
  const { data: open } = await db.from('sessions')
    .select('id, ref, starts_at, duration, status, finished_at, no_activity_alerted_at, is_trial, trial_student_choice, trial_continue_paused_at, payment_state')
    .eq('status', 'scheduled')
    .is('finished_at', null)
    .lte('starts_at', new Date(now).toISOString())
    .limit(100)

  const rows = (open ?? []) as Row[]
  if (!rows.length) return { finalized: 0, alerted: 0 }
  const ids = rows.map((r) => r.id)
  const [{ data: meetings }, { data: incidents }, { data: events }] = await Promise.all([
    db.from('session_meetings').select('session_id, started_at, ended_at').in('session_id', ids),
    db.from('session_incidents').select('session_id').in('session_id', ids).is('resolved_at', null),
    db.from('session_events').select('session_id').in('session_id', ids),
  ])
  const openIncidents = new Set(((incidents ?? []) as Row[]).map((i) => i.session_id))
  const eventSessions = new Set(((events ?? []) as Row[]).map((e) => e.session_id))

  let finalized = 0, alerted = 0
  for (const s of rows) {
    const mine = ((meetings ?? []) as Row[]).filter((m) => m.session_id === s.id)
    const plan = planSessionFinalization(s, mine, openIncidents.has(s.id), eventSessions.has(s.id), now)
    if (!plan) continue
    if (plan.action === 'alert_no_activity') {
      const { data: claimed } = await db.from('sessions')
        .update({ no_activity_alerted_at: new Date(now).toISOString() })
        .eq('id', s.id)
        .is('no_activity_alerted_at', null)
        .select('id')
      if (claimed?.length) {
        const label = s.ref ? `S-${s.ref}` : s.id
        await notifyAdmin(db, `⚠️ No activity recorded for *${label}*, please mark it completed or no-show manually.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`).catch(() => {})
        alerted++
      }
      continue
    }
    const { data: updated } = await db.from('sessions')
      .update({ finished_at: plan.finished_at, status: 'completed', lifecycle_state: 'COMPLETED' })
      .eq('id', s.id)
      .eq('status', 'scheduled')
      .is('finished_at', null)
      .select('id')
    if (updated?.length) finalized++
  }
  return { finalized, alerted }
}
