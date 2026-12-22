// Group sessions: the friends who joined (not the organizer, who gets the normal flow) receive the same session messages.
// Everything here is best effort: a failure for one friend never blocks the organizer or the session.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from './relay.ts'
import { releaseDue, reminderDue } from './group-pay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { pushUser } from './push.ts'
import { zoomButton } from './zoom-links.ts'

export type Member = { id: string; full_name: string | null; phone: string | null; timezone: string | null }

/** The joined friends of a group session (organizer excluded). Empty for a normal session. */
export async function groupMembers(db: SupabaseClient, s: { id: string; student_id: string; is_group?: boolean | null }): Promise<Member[]> {
  if (!s.is_group) return []
  const { data: seats } = await db.from('session_participants').select('student_id').eq('session_id', s.id).neq('student_id', s.student_id)
  const ids = (seats ?? []).map((x) => x.student_id as string)
  if (!ids.length) return []
  const { data } = await db.from('profiles').select('id, full_name, phone, timezone').in('id', ids)
  return (data ?? []) as Member[]
}

const stamp = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
const firstName = (n: string | null | undefined) => String(n ?? '').trim().split(/\s+/)[0] || 'there'

/** Session confirmed: friends get the time (no price, no payment wording: that is the organizer's business). */
export async function notifyGroupConfirmed(db: SupabaseClient, sessionId: string) {
  const { data: s } = await db.from('sessions').select('id, ref, student_id, starts_at, is_group, is_test, student_timezone').eq('id', sessionId).maybeSingle()
  if (!s || s.is_test) return 0
  let sent = 0
  for (const m of await groupMembers(db, s)) {
    try {
      const at = stamp(s.starts_at, m.timezone || s.student_timezone || 'Africa/Cairo')
      await pushUser(db, m.id, { url: '/dashboard/sessions', en: { title: 'Session confirmed', body: 'Your group class time is confirmed.' }, ar: { title: 'الحصة اتأكدت', body: 'ميعاد حصة الجروب اتثبت.' } }).catch(() => 0)
      const to = waNumber(m.phone)
      if (!to) continue
      const ref = `S${s.id.slice(0, 8)} / group`
      const r = await sendSessionUpdate(db, to, 'student', `✅ *تم تأكيد حصة الجروب*\n• الميعاد: ${at}\n• رابط الدخول يوصلك قبل الحصة بـ 5 دقايق\n${ref}`, [{ name: 'session_time_agreed', params: [at, ref] }])
      if (r.id) sent++
    } catch (e) { console.error('[group] confirm notice', e) }
  }
  return sent
}

/** T-5 minutes: each friend gets the Zoom link (same meeting as the organizer). */
export async function notifyGroupLinks(db: SupabaseClient, s: { id: string; student_id: string; is_group?: boolean | null; is_test?: boolean | null; starts_at: string; student_timezone?: string | null }, link: string | null, title: string, meeting: string | null, passcode: string | null) {
  if (!link || s.is_test) return 0
  const button = zoomButton(link)
  let sent = 0
  for (const m of await groupMembers(db, s)) {
    try {
      await pushUser(db, m.id, { url: '/dashboard/sessions', en: { title: `🎥 ${title} starts in 5 minutes`, body: 'Tap to open your session and join Zoom.' }, ar: { title: `🎥 حصة ${title} تبدأ بعد 5 دقائق`, body: 'اضغط لفتح الحصة والدخول على Zoom.' } }).catch(() => 0)
      const to = waNumber(m.phone)
      if (!to) continue
      const at = stamp(s.starts_at, m.timezone || s.student_timezone || 'Africa/Cairo')
      const body = `🎥 حصة ${title} تبدأ بعد 5 دقائق (${at}).\n${link}${meeting ? `\nرقم الاجتماع: ${meeting}` : ''}${passcode ? `\nرمز الدخول: ${passcode}` : ''}`
      const r = await sendSessionUpdate(db, to, 'student', body, button ? [
        { name: 'session_join_details', params: [title, at, meeting ?? '—', passcode ?? '—'], button },
        { name: 'student_session_starting', params: [firstName(m.full_name), title, at, '60'], button },
      ] : [])
      if (r.id) sent++
    } catch (e) { console.error('[group] link notice', e) }
  }
  return sent
}

/** After the tutor's notes/notebook pass the checks: the same message reaches every friend. */
export async function notifyGroupNotes(db: SupabaseClient, s: { id: string; student_id: string; is_group?: boolean | null }, title: string, body: string) {
  let sent = 0
  for (const m of await groupMembers(db, s)) {
    try {
      const to = waNumber(m.phone)
      if (!to) continue
      const r = await sendSessionUpdate(db, to, 'student', `📝 ملاحظات المدرّس عن حصة ${title}:\n\n${body}\n\nموجودة كمان في حسابك: https://axiomacademyeg.com/dashboard/sessions`, [{ name: 'session_notes_ready', params: [title, body] }])
      if (r.id) sent++
    } catch (e) { console.error('[group] notes notice', e) }
  }
  return sent
}

/** Each minute: a friend who has not paid gets one nudge after 6h and one last call under 12h before the class; the admin hears about the last call. */
export async function checkGroupPayments(db: SupabaseClient, now = Date.now()) {
  const { data: rows } = await db.from('session_participants').select('session_id, student_id, pay_amount, pay_price_at, pay_reminder_at, pay_overdue_alerted_at')
    .eq('pay_state', 'awaiting').not('pay_price_at', 'is', null).limit(100)
  let sent = 0
  for (const r of rows ?? []) {
    try {
      const { data: s } = await db.from('sessions').select('id, ref, student_id, subject_id, starts_at, status, is_test').eq('id', r.session_id).maybeSingle()
      if (!s || s.is_test || !['requested', 'scheduled'].includes(String(s.status)) || s.student_id === r.student_id) continue
      if (releaseDue(now, r.pay_overdue_alerted_at, s.starts_at)) { if (await releaseSeat(db, s, r)) sent++; continue }
      const due = reminderDue(now, { priceAt: r.pay_price_at, remindedAt: r.pay_reminder_at, alertedAt: r.pay_overdue_alerted_at }, s.starts_at)
      if (!due) continue
      const stamp = due === 'first' ? { pay_reminder_at: new Date(now).toISOString() } : { pay_overdue_alerted_at: new Date(now).toISOString() }
      const { data: claimed } = await db.from('session_participants').update(stamp).eq('session_id', r.session_id).eq('student_id', r.student_id).eq('pay_state', 'awaiting')
        .is(due === 'first' ? 'pay_reminder_at' : 'pay_overdue_alerted_at', null).select('student_id')
      if (!claimed?.length) continue
      const [{ data: p }, { data: subject }] = await Promise.all([
        db.from('profiles').select('full_name, phone').eq('id', r.student_id).maybeSingle(),
        s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
      ])
      const title = subject?.title ?? 'Group class'
      const text = due === 'first'
        ? `⏰ تذكير: مكانك في حصة الجروب (${title}) لسه ما اتدفعش. حوّل ${r.pay_amount} EGP وارفع الإيصال من «جلساتي».`
        : `⚠️ آخر تذكير: حصة الجروب (${title}) هتبدأ بعد أقل من 12 ساعة ومكانك لسه ما اتدفعش. ارفع الإيصال من «جلساتي» أو كلمنا. لو ما اتدفعش قبل الحصة بساعتين، مكانك هيتلغي تلقائي.`
      await pushUser(db, r.student_id, { url: '/dashboard/sessions', en: { title: `⏰ ${title}`, body: `Your seat (${r.pay_amount} EGP) is not paid yet. Upload your receipt.` }, ar: { title: `⏰ ${title}`, body: `مكانك (${r.pay_amount} EGP) لسه ما اتدفعش. ارفع الإيصال.` } }).catch(() => 0)
      const to = waNumber(p?.phone)
      if (to) await sendSessionUpdate(db, to, 'student', text, [{ name: 'session_live_update', params: [title, text] }]).catch(() => ({ id: null }))
      if (due === 'last') await notifyAdmin(db, `⏳ Group class ${title}: ${String(p?.full_name ?? 'a friend').split(' ')[0]} still has not paid (${r.pay_amount} EGP) and the class is under 12 hours away. Chase them or release the seat.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`).catch(() => {})
      sent++
    } catch (e) { console.error('[group] payment reminder', e) }
  }
  return sent
}

/** Scenario 19: 2 h before the class a seat that is still unpaid after the last reminder is released.
 *  The class goes on with the others at the same price; the friend, the organizer and the admin are told. */
async function releaseSeat(db: SupabaseClient, s: { id: string; student_id: string; subject_id: string | null }, r: { student_id: string; pay_amount: number | null }) {
  const { data: gone } = await db.from('session_participants').delete().eq('session_id', s.id).eq('student_id', r.student_id).eq('pay_state', 'awaiting').select('student_id')
  if (!gone?.length) return false
  const { count } = await db.from('session_participants').select('student_id', { count: 'exact', head: true }).eq('session_id', s.id)
  await db.from('sessions').update({ student_count: Math.max(1, count ?? 1) }).eq('id', s.id)
  const [{ data: friend }, { data: owner }, { data: subject }] = await Promise.all([
    db.from('profiles').select('full_name, phone').eq('id', r.student_id).maybeSingle(),
    db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle(),
    s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const title = subject?.title ?? 'Group class'
  const name = String(friend?.full_name ?? '').split(' ')[0] || 'صاحبك'
  const toFriend = waNumber(friend?.phone), toOwner = waNumber(owner?.phone)
  const toF = `مكانك في حصة الجروب (${title}) اتلغى لأنه ما اتدفعش قبل الحصة بساعتين. لو عايز تحضر، احجز حصة جديدة أو كلمنا.`
  const toO = `ℹ️ ${name} ما دفعش مكانه في حصة ${title}، فمكانه اتلغى. الحصة قائمة في ميعادها وسعرك زي ما هو.`
  if (toFriend) await sendSessionUpdate(db, toFriend, 'student', toF, [{ name: 'session_live_update', params: [title, toF] }]).catch(() => ({ id: null }))
  if (toOwner) await sendSessionUpdate(db, toOwner, 'student', toO, [{ name: 'session_live_update', params: [title, toO] }]).catch(() => ({ id: null }))
  await pushUser(db, r.student_id, { url: '/dashboard/sessions', en: { title: 'Seat released', body: `Your unpaid seat in ${title} was released.` }, ar: { title: 'مكانك اتلغى', body: `مكانك في ${title} اتلغى لأنه ما اتدفعش.` } }).catch(() => 0)
  await notifyAdmin(db, `👥 Group class ${title}: ${name}'s unpaid seat (${r.pay_amount ?? '?'} EGP) was released 2 h before the start. The class goes on; the others' price is unchanged.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`).catch(() => {})
  return true
}
