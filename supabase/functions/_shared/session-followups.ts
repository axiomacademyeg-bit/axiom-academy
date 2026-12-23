// Follow-ups after and before a class: tutor notes reminders (owner's schedule) and the pre-start unpaid alert.
// Run every minute from session-reminders.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { adminCard, sessionCard } from './admin-card.ts'
/** Owner's schedule: notes reminders 15, 30 and 60 minutes after the ask, then every 10 minutes, for up to 3 hours.
 *  The admin hears about it once, at 60 minutes. Stops as soon as notes arrive. */
export const NOTES_REMINDER_MIN = (k: number) => k < 3 ? [15, 30, 60][k] : 60 + 10 * (k - 2)
const NOTES_REMINDER_STOP_MIN = 180
export async function notesReminders(db: SupabaseClient, now: number) {
  const { data } = await db.from('sessions').select('id, ref, tutor_id, subject_id, notes_asked_at, notes_reminders')
    .not('notes_asked_at', 'is', null).is('notes_received_at', null).not('finished_at', 'is', null).eq('status', 'completed')
    .gte('notes_asked_at', new Date(now - (NOTES_REMINDER_STOP_MIN + 15) * 60000).toISOString()).limit(50)
  for (const s of data ?? []) {
    const k = Number(s.notes_reminders ?? 0)
    const dueMin = NOTES_REMINDER_MIN(k)
    if (dueMin > NOTES_REMINDER_STOP_MIN || now < Date.parse(s.notes_asked_at!) + dueMin * 60000) continue
    const { data: claimed } = await db.from('sessions').update({ notes_reminders: k + 1, notes_reminded_at: new Date(now).toISOString() })
      .eq('id', s.id).eq('notes_reminders', k).is('notes_received_at', null).select('id')
    if (!claimed?.length || !s.tutor_id) continue
    const [{ data: tutor }, { data: subject }] = await Promise.all([
      db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = subject?.title ?? 'tutoring'
    const code = s.ref ? `S-${s.ref}` : 'the session'
    const to = waNumber(tutor?.phone ?? null)
    const msg = `📝 تذكير: لسه ما وصلتناش ملاحظات حصة ${title} (${code}). ابعتها هنا (نص أو صور أو ملفات) أو من صفحة الحصة في حسابك.`
    if (to) await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch((e) => console.error('[notes reminder]', e))
    if (dueMin === 60) await notifyAdmin(db, await sessionCard(db, s.id, { icon: '📝', title: 'المدرّس ما بعتش ملاحظات الحصة بعد ساعة', extra: [['التذكيرات', `${k + 1} لحد دلوقتي، وهتكمل كل 10 دقايق لحد 3 ساعات`]], ask: 'كلّم المدرّس' })).catch(() => {})
  }
}

/** A class that is not paid (or not even priced) 2 hours before it starts: one admin alert. Never cancels it. */
export async function unpaidBeforeStart(db: SupabaseClient, now: number) {
  const { data } = await db.from('sessions').select('id, payment_state, payment_amount')
    .in('status', ['requested', 'scheduled']).is('payment_prestart_alerted_at', null)
    .in('payment_state', ['awaiting_price', 'link_sent', 'proof_submitted', 'rejected'])
    .gt('starts_at', new Date(now).toISOString()).lte('starts_at', new Date(now + 2 * 3600e3).toISOString()).limit(50)
  for (const s of data ?? []) {
    const { data: claimed } = await db.from('sessions').update({ payment_prestart_alerted_at: new Date(now).toISOString() }).eq('id', s.id).is('payment_prestart_alerted_at', null).select('id')
    if (!claimed?.length) continue
    const state = ({ awaiting_price: 'لسه ما اتحددش السعر / طريقة الدفع', link_sent: 'بعتنا بيانات الدفع والطالب ما دفعش', proof_submitted: 'الطالب رفع إيصال ومستني مراجعتك', rejected: 'الإيصال اترفض والطالب ما رفعش غيره' } as Record<string, string>)[s.payment_state]
    await notifyAdmin(db, await sessionCard(db, s.id, { icon: '💳', title: 'الحصة بعد أقل من ساعتين والدفع لسه ما خلصش', extra: [['الحالة', state], ['المبلغ', s.payment_amount ? `${s.payment_amount} EGP` : null], ['الحصة', 'ما اتلغتش تلقائي']], ask: 'كلّم الطالب أو أكّد الدفع' })).catch(() => {})
  }
}

const H = 3600e3
/** Scenarios 10/11: the person who has to answer a proposed time hears again after 1 h and 6 h without a reply.
 *  (The tutor-offer stage has its own SLA nudge; 12 h of silence still goes to the admin in coordinationMaintenance.) */
export const NUDGE_AFTER_H = [1, 6]
export async function coordinationNudges(db: SupabaseClient, now: number) {
  const { data } = await db.from('session_coordination').select('session_id, revision, expected_party, proposed_at, updated_at, state, student_id, tutor_id, nudged_revision, nudges')
    .eq('state', 'open').lt('updated_at', new Date(now - NUDGE_AFTER_H[0] * H).toISOString()).limit(50)
  for (const c of data ?? []) {
    const k = c.nudged_revision === c.revision ? Number(c.nudges ?? 0) : 0
    if (k >= NUDGE_AFTER_H.length || now < Date.parse(c.updated_at) + NUDGE_AFTER_H[k] * H) continue
    if (!c.proposed_at || Date.parse(c.proposed_at) < now + 30 * 60000) continue   // too close: the admin path takes over
    const { data: s } = await db.from('sessions').select('id, ref, subject_id, lifecycle_state, status, is_test, student_timezone').eq('id', c.session_id).maybeSingle()
    if (!s || s.lifecycle_state === 'TUTOR_OFFERED' || !['requested', 'scheduled'].includes(s.status) || s.is_test) continue
    const { data: claimed } = await db.from('session_coordination').update({ nudged_revision: c.revision, nudges: k + 1 })
      .eq('session_id', c.session_id).eq('revision', c.revision).eq('state', 'open').select('session_id')
    if (!claimed?.length) continue
    const tutor = c.expected_party === 'tutor'
    const who = tutor ? c.tutor_id : c.student_id
    const [{ data: p }, { data: sub }] = await Promise.all([
      db.from('profiles').select('phone, timezone').eq('id', who).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const to = waNumber(p?.phone)
    if (!to) continue
    const title = sub?.title ?? 'الحصة'
    const tz = (tutor ? null : s.student_timezone) || p?.timezone || 'Africa/Cairo'
    const at = new Intl.DateTimeFormat('ar-EG', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(c.proposed_at))
    const link = tutor ? `https://axiomacademyeg.com/tutor/sessions/${s.id}` : 'https://axiomacademyeg.com/dashboard/sessions'
    const msg = `⏰ تذكير: لسه مستنيين ردك على ميعاد حصة ${title}${tutor && s.ref ? ` (S-${s.ref})` : ''} المقترح: ${at}. وافق أو اقترح ميعاد تاني من هنا: ${link}`
    await sendSessionUpdate(db, to, tutor ? 'tutor' : 'student', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch((e) => console.error('[nudge]', e))
  }
}

/** Scenarios 10/11: 24 h after the last change, with both reminders sent and still no answer.
 *  The tutor is the one stalling → the request goes to other matching free tutors (nobody free → one admin card).
 *  The student is the one stalling → nothing more is sent; the request auto-cancels when its time passes (expireStaleRequests). */
export const STALL_REOFFER_H = 24
export async function stalledThreads(db: SupabaseClient, now: number) {
  const { data } = await db.from('session_coordination').select('session_id, revision, expected_party, tutor_id, nudged_revision, nudges, updated_at')
    .eq('state', 'open').eq('expected_party', 'tutor').gte('nudges', NUDGE_AFTER_H.length).lt('nudges', NUDGE_AFTER_H.length + 1)
    .lt('updated_at', new Date(now - STALL_REOFFER_H * H).toISOString()).limit(20)
  for (const c of data ?? []) {
    if (c.nudged_revision !== c.revision) continue
    const { data: claimed } = await db.from('session_coordination').update({ nudges: NUDGE_AFTER_H.length + 1 })
      .eq('session_id', c.session_id).eq('revision', c.revision).eq('state', 'open').eq('nudges', c.nudges).select('session_id')
    if (!claimed?.length) continue
    const { data: s } = await db.from('sessions').select('id, ref, subject_id, student_id, lifecycle_state, is_test').eq('id', c.session_id).maybeSingle()
    if (!s || s.is_test || s.lifecycle_state === 'TUTOR_OFFERED') continue
    const r = await (await import('./substitute.ts')).reofferStalled(db, s.id, now)
    if (r.ok) {
      const { data: old } = await db.from('profiles').select('phone').eq('id', c.tutor_id).maybeSingle()
      const to = waNumber(old?.phone)
      if (to) {
        const msg = `ℹ️ طلب الحصة S-${s.ref} اتحوّل لمدرّس تاني لأن الميعاد فضل من غير رد 24 ساعة. مش مطلوب منك حاجة.`
        await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: ['الحصة', msg] }]).catch(() => {})
      }
      await notifyAdmin(db, await sessionCard(db, s.id, { icon: '🔁', title: 'المدرّس ما ردش على الميعاد 24 ساعة: الطلب اتعرض على مدرّسين تانيين', extra: [['اتعرضت على', r.offered.join('، ')]] })).catch(() => {})
    } else if (r.why === 'nobody' || r.why === 'too_close') {
      await notifyAdmin(db, await sessionCard(db, s.id, { icon: '⏳', title: 'المدرّس ما ردش على الميعاد 24 ساعة', extra: [['السبب', r.why === 'nobody' ? 'مفيش مدرّس تاني متسجل للمادة دي وفاضي' : 'الحصة قربت ومفيش وقت لعرض جديد']], ask: 'كلّم المدرّس أو اختار مدرّس تاني من صفحة الحصة' })).catch(() => {})
    }
  }
}

/** Scenario 13: an agreed class waiting for the admin's approval → reminders 30 min and 2 h after the agreement (approval stays manual). */
export const APPROVAL_NUDGE_MIN = [30, 120]
export async function approvalNudges(db: SupabaseClient, now: number) {
  const { data } = await db.from('sessions').select('id, approval_nudges, starts_at, is_test')
    .eq('lifecycle_state', 'PENDING_ADMIN_APPROVAL').neq('admin_approval_status', 'APPROVED').in('status', ['requested', 'scheduled'])
    .lt('approval_nudges', APPROVAL_NUDGE_MIN.length).limit(50)
  for (const s of data ?? []) {
    if (s.is_test) continue
    const { data: c } = await db.from('session_coordination').select('agreed_at').eq('session_id', s.id).maybeSingle()
    if (!c?.agreed_at) continue
    const k = Number(s.approval_nudges ?? 0)
    const waited = Math.round((now - Date.parse(c.agreed_at)) / 60000)
    if (waited < APPROVAL_NUDGE_MIN[k]) continue
    const { data: claimed } = await db.from('sessions').update({ approval_nudges: k + 1 }).eq('id', s.id).eq('approval_nudges', k).select('id')
    if (!claimed?.length) continue
    const left = Math.round((Date.parse(s.starts_at) - now) / 60000)
    await notifyAdmin(db, await sessionCard(db, s.id, { icon: '⏳', title: 'حصة متفق عليها مستنية موافقتك', extra: [['مستنية بقالها', waited >= 60 ? `${Math.floor(waited / 60)} ساعة ${waited % 60 ? `و${waited % 60} دقيقة` : ''}` : `${waited} دقيقة`], ['فاضل على الحصة', left >= 60 ? `${Math.floor(left / 60)} ساعة` : `${left} دقيقة`]], ask: 'افتح الحصة واختار طريقة الدفع ووافق' })).catch(() => {})
  }
}

/** Scenario 48: a student deleted their account with classes booked (queued by delete_my_account).
 *  Cancelled class → the tutor hears the time is free again (the Zoom meeting is already queued for deletion).
 *  Group class handed to a classmate → that classmate is told they now organise it. The admin always gets a card. */
export async function accountDeletionNotices(db: SupabaseClient) {
  const { data } = await db.from('account_deletion_notices').select('*').is('handled_at', null).order('created_at').limit(20)
  for (const n of data ?? []) {
    const { data: claimed } = await db.from('account_deletion_notices').update({ handled_at: new Date().toISOString() }).eq('id', n.id).is('handled_at', null).select('id')
    if (!claimed?.length) continue
    const title = n.subject ?? 'الحصة'
    const when = (tz: string) => n.starts_at ? new Intl.DateTimeFormat('ar-EG', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(n.starts_at)) : ''
    const code = n.ref ? `S-${n.ref}` : undefined
    let told = 'محدش'
    if (n.kind === 'cancelled' && n.tutor_id && n.status === 'scheduled') {
      const { data: t } = await db.from('profiles').select('phone').eq('id', n.tutor_id).maybeSingle()
      const to = waNumber(t?.phone)
      if (to) {
        const msg = `❌ حصة ${title}${code ? ` (${code})` : ''} يوم ${when('Africa/Cairo')} اتلغت، لأن الطالب قفل حسابه على المنصة. الميعاد ده بقى فاضي عندك.`
        await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).then(() => { told = 'المدرّس' }).catch((e) => console.error('[deleted-account]', e))
      }
    }
    if (n.kind === 'handed_over' && n.new_owner) {
      const { data: p } = await db.from('profiles').select('phone, timezone').eq('id', n.new_owner).maybeSingle()
      const to = waNumber(p?.phone)
      if (to) {
        const msg = `👥 صاحب الحصة الجماعية ${title} يوم ${when(p?.timezone || 'Africa/Cairo')} قفل حسابه. الحصة لسه في ميعادها، وانت بقيت المسؤول عنها: https://axiomacademyeg.com/dashboard/sessions`
        await sendSessionUpdate(db, to, 'student', msg, [{ name: 'session_live_update', params: [title, msg] }]).then(() => { told = 'الطالب اللي استلم الحصة' }).catch((e) => console.error('[deleted-account]', e))
      }
    }
    await notifyAdmin(db, adminCard({
      icon: '🗑️', title: n.kind === 'cancelled' ? 'طالب قفل حسابه وحصته اتلغت' : 'طالب قفل حسابه وحصته الجماعية اتنقلت', code,
      rows: [['الطالب', n.student_name], ['المادة', title], ['الميعاد', `${when('Africa/Cairo')} (القاهرة)`], ['الحالة قبلها', n.status], ['الدفع', n.payment_state], ['اتبلغ', told], ['Zoom', n.kind === 'cancelled' ? 'الاجتماع هيتمسح تلقائي' : null]],
      ask: ['paid', 'proof_submitted'].includes(n.payment_state) ? 'كان دافع أو باعت إيصال: قرر لو هترجع الفلوس' : undefined,
    })).catch(() => {})
  }
}

/** Scenario 45 + migration 140: ~20 min after a class finishes, each student in it is asked for 1–5 stars (a WhatsApp list
 *  inside the 24-hour chat; otherwise a template message) plus a login-free survey link for the class and the tutor.
 *  Asked once per class, within 24 h. */
export const RATING_AFTER_MIN = 20
/** The student's own survey link for one class (created once, valid 14 days from the latest ask). */
export async function feedbackLink(db: SupabaseClient, sessionId: string, studentId: string): Promise<string | null> {
  const { data, error } = await db.from('session_feedback_links')
    .upsert({ session_id: sessionId, student_id: studentId, expires_at: new Date(Date.now() + 14 * 864e5).toISOString() }, { onConflict: 'session_id,student_id' })
    .select('token').single()
  if (error || !data?.token) { console.error('[feedback link]', error?.message); return null }
  return `https://axiomacademyeg.com/rate/${data.token}`
}
export async function ratingAsks(db: SupabaseClient, now: number) {
  const { data } = await db.from('sessions').select('id, ref, student_id, tutor_id, subject_id, is_group, is_test, finished_at')
    .eq('status', 'completed').is('rating_asked_at', null).not('finished_at', 'is', null).not('tutor_id', 'is', null)
    .lte('finished_at', new Date(now - RATING_AFTER_MIN * 60000).toISOString()).gte('finished_at', new Date(now - 24 * 3600e3).toISOString()).limit(20)
  for (const s of data ?? []) {
    const { data: claimed } = await db.from('sessions').update({ rating_asked_at: new Date(now).toISOString() }).eq('id', s.id).is('rating_asked_at', null).select('id')
    if (!claimed?.length || s.is_test) continue
    const { data: seats } = s.is_group ? await db.from('session_participants').select('student_id').eq('session_id', s.id) : { data: [] }
    const students = [...new Set([s.student_id, ...(seats ?? []).map((x: { student_id: string }) => x.student_id)].filter(Boolean))]
    const [{ data: sub }, { data: tutor }] = await Promise.all([
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
      db.from('profiles').select('full_name').eq('id', s.tutor_id).maybeSingle(),
    ])
    const title = sub?.title ?? 'الحصة'
    const tutorName = String(tutor?.full_name ?? '').trim().split(/\s+/)[0]
    const { askChoices } = await import('./session-buttons.ts')
    for (const student of students) {
      const { data: p } = await db.from('profiles').select('phone').eq('id', student).maybeSingle()
      const to = waNumber(p?.phone)
      if (!to) continue
      const link = await feedbackLink(db, s.id, student)
      const body = `⭐ إيه رأيك في حصة ${title}${tutorName ? ` مع ${tutorName}` : ''}؟ اختار تقييمك:`
      const r = await askChoices(db, { to, party: 'student', kind: 'rate_session', sessionId: s.id, body, ref: { student_id: student }, expiresMin: 3 * 24 * 60 }).catch(() => ({ id: null }))
      if (!r.id) {
        const msg = `⭐ إيه رأيك في حصة ${title}${tutorName ? ` و${tutorName}` : ' والمدرّس'}؟ قولنا رأيك في دقيقة: ${link ?? 'https://axiomacademyeg.com/dashboard/sessions'}`
        await sendSessionUpdate(db, to, 'student', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch((e) => console.error('[rating ask]', e))
      }
    }
  }
}

const ASPECT_AR: Record<string, string> = { explain: 'الشرح', pace: 'سرعة الشرح', punctual: 'الالتزام بالميعاد', prepared: 'التحضير', interact: 'الرد على الأسئلة', tech: 'الصوت والصورة' }
const AGAIN_AR: Record<string, string> = { yes: 'أيوه', maybe: 'ممكن', no: 'لأ' }
/** Feedback that needs attention (class or tutor ≤2 stars, or "would not book again") → one admin card, once per change.
 *  Waits 10 minutes after the last edit so a student still filling the survey produces one card, not several. */
export const ALERT_SETTLE_MIN = 10
export async function ratingAlerts(db: SupabaseClient, now = Date.now()) {
  const { data } = await db.from('session_ratings').select('session_id, student_id, stars, comment, tutor_stars, tutor_comment, again, improve, source')
    .or('stars.lte.2,tutor_stars.lte.2,again.eq.no').is('alerted_at', null).lte('updated_at', new Date(now - ALERT_SETTLE_MIN * 60000).toISOString()).limit(20)
  for (const r of data ?? []) {
    const { data: claimed } = await db.from('session_ratings').update({ alerted_at: new Date(now).toISOString() }).eq('session_id', r.session_id).eq('student_id', r.student_id).is('alerted_at', null).select('session_id')
    if (!claimed?.length) continue
    const { data: ses } = await db.from('sessions').select('is_test').eq('id', r.session_id).maybeSingle()
    if (ses?.is_test) continue   // test classes never page the admins
    const { data: st } = await db.from('profiles').select('full_name, phone').eq('id', r.student_id).maybeSingle()
    const tutorLow = (r.tutor_stars != null && r.tutor_stars <= 2) || r.again === 'no'
    const title = r.stars <= 2 && tutorLow ? 'تقييم ضعيف للحصة والمدرّس' : tutorLow ? 'تقييم ضعيف للمدرّس' : `تقييم ضعيف للحصة (${r.stars} من 5)`
    const quote = (v: string | null) => (v ? `"${String(v).slice(0, 300)}"` : null)
    await notifyAdmin(db, await sessionCard(db, r.session_id, { icon: '⭐', title, extra: [
      ['اللي قيّم', `${st?.full_name ?? 'طالب'}${st?.phone ? ` (+${String(st.phone).replace(/\D/g, '')})` : ''}`],
      ['الحصة', `${r.stars} من 5`], ['المدرّس', r.tutor_stars != null ? `${r.tutor_stars} من 5` : null],
      ['يحجز معاه تاني؟', r.again ? AGAIN_AR[r.again] : null],
      ['محتاج يتحسن', (r.improve ?? []).length ? (r.improve as string[]).map((k) => ASPECT_AR[k] ?? k).join('، ') : null],
      ['عن الحصة', quote(r.comment)], ['عن المدرّس', quote(r.tutor_comment)],
      ['من', r.source === 'whatsapp' ? 'واتساب' : r.source === 'link' ? 'لينك التقييم' : 'المنصة'],
    ], ask: 'كلّم الطالب وشوف إيه اللي حصل مع المدرّس، وبعدها علّم عليه "اتعامل معاه" في صفحة التقييمات' })).catch(() => {})
  }
}

/** Scenario 57: the shared Google Drive (recordings, notes, receipts) filling up. Checked every 6 hours; the admin
 *  hears at 80% and again at 95%, once per level, and the level resets when usage drops below 75%. */
export async function driveQuotaCheck(db: SupabaseClient, now: number, read?: () => Promise<{ usage: number; limit: number } | null>) {
  const slot = new Date(now).toISOString().slice(0, 13).replace(/T(\d\d)$/, (_, h) => `T${String(Math.floor(Number(h) / 6) * 6).padStart(2, '0')}`)
  const { data: st } = await db.from('assistant_state').select('value').eq('key', 'drive_quota_checked').maybeSingle()
  if (!read && st?.value === slot) return null
  await db.from('assistant_state').upsert({ key: 'drive_quota_checked', value: slot, updated_at: new Date(now).toISOString() })
  const q = await (read ?? (async () => {
    const { driveToken } = await import('./relay.ts')
    const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota', { headers: { Authorization: `Bearer ${await driveToken()}` } })
    const d = await r.json().catch(() => null)
    const usage = Number(d?.storageQuota?.usage), limit = Number(d?.storageQuota?.limit)
    if (!r.ok) throw new Error(`drive_about ${r.status}: ${String(d?.error?.message ?? '').slice(0, 120)}`)
    return Number.isFinite(usage) && limit > 0 ? { usage, limit } : null   // no limit = unlimited plan
  }))()
  if (!q) return null
  const pct = Math.round((q.usage / q.limit) * 1000) / 10
  const level = pct >= 95 ? 2 : pct >= 80 ? 1 : 0
  const { data: prev } = await db.from('assistant_state').select('value').eq('key', 'drive_quota_alert').maybeSingle()
  const before = Number(prev?.value ?? 0)
  await db.from('assistant_state').upsert({ key: 'drive_quota', value: JSON.stringify({ pct, usage: q.usage, limit: q.limit, at: new Date(now).toISOString() }), updated_at: new Date(now).toISOString() })
  if (level > before) {
    const gb = (b: number) => `${(b / 1024 ** 3).toFixed(1)} GB`
    await notifyAdmin(db, adminCard({ icon: level === 2 ? '🚨' : '⚠️', title: level === 2 ? 'Google Drive قرب يتملي' : 'Google Drive عدّى 80%', rows: [['المستخدم', `${gb(q.usage)} من ${gb(q.limit)} (${pct}%)`], ['الفاضي', gb(Math.max(q.limit - q.usage, 0))],
      ['لو اتملى', 'التسجيلات والملاحظات والإيصالات الجديدة مش هتترفع']], ask: 'امسح تسجيلات قديمة أو كبّر مساحة الحساب' })).catch(() => {})
  }
  if (level !== before && (level > before || pct < 75)) await db.from('assistant_state').upsert({ key: 'drive_quota_alert', value: String(level), updated_at: new Date(now).toISOString() })
  return { pct, level }
}
