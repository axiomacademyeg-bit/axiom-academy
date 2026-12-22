// "I have a problem" from the 5-minute reminder. The press is recorded as an open incident
// (kind student_report) that holds the class, tells the admin and the tutor, and stays open
// until the admin resolves it (or the class is finished / cancelled).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { sessionCard } from './admin-card.ts'

const MIN = 60_000

async function logEvent(db: SupabaseClient, sessionId: string, key: string, detail: unknown) {
  await db.from('session_events').upsert({ dedupe_key: `student_report|${sessionId}|${key}`, session_id: sessionId, kind: 'student.problem', role: 'student', at: new Date().toISOString(), detail }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
}

async function load(db: SupabaseClient, sessionId: string) {
  const { data: s } = await db.from('sessions').select('id, ref, status, finished_at, starts_at, tutor_id, student_id, subject:subjects(title)').eq('id', sessionId).maybeSingle()
  if (!s) return null
  const { data: tu } = s.tutor_id ? await db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle() : { data: null }
  return { s, title: (s as any).subject?.title ?? 'session', code: s.ref ? `S-${s.ref}` : 'the booking', tutorTo: waNumber(tu?.phone) }
}

/** Record the report, hold the class, tell the admin and the tutor. `detail` is what the student said the problem is. */
export async function reportStudentProblem(db: SupabaseClient, sessionId: string, detail: string | null = null): Promise<{ ok: boolean; first: boolean }> {
  const L = await load(db, sessionId)
  if (!L || L.s.finished_at || L.s.status === 'cancelled') return { ok: false, first: false }
  // One open incident per booking: if another kind is already open (e.g. a Zoom disruption) it keeps running; the report is still logged and sent.
  const { data: ins } = await db.from('session_incidents').insert({ session_id: sessionId, kind: 'student_report', step: 'reported', who: 'student' }).select('id').single()
  // first = no report was open yet. If another incident kind blocked the insert, this is still the first report: alert anyway.
  const { data: already } = ins ? { data: null } : await db.from('session_incidents').select('id').eq('session_id', sessionId).eq('kind', 'student_report').eq('status', 'open').limit(1)
  const first = Boolean(ins) || !already?.length
  const start = L.s.starts_at ? Date.parse(L.s.starts_at) : null
  const mins = start ? Math.round((start - Date.now()) / MIN) : null
  const timing = mins === null ? null : mins > 0 ? `الحصة تبدأ بعد ${mins} دقيقة` : `الحصة بدأت من ${-mins} دقيقة`
  await logEvent(db, sessionId, `${Math.floor(Date.now() / (5 * MIN))}|${detail ?? 'pressed'}`, { detail })
  if (first || detail) {
    await notifyAdmin(db, await sessionCard(db, sessionId, {
      icon: '🆘', title: detail ? 'تفاصيل مشكلة الطالب' : 'الطالب داس «عندي مشكلة»',
      extra: [['اللي حصل', detail ?? 'لسه ما حددش المشكلة'], ['التوقيت', timing], ['الحصة', 'متوقفة لحد ما تحلها من لوحة الإدارة']],
      ask: 'كلّم الطالب وحل المشكلة، وبعدها اضغط «اتحلت» في صفحة الحصة',
    })).catch((e) => console.error('[student-problem] admin card', e))
  }
  if (first && L.tutorTo) {
    const msg = `⚠️ الطالب أبلغ عن مشكلة قبل حصة ${L.title} (${L.code}). الإدارة بتتابعها دلوقتي، استنى لحد ما نأكد لك، وهنبعتلك أول ما تتحل.`
    await sendSessionUpdate(db, L.tutorTo, 'tutor', msg, [{ name: 'session_live_update', params: [L.title, msg] }]).catch((e) => console.error('[student-problem] tutor notice', e))
  }
  return { ok: true, first }
}

/** The admin fixed it: close the report and tell both sides. */
export async function resolveStudentProblem(db: SupabaseClient, sessionId: string, note: string | null = null) {
  const { data: closed } = await db.from('session_incidents').update({ status: 'resolved', resolution: 'admin_fixed', resolved_at: new Date().toISOString(), due_at: null })
    .eq('session_id', sessionId).eq('kind', 'student_report').eq('status', 'open').select('id')
  if (!closed?.length) return { ok: false }
  const L = await load(db, sessionId)
  if (!L) return { ok: false }
  await logEvent(db, sessionId, `resolved|${Date.now()}`, { note })
  const { data: st } = await db.from('profiles').select('phone').eq('id', L.s.student_id).maybeSingle()
  const studentTo = waNumber(st?.phone)
  const extra = note ? `\n${note.slice(0, 300)}` : ''
  if (L.tutorTo) {
    const msg = `✅ المشكلة اللي الطالب أبلغ عنها في حصة ${L.title} (${L.code}) اتحلت. تقدر تكمل الحصة عادي.${extra}`
    await sendSessionUpdate(db, L.tutorTo, 'tutor', msg, [{ name: 'session_live_update', params: [L.title, msg] }]).catch(() => {})
  }
  if (studentTo) {
    const msg = `✅ المشكلة اتحلت. تقدر تدخل حصة ${L.title} (${L.code}) دلوقتي.${extra}`
    await sendSessionUpdate(db, studentTo, 'student', msg, [{ name: 'session_live_update', params: [L.title, msg] }]).catch(() => {})
  }
  return { ok: true }
}
