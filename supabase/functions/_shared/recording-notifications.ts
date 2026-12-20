/* eslint-disable @typescript-eslint/no-explicit-any -- Existing DB row types */
// Post-session recording cycle (Drive-backed via axiom-media worker):
// 1. notifyReadyRecordings: once recording_drive_id is set, sends student ONE WhatsApp + ONE email + push
//    pointing ONLY to https://axiomacademyeg.com/dashboard/sessions (never a Zoom or Drive URL). Never sent to tutors.
// 2. checkRecordingTransfers: alerts admins once if a transfer is stuck >30 min or fails >=3 times.
// 3. finalizeEndedSessions: reliably sets finished_at + status='completed' after end+15m even if no webhook arrived.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { emailShell } from './email-shell.ts'
import { pushUser } from './push.ts'

type Row = Record<string, any>
const escHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
export const SESSIONS_URL = 'https://axiomacademyeg.com/dashboard/sessions'
export const STUCK_MS = 30 * 60 * 1000
export const FAIL_ALERT_ATTEMPTS = 3
export const AUTO_COMPLETE_GRACE_MS = 15 * 60 * 1000

/** Builds the student recording-ready WhatsApp text (no Zoom or Drive links ever). */
export function recordingReadyWaBody(subjectTitle: string, code: string | null): string {
  const ref = code ? ` (${code})` : ''
  return `🎬 تسجيل حصتك في مادة ${subjectTitle}${ref} جاهز الآن للمشاهدة.\nيمكنك مشاهدته من صفحة حصصك:\n${SESSIONS_URL}\n\nYour recording for ${subjectTitle}${ref} is ready to watch on your Sessions page:\n${SESSIONS_URL}`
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

export async function notifyReadyRecordings(db: SupabaseClient, sendEmail = sendResendEmail) {
  const { data: rows } = await db.from('sessions')
    .select('id, ref, student_id, subject_id, recording_drive_id, recording_ready_notified_at')
    .not('recording_drive_id', 'is', null)
    .is('recording_ready_notified_at', null)
    .limit(50)

  let sent = 0
  for (const s of (rows ?? []) as Row[]) {
    // Atomic idempotency claim so overlapping cron ticks never send twice.
    const { data: claimed } = await db.from('sessions')
      .update({ recording_ready_notified_at: new Date().toISOString() })
      .eq('id', s.id)
      .is('recording_ready_notified_at', null)
      .select('id')
    if (!claimed?.length) continue

    const [{ data: student }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, phone, email').eq('id', s.student_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = String(subject?.title ?? 'Session')
    const code = s.ref ? `S-${s.ref}` : null
    const first = String(student?.full_name ?? 'Student').trim().split(/\s+/)[0] || 'Student'
    const to = waNumber(student?.phone)
    if (to) await sendSessionUpdate(db, to, 'student', recordingReadyWaBody(title, code), []).catch(() => {})
    if (student?.email) await sendEmail(student.email, `Recording ready — ${title}`, recordingReadyEmailHtml(first, title)).catch(() => {})
    await pushUser(db, s.student_id, {
      url: '/dashboard/sessions',
      en: { title: 'Recording ready', body: `Your ${title} recording is ready to watch.` },
      ar: { title: 'التسجيل جاهز', body: `تسجيل حصة ${title} جاهز للمشاهدة.` },
    }).catch(() => {})
    sent++
  }
  return { sent }
}

/** Pure decision helper for stuck (>30m) and failed (>=3 attempts) transfer alerts. */
export function transferAlertReason(t: Row, now = Date.now()): 'stuck' | 'failed' | null {
  if (t.status === 'done') return null
  if (!t.failed_alerted_at && (t.status === 'failed' || Number(t.attempts ?? 0) >= FAIL_ALERT_ATTEMPTS)) return 'failed'
  const createdMs = Date.parse(String(t.created_at ?? ''))
  if (!t.stuck_alerted_at && t.status === 'pending' && Number.isFinite(createdMs) && now - createdMs > STUCK_MS) return 'stuck'
  return null
}

export async function checkRecordingTransfers(db: SupabaseClient, now = Date.now()) {
  const { data: rows } = await db.from('recording_transfers')
    .select('id, session_id, status, attempts, error, created_at, stuck_alerted_at, failed_alerted_at')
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
      : `🎬⏳ Recording transfer stuck for >30 min for session ${t.session_id} (status: ${t.status}, attempts: ${t.attempts ?? 0}).\nhttps://axiomacademyeg.com/admin/sessions?open=${t.session_id}`
    await notifyAdmin(db, msg).catch(() => {})
    alerted++
  }
  return { alerted }
}

/** Reliably marks past confirmed sessions completed even if no Zoom webhook arrives. */
export async function finalizeEndedSessions(db: SupabaseClient, now = Date.now()) {
  const { data: open } = await db.from('sessions')
    .select('id, starts_at, duration')
    .eq('status', 'scheduled')
    .is('finished_at', null)
    .lte('starts_at', new Date(now).toISOString())
    .limit(100)

  let finalized = 0
  for (const s of (open ?? []) as Row[]) {
    const endMs = Date.parse(s.starts_at) + Number(s.duration ?? 60) * 60000
    if (!Number.isFinite(endMs) || now < endMs + AUTO_COMPLETE_GRACE_MS) continue
    const { data: updated } = await db.from('sessions')
      .update({ finished_at: new Date(endMs).toISOString(), status: 'completed', lifecycle_state: 'COMPLETED' })
      .eq('id', s.id)
      .eq('status', 'scheduled')
      .is('finished_at', null)
      .select('id')
    if (updated?.length) finalized++
  }
  return { finalized }
}
