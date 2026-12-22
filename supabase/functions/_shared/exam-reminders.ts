import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { pushUser } from './push.ts'

/** Returns the current hour (0–23) and YYYY-MM-DD in the given IANA timezone. */
export function localClock(tz: string | null | undefined, nowMs = Date.now()): { hour: number; dateIso: string } {
  const safeTz = tz?.trim() || 'Africa/Cairo'
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date(nowMs))
    const get = (k: string) => parts.find((p) => p.type === k)?.value ?? ''
    const hour = Number(get('hour')) % 24
    const dateIso = `${get('year')}-${get('month')}-${get('day')}`
    return { hour: Number.isNaN(hour) ? 12 : hour, dateIso }
  } catch {
    const d = new Date(nowMs)
    return { hour: d.getUTCHours(), dateIso: d.toISOString().slice(0, 10) }
  }
}

/** Quiet hours: 22:00 to 08:00 local time. */
export function isQuietHour(hour: number): boolean {
  return hour >= 22 || hour < 8
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`)
  const b = Date.parse(`${toIso}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000)
}

const KIND_EN: Record<string, string> = { midterm: 'midterm', final: 'final exam', quiz: 'quiz' }
const KIND_AR: Record<string, string> = { midterm: 'الميدتيرم', final: 'الفاينل', quiz: 'الكويز' }

/**
 * Phase 3 & Phase 5:
 * - Finds exams 7, 3, and 1 days away in the student's timezone (outside quiet hours 22:00–08:00)
 *   and sends a push notification deep-linked to `/dashboard/book?subject=<subject_id>`.
 * - Sends a gentle push to churn-risk students (inactive >= 14 days with an exam within 14 days).
 */
export async function runExamAndChurnReminders(db: SupabaseClient, nowMs = Date.now()): Promise<{ examPushes: number; churnPushes: number }> {
  const minDate = new Date(nowMs - 86_400_000).toISOString().slice(0, 10)
  const maxDate = new Date(nowMs + 15 * 86_400_000).toISOString().slice(0, 10)

  const { data: exams } = await db
    .from('exams')
    .select('id, student_id, subject_id, kind, title, exam_date, reminded_7d_at, reminded_3d_at, reminded_1d_at')
    .gte('exam_date', minDate)
    .lte('exam_date', maxDate)

  if (!exams?.length) return { examPushes: 0, churnPushes: 0 }

  const studentIds = [...new Set(exams.map((e) => e.student_id))]
  const subjectIds = [...new Set(exams.map((e) => e.subject_id))]

  const [{ data: students }, { data: subjects }] = await Promise.all([
    db.from('profiles').select('id, timezone, last_active_at, churn_nudged_at').in('id', studentIds),
    db.from('subjects').select('id, title, course_code').in('id', subjectIds),
  ])

  const studentMap = new Map((students ?? []).map((s) => [s.id, s]))
  const subjectMap = new Map((subjects ?? []).map((s) => [s.id, s]))

  let examPushes = 0
  let churnPushes = 0

  for (const ex of exams) {
    const st = studentMap.get(ex.student_id)
    const sub = subjectMap.get(ex.subject_id)
    if (!st || !sub) continue

    const clock = localClock(st.timezone, nowMs)
    if (isQuietHour(clock.hour)) continue

    const diffDays = daysBetween(clock.dateIso, ex.exam_date)
    const courseLabel = sub.course_code?.trim() || sub.title
    const kindEn = KIND_EN[ex.kind] ?? 'exam'
    const kindAr = KIND_AR[ex.kind] ?? 'اختبار'
    const deepLink = `/dashboard/book?subject=${encodeURIComponent(ex.subject_id)}`

    let col: 'reminded_7d_at' | 'reminded_3d_at' | 'reminded_1d_at' | null = null
    if (diffDays === 7 && !ex.reminded_7d_at) col = 'reminded_7d_at'
    else if (diffDays === 3 && !ex.reminded_3d_at) col = 'reminded_3d_at'
    else if (diffDays === 1 && !ex.reminded_1d_at) col = 'reminded_1d_at'

    if (col) {
      const { data: claimed } = await db
        .from('exams')
        .update({ [col]: new Date(nowMs).toISOString() })
        .eq('id', ex.id)
        .is(col, null)
        .select('id')

      if (claimed?.length) {
        const whenEn = diffDays === 1 ? 'tomorrow' : `in ${diffDays} days`
        const whenAr = diffDays === 1 ? 'بكرة' : `بعد ${diffDays} أيام`
        await pushUser(db, ex.student_id, {
          url: deepLink,
          en: {
            title: `📚 ${courseLabel} ${kindEn} ${whenEn}`,
            body: `Your ${courseLabel} ${kindEn} is ${whenEn}. Tap to book a 1-on-1 review session.`,
          },
          ar: {
            title: `📚 ${kindAr} ${courseLabel} ${whenAr}`,
            body: `موعد ${kindAr} مادة ${courseLabel} ${whenAr}. اضغط لحجز حصة مراجعة الآن.`,
          },
        })
        examPushes++
      }
    }

    // Phase 5: Churn-risk gentle push (inactive >= 14 days AND exam within 14 days, nudged at most once per 14 days)
    if (diffDays >= 1 && diffDays <= 14) {
      const lastActiveMs = st.last_active_at ? Date.parse(st.last_active_at) : 0
      const lastNudgedMs = st.churn_nudged_at ? Date.parse(st.churn_nudged_at) : 0
      const inactive14d = nowMs - lastActiveMs >= 14 * 86_400_000
      const notNudgedRecently = nowMs - lastNudgedMs >= 14 * 86_400_000
      if (inactive14d && notNudgedRecently) {
        const { data: claimed } = await db
          .from('profiles')
          .update({ churn_nudged_at: new Date(nowMs).toISOString() })
          .eq('id', st.id)
          .select('id')
        if (claimed?.length) {
          st.churn_nudged_at = new Date(nowMs).toISOString()
          await pushUser(db, st.id, {
            url: deepLink,
            en: {
              title: `Ready for your ${courseLabel} ${kindEn}?`,
              body: `Your ${kindEn} is coming up in ${diffDays} days. Book a review session whenever you're ready.`,
            },
            ar: {
              title: `مستعد لـ ${kindAr} ${courseLabel}؟`,
              body: `باقي ${diffDays} يوم على ${kindAr} ${courseLabel}. احجز حصة مراجعة في الوقت المناسب لك.`,
            },
          })
          churnPushes++
        }
      }
    }
  }

  return { examPushes, churnPushes }
}
