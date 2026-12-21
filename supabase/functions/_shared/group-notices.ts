// Group sessions: the friends who joined (not the organizer, who gets the normal flow) receive the same session messages.
// Everything here is best effort: a failure for one friend never blocks the organizer or the session.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { waNumber } from './relay.ts'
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
