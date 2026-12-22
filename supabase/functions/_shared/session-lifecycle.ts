import { emailShell } from './email-shell.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, notifyAdmin, waNumber, esc } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { pushUser } from './push.ts'
import { askChoices } from './session-buttons.ts'
import { tutorJoinUrl, zoomButton } from './zoom-links.ts'
import { logSessionAudit } from './session-sla.ts'
import { notifyGroupLinks } from './group-notices.ts'
import { assignSessionTutor, emergencyReassignTutor, revokeSessionZoom, hasValidPaymentChoice } from './sessions.ts'
import { checkTutorOfferSla, claimTutorSlot } from './session-coordination.ts'
import { academyText } from './academy.ts'
import { adminCard, cairoTime } from './admin-card.ts'

const MIN = 60000
const first = (n: string | null | undefined, fb: string) => (n ?? '').trim().split(/\s+/)[0] || fb
const when = (iso: string, tz: string, lang: 'en' | 'ar') =>
  new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
const meetingLabel = (id: string) => id.length === 11 ? `${id.slice(0, 3)} ${id.slice(3, 7)} ${id.slice(7)}` : id.length === 10 ? `${id.slice(0, 3)} ${id.slice(3, 6)} ${id.slice(6)}` : id

async function zoomPasscode(db: SupabaseClient, s: { id: string; zoom_meeting_id: string | null; zoom_passcode: string | null; zoom_link: string | null; is_test?: boolean | null }) {
  if (s.zoom_passcode || !s.zoom_meeting_id || s.is_test) return s.zoom_passcode
  try {
    const t = await (await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(env('ZOOM_ACCOUNT_ID'))}`, {
      method: 'POST', headers: { Authorization: `Basic ${btoa(`${env('ZOOM_CLIENT_ID')}:${env('ZOOM_CLIENT_SECRET')}`)}` } })).json()
    const m = await (await fetch(`https://api.zoom.us/v2/meetings/${s.zoom_meeting_id}`, { headers: { Authorization: `Bearer ${t.access_token}` } })).json()
    if (m.password) { await db.from('sessions').update({ zoom_passcode: m.password }).eq('id', s.id); return m.password as string }
  } catch { /* the link itself still carries the passcode */ }
  return null
}

/**
 * T-60m Reminder (or T-30m if booked <2h ahead):
 * Sends readiness check ([I'm Ready] / [Need Help]) WITHOUT the Zoom link.
 */
export async function sendReadinessReminders(
  db: SupabaseClient,
  opts?: { sessionId?: string; nowMs?: number; force?: boolean },
) {
  const now = opts?.nowMs ?? Date.now()
  let query = db.from('sessions').select('*')
    .eq('status', 'scheduled')
    .eq('schedule_state', 'confirmed')
    .eq('admin_approval_status', 'APPROVED')
    .is('readiness_reminder_sent_at', null)
  if (opts?.sessionId) {
    query = query.eq('id', opts.sessionId)
  } else {
    query = query.gt('starts_at', new Date(now + 10 * MIN).toISOString())
      .lte('starts_at', new Date(now + 65 * MIN).toISOString())
  }
  const { data: candidates } = await query
  const out: Array<{ session: string; lead_min: number; student: boolean; tutor: boolean }> = []

  for (const s of candidates ?? []) {
    const startMs = Date.parse(s.starts_at)
    const createdMs = s.created_at ? Date.parse(s.created_at) : startMs - 3 * 3600e3
    const bookedAheadMs = startMs - createdMs
    // T-30m if booked <2h ahead, otherwise T-60m
    const leadMin = bookedAheadMs < 2 * 3600e3 ? 30 : 60
    const msUntilStart = startMs - now
    if (!opts?.force && (msUntilStart > (leadMin + 5) * MIN || msUntilStart < 10 * MIN)) continue

    const nowIso = new Date(now).toISOString()
    const { data: claimed } = await db.from('sessions').update({ readiness_reminder_sent_at: nowIso }).eq('id', s.id).is('readiness_reminder_sent_at', null).select('id')
    if (!claimed?.length && !opts?.force) continue

    const [{ data: student }, { data: tutor }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, phone, timezone').eq('id', s.student_id).maybeSingle(),
      s.tutor_id ? db.from('profiles').select('full_name, phone, timezone').eq('id', s.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = subject?.title ?? 'Tutoring'
    const code = s.ref ? `S-${s.ref}` : `S-${String(s.id).slice(0, 6)}`
    const sTz = s.student_timezone ?? student?.timezone ?? 'Africa/Cairo'
    const tTz = tutor?.timezone ?? 'Africa/Cairo'
    const sTime = when(s.starts_at, sTz, 'ar')
    const tTime = when(s.starts_at, tTz, 'en')

    const studentBody = `⏰ حصة ${title} الساعة ${sTime}\n• جاهز؟ اختار من تحت\n• رابط Zoom هيوصلك قبلها بـ 5 دقايق`
    const tutorBody = `⏰ حصة ${title} (${code}) الساعة ${when(s.starts_at, tTz, 'ar')}\n• جاهز؟ اختار من تحت\n• رابط Zoom هيوصلك قبلها بـ 5 دقايق`

    let studentSent = false
    let tutorSent = false
    if (!s.is_test) await pushUser(db, s.student_id, {
      url: '/dashboard/sessions',
      en: { title: `⏰ ${title} soon`, body: `Your session starts at ${when(s.starts_at, sTz, 'en')}. The Zoom link arrives 5 minutes before.` },
      ar: { title: `⏰ حصة ${title} قربت`, body: `حصتك الساعة ${sTime}. رابط Zoom يوصلك قبلها بـ 5 دقائق.` },
    })
    const studentTo = waNumber(student?.phone ?? null)
    const tutorTo = waNumber(tutor?.phone ?? null)

    if (s.is_test) {
      await logSessionAudit(db, { sessionId: s.id, eventType: 'readiness_reminder_student', actorRole: 'system', metadata: { party: 'student', to: studentTo ?? student?.phone ?? null, body: studentBody, buttons: ["I'm Ready", 'Need Help'], zoom_link_included: false, lead_min: leadMin } })
      await logSessionAudit(db, { sessionId: s.id, eventType: 'readiness_reminder_tutor', actorRole: 'system', metadata: { party: 'tutor', to: tutorTo ?? tutor?.phone ?? null, body: tutorBody, buttons: ["I'm Ready", 'Need Help'], zoom_link_included: false, lead_min: leadMin } })
      studentSent = true
      tutorSent = true
    } else {
      if (studentTo) {
        const asked = await askChoices(db, { to: studentTo, party: 'student', kind: 'readiness', sessionId: s.id, body: studentBody, expiresMin: 180 }).catch(() => ({ id: null }))
        const r = asked.id ? asked : await sendSessionUpdate(db, studentTo, 'student', studentBody, [])
        studentSent = Boolean(r.id)
      }
      if (tutorTo) {
        const asked = await askChoices(db, { to: tutorTo, party: 'tutor', kind: 'readiness', sessionId: s.id, body: tutorBody, expiresMin: 180 }).catch(() => ({ id: null }))
        const r = asked.id ? asked : await sendSessionUpdate(db, tutorTo, 'tutor', tutorBody, [])
        tutorSent = Boolean(r.id)
      }
      await logSessionAudit(db, { sessionId: s.id, eventType: 'readiness_reminder_sent', actorRole: 'system', metadata: { lead_min: leadMin, student: studentSent, tutor: tutorSent, zoom_link_included: false } })
    }
    out.push({ session: s.id, lead_min: leadMin, student: studentSent, tutor: tutorSent })
  }
  return out
}

/**
 * T-5m Link Dispatch (dispatch_zoom_links):
 * Exactly 5 minutes before scheduled_start_time (T-5m), sends personal student_join_url to the Branded Student Line
 * and tutor_join_url to the Neutral Tutor Line, unlocks the Join button in the Student Portal, and stamps links_dispatched_at.
 */
export async function dispatchZoomLinks(
  db: SupabaseClient,
  opts?: { sessionId?: string; nowMs?: number; force?: boolean; clearStale?: () => Promise<void> },
) {
  const now = opts?.nowMs ?? Date.now()
  let query = db.from('sessions').select('*')
    .eq('status', 'scheduled')
    .eq('schedule_state', 'confirmed')
    .eq('admin_approval_status', 'APPROVED')
  if (opts?.sessionId) {
    query = query.eq('id', opts.sessionId)
  } else {
    // Also a class approved late (after its start): links still go out while it is running.
    query = query.is('reminder_sent_at', null)
      .gte('starts_at', new Date(now - 4 * 60 * MIN).toISOString())
      .lte('starts_at', new Date(now + 5 * MIN).toISOString())
  }
  const { data: due } = await query
  const out: Array<Record<string, unknown>> = []
  if (due?.length && opts?.clearStale) {
    try { await opts.clearStale() } catch (e) { console.error('[reminders] stale meetings', e) }
  }

  for (const s of due ?? []) {
    const nowIso = new Date(now).toISOString()
    // Too late to be useful: the class is in its last 10 minutes or over.
    if (!opts?.force && !opts?.sessionId && now > Date.parse(s.starts_at) + ((s.duration ?? 60) - 10) * MIN) continue
    if (!opts?.force) {
      const { data: claimed } = await db.from('sessions').update({ reminder_sent_at: nowIso, links_dispatched_at: nowIso })
        .eq('id', s.id).eq('schedule_state', 'confirmed').eq('admin_approval_status', 'APPROVED').is('reminder_sent_at', null).select('id')
      if (!claimed?.length) continue
    } else {
      await db.from('sessions').update({ reminder_sent_at: nowIso, links_dispatched_at: nowIso }).eq('id', s.id)
    }

    const [{ data: student }, { data: tutor }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, email, phone, timezone').eq('id', s.student_id).maybeSingle(),
      s.tutor_id ? db.from('profiles').select('full_name, phone, timezone').eq('id', s.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = subject?.title ?? 'Tutoring'
    const studentUrl = s.student_join_url ?? s.zoom_link
    const tutorUrl = tutorJoinUrl(s)
    const zoom = zoomButton(studentUrl)
    const tutorZoom = zoomButton(tutorUrl)
    const sTz = s.student_timezone ?? student?.timezone ?? 'Africa/Cairo'
    const result: Record<string, unknown> = { session: s.id, student_join_url: studentUrl, tutor_join_url: tutorUrl, links_dispatched_at: nowIso }

    const passcode = await zoomPasscode(db, s)
    const meeting = s.zoom_meeting_id ? meetingLabel(s.zoom_meeting_id) : null
    const details = (lang: 'en' | 'ar') => [meeting && `${lang === 'ar' ? 'رقم الاجتماع' : 'Meeting ID'}: ${meeting}`, passcode && `${lang === 'ar' ? 'رمز الدخول' : 'Passcode'}: ${passcode}`].filter(Boolean).join('\n')

    const tutorTo = waNumber(tutor?.phone ?? null)
    const studentTo = waNumber(student?.phone ?? null)
    const tutorAt = when(s.starts_at, tutor?.timezone ?? 'Africa/Cairo', 'en')
    const studentAt = when(s.starts_at, sTz, 'ar')
    const tutorMsg = `🎥 Your ${title} session with ${first(student?.full_name, 'your student')} starts in 5 minutes (${tutorAt}, ${s.duration} min).\n${tutorUrl}\n${details('en')}`
    const studentTrialNote = s.is_trial && s.payment_state === 'trial'
      ? `\n🆓 تذكير: أول 20 دقيقة مجانية للتجربة. لو حابب تكمل بعدها هتدفع قيمة الحصة بالجنيه المصري (EGP)، وتقدر تقف بعد الـ 20 دقيقة بدون أي رسوم.\nFirst 20 minutes are free; to continue after 20 minutes you pay in EGP, and you may stop after 20 minutes with no charge.`
      : ''
    const studentMsg = `🎥 حصة ${title} تبدأ بعد 5 دقائق (${studentAt}).\n${studentUrl}\n${details('ar')}${studentTrialNote}`
    if (!s.is_test && studentUrl) await pushUser(db, s.student_id, {
      url: '/dashboard/sessions',
      en: { title: `🎥 ${title} starts in 5 minutes`, body: 'Tap to open your session and join Zoom.' },
      ar: { title: `🎥 حصة ${title} تبدأ بعد 5 دقائق`, body: 'اضغط لفتح الحصة والدخول على Zoom.' },
    })

    if (s.is_test) {
      await logSessionAudit(db, { sessionId: s.id, eventType: 't_minus_5m_link_dispatched_tutor', actorRole: 'system', metadata: { party: 'tutor', line: 'neutral_tutoring', to: tutorTo ?? tutor?.phone ?? null, body: tutorMsg, join_url: tutorUrl, zoom_link_included: true } })
      await logSessionAudit(db, { sessionId: s.id, eventType: 't_minus_5m_link_dispatched_student', actorRole: 'system', metadata: { party: 'student', line: 'branded_academy', to: studentTo ?? student?.phone ?? null, body: studentMsg, join_url: studentUrl, zoom_link_included: true, buttons: ['ادخل الحصة', 'تغيير الموعد', 'عندي مشكلة'] } })
      result.tutor = true
      result.studentWa = true
      result.email = true
      out.push(result)
      continue
    }

    if (tutorZoom && tutorTo && tutor) {
      const sent = await sendSessionUpdate(db, tutorTo, 'tutor', tutorMsg, [
        { name: 'session_join_details', params: [title, tutorAt, meeting ?? '—', passcode ?? '—'], button: tutorZoom },
        { name: 'tutor_session_starting', params: [first(tutor.full_name, 'there'), title, first(student?.full_name, 'your student'), tutorAt, String(s.duration)], button: tutorZoom },
      ])
      result.tutor = Boolean(sent.id)
    } else if (tutor && !tutorUrl) {
      const code = s.ref ? `S-${s.ref}` : `S-${String(s.id).slice(0, 6)}`
      await notifyAdmin(db, `⚠️ ${code}: no Zoom link for the tutor, so none was sent. The session starts in 5 minutes.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`)
    }
    if (!studentUrl || !studentTo) {
      const code = s.ref ? `S-${s.ref}` : `S-${String(s.id).slice(0, 6)}`
      await notifyAdmin(db, `⚠️ ${code}: ${!studentUrl ? 'no Zoom link for the student' : 'the student has no WhatsApp number'}, so the link was not sent on WhatsApp. The session starts in 5 minutes.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`)
    }
    if (zoom && studentTo && studentUrl) {
      // With buttons: Join session · Change time · I have a problem. Otherwise the plain reminder below.
      const asked = await askChoices(db, { to: studentTo, party: 'student', kind: 'reminder', body: studentMsg, sessionId: s.id,
        templateParams: [title, when(s.starts_at, sTz, 'en'), studentUrl], expiresMin: (s.duration ?? 60) + 40 }).catch(() => ({ id: null }))
      const sent = asked.id ? asked : await sendSessionUpdate(db, studentTo, 'student', studentMsg, [
        { name: 'session_join_details', params: [title, when(s.starts_at, sTz, 'en'), meeting ?? '—', passcode ?? '—'], button: zoom },
        { name: 'student_session_starting', params: [first(student?.full_name, 'there'), title, when(s.starts_at, sTz, 'en'), String(s.duration)], button: zoom },
      ])
      result.studentWa = Boolean(sent.id)
    }
    if (s.is_group) result.group = await notifyGroupLinks(db, s, s.zoom_link ?? studentUrl, title, meeting, passcode).catch(() => 0)
    if (student?.email && studentUrl && env('RESEND_API_KEY')) {
      const emailTrialBody = s.is_trial && s.payment_state === 'trial'
        ? '<br/>The first 20 minutes are free. To continue after 20 minutes you pay in EGP, and you may stop after 20 minutes with no charge.'
        : ''
      const html = emailShell({ cmd: 'session --join', kicker: 'Starting in 5 minutes', title: esc(title),
        body: `${esc(when(s.starts_at, sTz, 'en'))} · ${s.duration} min · your time${emailTrialBody}`,
        box: details('en') ? esc(details('en')) : undefined,
        cta: { href: esc(studentUrl), label: 'Join on Zoom' },
        ar: `جلستك تبدأ بعد 5 دقائق — ${esc(studentAt)}${s.is_trial && s.payment_state === 'trial' ? ' (أول 20 دقيقة مجانية للتجربة)' : ''}`, foot: 'you can also join from your dashboard.' })
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [student.email], subject: `Starting in 5 minutes: ${title}`, html }),
      })
      result.email = r.ok
    }
    await logSessionAudit(db, { sessionId: s.id, eventType: 'links_dispatched', actorRole: 'system', metadata: { student_join_url: studentUrl, tutor_join_url: tutorUrl, tutor_wa: result.tutor, student_wa: result.studentWa, email: result.email } })
    out.push(result)
  }
  return out
}

export const dispatch_zoom_links = dispatchZoomLinks

/**
 * T+5m No-Show Watchdog:
 * At T+5m after scheduled_start_time, if tutor_joined_at or student_joined_at is NULL,
 * pings the missing party on WhatsApp and alerts Admin in CRM with an [Emergency Reassign] action.
 */
export async function runNoShowWatchdog(
  db: SupabaseClient,
  opts?: { sessionId?: string; nowMs?: number; force?: boolean },
) {
  const now = opts?.nowMs ?? Date.now()
  let query = db.from('sessions').select('*')
    .eq('status', 'scheduled')
    .eq('schedule_state', 'confirmed')
    .eq('admin_approval_status', 'APPROVED')
    .is('finished_at', null)
  if (opts?.sessionId) {
    query = query.eq('id', opts.sessionId)
  } else {
    query = query.is('watchdog_alerted_at', null)
      .lte('starts_at', new Date(now - 5 * MIN).toISOString())
      .gte('starts_at', new Date(now - 60 * MIN).toISOString())
  }
  const { data: candidates } = await query
  const alerts: Array<{ session_id: string; missing: 'tutor' | 'student' | 'both'; actions: string[] }> = []

  for (const s of candidates ?? []) {
    if (s.tutor_joined_at && s.student_joined_at) continue
    const nowIso = new Date(now).toISOString()
    if (!opts?.force) {
      const { data: claimed } = await db.from('sessions').update({ watchdog_alerted_at: nowIso }).eq('id', s.id).is('watchdog_alerted_at', null).select('id')
      if (!claimed?.length) continue
    } else {
      await db.from('sessions').update({ watchdog_alerted_at: nowIso }).eq('id', s.id)
    }

    const missing: 'tutor' | 'student' | 'both' = !s.tutor_joined_at && !s.student_joined_at ? 'both' : !s.tutor_joined_at ? 'tutor' : 'student'
    const [{ data: student }, { data: tutor }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, phone').eq('id', s.student_id).maybeSingle(),
      s.tutor_id ? db.from('profiles').select('full_name, phone').eq('id', s.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = subject?.title ?? 'Tutoring'
    const code = s.ref ? `S-${s.ref}` : `S-${String(s.id).slice(0, 6)}`
    const studentUrl = s.student_join_url ?? s.zoom_link
    const tutorUrl = tutorJoinUrl(s)
    const tutorTo = waNumber(tutor?.phone ?? null)
    const studentTo = waNumber(student?.phone ?? null)

    const tutorPing = `⏰ حصة ${title} (${code}) بدأت منذ 5 دقائق ولم تنضم بعد. رابط الدخول الخاص بك:\n${tutorUrl ?? ''}`
    const studentPing = `⏰ حصة ${title} بدأت منذ 5 دقائق ولم تنضم بعد. رابط الدخول الخاص بك:\n${studentUrl ?? ''}`
    const who = (name: string | null | undefined, joined: unknown) => `${name ?? '—'} — ${joined ? 'دخل' : '*لسه ما دخلش*'}`
    const adminAlert = adminCard({ icon: '🚨', title: 'حد ما دخلش الحصة بعد 5 دقايق', code, link: `https://axiomacademyeg.com/admin/sessions?open=${s.id}`,
      rows: [['المادة', title], ['الغايب', missing === 'both' ? 'الاتنين' : missing === 'tutor' ? 'المدرّس' : 'الطالب'], ['المدرّس', who(tutor?.full_name, s.tutor_joined_at)], ['الطالب', who(student?.full_name, s.student_joined_at)], ['الميعاد', cairoTime(s.starts_at) ? `${cairoTime(s.starts_at)} (القاهرة)` : null]],
      ask: 'لو لازم، استخدم [Emergency Reassign] من الحصة' })

    if (s.is_test) {
      if (missing === 'tutor' || missing === 'both') {
        await logSessionAudit(db, { sessionId: s.id, eventType: 'watchdog_ping_tutor', actorRole: 'system', metadata: { party: 'tutor', to: tutorTo ?? tutor?.phone ?? null, body: tutorPing } })
      }
      if (missing === 'student' || missing === 'both') {
        await logSessionAudit(db, { sessionId: s.id, eventType: 'watchdog_ping_student', actorRole: 'system', metadata: { party: 'student', to: studentTo ?? student?.phone ?? null, body: studentPing } })
      }
      await logSessionAudit(db, { sessionId: s.id, eventType: 'no_show_watchdog_alert', actorRole: 'system', metadata: { missing, alert: adminAlert, actions: ['Emergency Reassign'] } })
    } else {
      if ((missing === 'tutor' || missing === 'both') && tutorTo) {
        await sendSessionUpdate(db, tutorTo, 'tutor', tutorPing, [{ name: 'session_live_update', params: [title, tutorPing.replace(/\s*\n+\s*/g, ' · ')] }])
      }
      if ((missing === 'student' || missing === 'both') && studentTo) {
        const pSent = await academyText(db, studentTo, studentPing, 'assistant').catch(() => ({ id: null }))
        if (!pSent?.id) await sendSessionUpdate(db, studentTo, 'student', studentPing, [{ name: 'session_live_update', params: [title, studentPing.replace(/\s*\n+\s*/g, ' · ')] }])
      }
      await notifyAdmin(db, adminAlert)
      await logSessionAudit(db, { sessionId: s.id, eventType: 'no_show_watchdog_alert', actorRole: 'system', metadata: { missing, alert: adminAlert, actions: ['Emergency Reassign'] } })
    }
    alerts.push({ session_id: s.id, missing, actions: ['Emergency Reassign'] })
  }
  return alerts
}

/**
 * Sandbox Simulator runner for sessions flagged `is_test = true`.
 * Executes lifecycle transitions & time-travel triggers without sending live external API traffic.
 */
export async function runSimulatorAction(
  db: SupabaseClient,
  params: {
    sessionId: string
    simAction: string
    adminId: string
    tutorId?: string
    tutorIds?: string[]
    slaOverride?: '15m' | '30m' | '2h'
    party?: 'tutor' | 'student'
  },
) {
  const { sessionId, simAction, adminId } = params
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  if (!s) return { ok: false, error: 'not_found' }
  if (!s.is_test && simAction !== 'enable_test_mode') return { ok: false, error: 'not_test_session' }

  if (simAction === 'enable_test_mode') {
    await db.from('sessions').update({ is_test: true }).eq('id', sessionId)
    await logSessionAudit(db, { sessionId, eventType: 'sandbox_enabled', actorId: adminId, actorRole: 'admin', toState: s.lifecycle_state ?? 'AWAITING_ADMIN_ASSIGNMENT' })
    return { ok: true }
  }

  switch (simAction) {
    case 'assign_tutor': {
      const ids = params.tutorIds?.length ? params.tutorIds : params.tutorId ? [params.tutorId] : s.tutor_id ? [s.tutor_id] : []
      return await assignSessionTutor(db, sessionId, { tutorIds: ids, slaOverride: params.slaOverride ?? null })
    }
    case 'tutor_accept': {
      const tid = params.tutorId ?? s.tutor_id ?? (Array.isArray(s.candidate_tutor_ids) ? s.candidate_tutor_ids[0] : null)
      if (!tid) return { ok: false, error: 'tutor_id_required' }
      return await claimTutorSlot(db, sessionId, tid)
    }
    case 'fast_forward_expiry': {
      const pastIso = new Date(Date.now() - 60000).toISOString()
      await db.from('sessions').update({ offer_expires_at: pastIso, lifecycle_state: 'TUTOR_OFFERED' }).eq('id', sessionId)
      const res = await checkTutorOfferSla(db, Date.now())
      return { ok: true, expired: res }
    }
    case 'simulate_nudge': {
      const pastNudge = new Date(Date.now() - 60000).toISOString()
      const futureExp = new Date(Date.now() + 15 * 60000).toISOString()
      await db.from('sessions').update({ offer_nudge_at: pastNudge, offer_nudge_sent_at: null, offer_expires_at: futureExp, lifecycle_state: 'TUTOR_OFFERED' }).eq('id', sessionId)
      const res = await checkTutorOfferSla(db, Date.now())
      return { ok: true, nudged: res }
    }
    case 'admin_approve': {
      const { data: c } = await db.from('session_coordination').select('*').eq('session_id', sessionId).maybeSingle()
      const rev = c?.revision ?? 1
      const at = c?.proposed_at ?? s.starts_at
      // Record approval via coordinate_session resolve
      if (c && c.state !== 'agreed') {
        await db.from('session_coordination').update({ state: 'agreed' }).eq('session_id', sessionId)
      }
      if (!hasValidPaymentChoice(s)) {
        return { ok: false, error: 'payment_choice_required' }
      }
      const { data: resolved, error: resolveError } = await db.rpc('coordinate_session', { p_session: sessionId, p_actor: adminId, p_revision: rev, p_action: 'resolve', p_at: at })
      if (resolveError || !resolved?.ok) return { ok: false, error: resolved?.error ?? 'resolve_failed' }
      // Create simulated Zoom URLs without calling external Zoom API
      const simMeetingId = `999${String(s.ref ?? 1000).padStart(8, '0')}`
      const studentJoinUrl = `https://zoom.us/w/${simMeetingId}?tk=sim_student_${sessionId.slice(0, 6)}`
      const tutorJoinUrl = `https://zoom.us/w/${simMeetingId}?tk=sim_tutor_${sessionId.slice(0, 6)}`
      await db.from('sessions').update({
        status: 'scheduled',
        schedule_state: 'confirmed',
        lifecycle_state: 'CONFIRMED',
        zoom_meeting_id: simMeetingId,
        zoom_link: studentJoinUrl,
        tutor_zoom_link: tutorJoinUrl,
        student_join_url: studentJoinUrl,
        tutor_join_url: tutorJoinUrl,
        zoom_passcode: '123456',
      }).eq('id', sessionId)
      await db.from('session_coordination').update({ state: 'done' }).eq('session_id', sessionId)

      const [{ data: student }, { data: tutor }] = await Promise.all([
        db.from('profiles').select('full_name, phone, timezone').eq('id', s.student_id).maybeSingle(),
        s.tutor_id ? db.from('profiles').select('full_name, phone, timezone').eq('id', s.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
      ])
      const sTime = when(at, s.student_timezone ?? student?.timezone ?? 'Africa/Cairo', 'ar')
      const tTime = when(at, tutor?.timezone ?? 'Africa/Cairo', 'ar')
      const refText = `S${sessionId.slice(0, 8)} / ${rev}`
      await logSessionAudit(db, { sessionId, eventType: 'confirmed_notice_student', actorId: adminId, actorRole: 'admin', fromState: 'PENDING_ADMIN_APPROVAL', toState: 'CONFIRMED', revision: rev, metadata: { party: 'student', to: student?.phone ?? null, body: `✅ تم تأكيد الحصة: ${sTime}. رابط الدخول يصلك قبل الحصة بخمس دقائق.\n${refText}`, zoom_link_included: false } })
      await logSessionAudit(db, { sessionId, eventType: 'confirmed_notice_tutor', actorId: adminId, actorRole: 'admin', fromState: 'PENDING_ADMIN_APPROVAL', toState: 'CONFIRMED', revision: rev, metadata: { party: 'tutor', to: tutor?.phone ?? null, body: `✅ تم تأكيد الحصة: ${tTime}. رابط الدخول يصلك قبل الحصة بخمس دقائق.\n${refText}`, zoom_link_included: false } })
      return { ok: true, zoom_meeting_id: simMeetingId, student_join_url: studentJoinUrl, tutor_join_url: tutorJoinUrl }
    }
    case 'simulate_readiness': {
      const res = await sendReadinessReminders(db, { sessionId, force: true })
      return { ok: true, result: res }
    }
    case 'simulate_t_minus_5m': {
      const res = await dispatchZoomLinks(db, { sessionId, force: true })
      return { ok: true, result: res }
    }
    case 'simulate_t_plus_5m_no_show': {
      const res = await runNoShowWatchdog(db, { sessionId, force: true })
      return { ok: true, result: res }
    }
    case 'simulate_join': {
      const party = params.party ?? 'tutor'
      const nowIso = new Date().toISOString()
      const patch = party === 'tutor' ? { tutor_joined_at: nowIso, lifecycle_state: 'LIVE_IN_PROGRESS' } : { student_joined_at: nowIso, lifecycle_state: 'LIVE_IN_PROGRESS' }
      await db.from('sessions').update(patch).eq('id', sessionId)
      await logSessionAudit(db, { sessionId, eventType: `zoom_participant_joined_${party}`, actorRole: party, toState: 'LIVE_IN_PROGRESS', metadata: { party, joined_at: nowIso } })
      return { ok: true, party, joined_at: nowIso }
    }
    case 'simulate_early_leave': {
      const party = params.party ?? 'student'
      const code = s.ref ? `S-${s.ref}` : `S-${sessionId.slice(0, 6)}`
      const recoveryBody = party === 'student'
        ? `⚠️ يبدو أنك غادرت الحصة قبل موعد انتهائها ولم تعد خلال 3 دقائق. هل تحتاج رابط دخول جديد؟\n[Send Fresh Link / ابعتلي الرابط]`
        : `⚠️ يبدو أنك غادرت الحصة (${code}) قبل موعد انتهائها ولم تعد خلال 3 دقائق. هل تحتاج رابط دخول جديد؟\n[Send Fresh Link / مشكلة - رابط جديد]`
      await logSessionAudit(db, { sessionId, eventType: `early_leave_recovery_${party}`, actorRole: 'system', metadata: { party, body: recoveryBody, buttons: ['Send Fresh Link'] } })
      return { ok: true, party, body: recoveryBody }
    }
    case 'simulate_emergency_reassign': {
      const newTutorId = params.tutorId
      if (!newTutorId) return { ok: false, error: 'tutor_id_required' }
      return await emergencyReassignTutor(db, sessionId, newTutorId, adminId)
    }
    case 'simulate_cancel': {
      const rev = await revokeSessionZoom(db, sessionId, 'CANCELLED', adminId)
      await db.from('sessions').update({ status: 'cancelled', lifecycle_state: 'CANCELLED' }).eq('id', sessionId)
      return { ok: true, zoom_revoked: rev }
    }
    default:
      return { ok: false, error: 'unknown_simulator_action' }
  }
}

