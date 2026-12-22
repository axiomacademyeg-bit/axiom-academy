// Cancellations, from anywhere (student dashboard, admin dashboard, WhatsApp, or a request whose time passed).
// The database stamps cancelled_at / cancel_reason (migration 123); this minute job does everything after:
// closes the Zoom meeting, gives back a paid class as a credit, and tells everyone involved.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { sessionCard } from './admin-card.ts'
import { revokeSessionZoom } from './sessions.ts'
import { groupMembers } from './group-notices.ts'

const MIN = 60_000
const BOOK = 'https://axiomacademyeg.com/dashboard/book'
const when = (iso: string | null, tz = 'Africa/Cairo') => iso ? new Intl.DateTimeFormat('ar-EG', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : ''

/** A request whose start time passed before it was confirmed is cancelled (reason "expired"). */
export async function expireStaleRequests(db: SupabaseClient, now = Date.now()) {
  const { data } = await db.from('sessions').select('id, status, schedule_state, admin_approval_status')
    .in('status', ['requested', 'scheduled']).is('finished_at', null).lt('starts_at', new Date(now).toISOString()).limit(100)
  let n = 0
  for (const s of data ?? []) {
    const confirmed = s.status === 'scheduled' && s.schedule_state === 'confirmed' && s.admin_approval_status === 'APPROVED'
    if (confirmed) continue
    const { data: done, error } = await db.from('sessions').update({ status: 'cancelled', cancel_reason: 'expired', lifecycle_state: 'CANCELLED' })
      .eq('id', s.id).eq('status', s.status).is('finished_at', null).select('id')
    if (error) console.error('[cancel] expire', s.id, error.message)
    if (done?.length) n++
  }
  return n
}

/** Everything that follows a cancellation, once per session. */
export async function handleCancellations(db: SupabaseClient, now = Date.now()) {
  const { data } = await db.from('sessions').select('id').eq('status', 'cancelled').is('cancel_handled_at', null)
    .gte('cancelled_at', new Date(now - 7 * 24 * 60 * MIN).toISOString()).limit(50)
  let n = 0
  for (const row of data ?? []) {
    const { data: claimed } = await db.from('sessions').update({ cancel_handled_at: new Date(now).toISOString() }).eq('id', row.id).is('cancel_handled_at', null).select('*')
    const s = claimed?.[0]
    if (!s) continue
    try { await handleOne(db, s); n++ } catch (e) { console.error('[cancel] handle', s.id, e) }
  }
  return n
}

async function addCredit(db: SupabaseClient, studentId: string) {
  const { data: p } = await db.from('profiles').select('free_session_credits').eq('id', studentId).maybeSingle()
  const { error } = await db.from('profiles').update({ free_session_credits: Number(p?.free_session_credits ?? 0) + 1 }).eq('id', studentId)
  return !error
}

const flat = (t: string) => t.replace(/\s*\n+\s*/g, ' · ')

async function handleOne(db: SupabaseClient, s: Record<string, any>) {
  const reason = String(s.cancel_reason ?? 'admin')
  const code = s.ref ? `S-${s.ref}` : 'the booking'
  const [{ data: subject }, { data: student }, { data: tutor }] = await Promise.all([
    s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('profiles').select('phone, timezone').eq('id', s.student_id).maybeSingle(),
    s.tutor_id ? db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const title = (subject as any)?.title ?? 'session'
  const at = when(s.starts_at, s.student_timezone ?? (student as any)?.timezone ?? 'Africa/Cairo')

  if (s.zoom_meeting_id) await revokeSessionZoom(db, s.id, 'CANCELLED', null).catch((e) => console.error('[cancel] zoom', e))

  // A paid class comes back as one class credit (owner's rule). Pay-later and free classes owe nothing.
  const credited = s.payment_state === 'paid' && Number(s.payment_amount ?? 0) > 0 ? await addCredit(db, s.student_id) : false
  const friends = await groupMembers(db, s as any).catch(() => [])
  const friendCredits: string[] = []
  if (friends.length) {
    const { data: seats } = await db.from('session_participants').select('student_id').eq('session_id', s.id).eq('pay_state', 'paid')
    for (const seat of seats ?? []) {
      if (seat.student_id !== s.student_id && await addCredit(db, seat.student_id as string)) friendCredits.push(seat.student_id as string)
    }
  }
  const creditLine = '\n💳 الحصة اللي دفعتها اتحسبت رصيد في حسابك، وهتتخصم من حجزك الجاي.'

  const studentTo = waNumber((student as any)?.phone)
  const studentMsg = reason === 'expired'
    ? `⌛ ميعاد حصة ${title} (${at}) عدّى قبل ما الحصة تتأكد، فاتلغت. احجز ميعاد جديد من هنا:\n${BOOK}`
    : reason === 'tutor'
      ? `😔 للأسف المدرّس اعتذر عن حصة ${title} (${at}) وما لقيناش مدرّس بديل في نفس الميعاد، فالحصة اتلغت. آسفين جدًا.${credited ? creditLine : ''}\nتحجز ميعاد تاني من هنا: ${BOOK}`
    : reason === 'tutor_absent'
      ? `😔 للأسف المدرّس ما دخلش حصة ${title} (${at})، فالحصة اتلغت. آسفين جدًا.${credited ? creditLine : ''}\nتحجز ميعاد تاني من هنا: ${BOOK}`
    : reason === 'student'
      ? `✅ اتلغت حصة ${title} (${at}) زي ما طلبت.${credited ? creditLine : ''}\nتحجز ميعاد تاني من هنا: ${BOOK}`
      : `❌ للأسف حصة ${title} (${at}) اتلغت. فريقنا هيتواصل معاك.${credited ? creditLine : ''}\nتحجز ميعاد تاني من هنا: ${BOOK}`
  if (studentTo && !s.is_test) await sendSessionUpdate(db, studentTo, 'student', studentMsg, [{ name: 'session_live_update', params: [title, flat(studentMsg)] }]).catch((e) => console.error('[cancel] student', e))

  // The tutor hears only that the class is off (no reason, no money). Only if a tutor was already on it.
  const tutorTo = waNumber((tutor as any)?.phone)
  if (tutorTo && !s.is_test && reason !== 'tutor' && reason !== 'tutor_absent') {
    const msg = `❌ حصة ${title} (${code}) يوم ${when(s.starts_at)} اتلغت. مش محتاج تعمل حاجة.`
    await sendSessionUpdate(db, tutorTo, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch((e) => console.error('[cancel] tutor', e))
  }

  for (const f of friends) {
    const to = waNumber(f.phone)
    if (!to || s.is_test) continue
    const msg = `❌ حصة ${title} الجماعية (${when(s.starts_at, f.timezone ?? 'Africa/Cairo')}) اتلغت.${friendCredits.includes(f.id) ? creditLine : ''}`
    await sendSessionUpdate(db, to, 'student', msg, [{ name: 'session_live_update', params: [title, flat(msg)] }]).catch((e) => console.error('[cancel] friend', e))
  }

  const who = reason === 'expired' ? 'الميعاد عدّى قبل ما تتأكد (اتلغت تلقائي)' : reason === 'tutor' ? 'المدرّس اعتذر وما لقيناش بديل (اتلغت تلقائي)' : reason === 'tutor_absent' ? 'المدرّس ما دخلش (اتلغت تلقائي)' : reason === 'student' ? 'الطالب لغاها' : reason === 'system' ? 'النظام' : 'الأدمن'
  const n = (credited ? 1 : 0) + friendCredits.length
  await notifyAdmin(db, await sessionCard(db, s.id, { icon: '❌', title: 'حصة اتلغت', ask: null, extra: [
    ['مين لغاها', who], ['الرصيد', n ? `اتضاف ${n} حصة رصيد` : 'مفيش (ما كانتش مدفوعة)'], ['Zoom', s.zoom_meeting_id ? 'اتقفل' : 'مكانش فيه اجتماع'],
  ] })).catch((e) => console.error('[cancel] admin', e))
}
