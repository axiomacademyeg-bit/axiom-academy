import { fmtIn, zoneCity } from './time'
import { isNative, openExternal } from './native'

const SITE = 'https://axiomacademyeg.com'
const ACADEMY_TZ = 'Africa/Cairo'

/** wa.me link with a prefilled message. Phone may contain +, spaces or dashes. */
export function waLink(phone: string, text: string) {
  return `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`
}

/**
 * Open WhatsApp after async work without the browser's popup blocker:
 * the tab is opened synchronously inside the click, then pointed at the link once it's ready.
 */
export function openLater() {
  if (isNative) return { go: (url: string) => { void openExternal(url) }, close: () => {} }
  const w = window.open('about:blank', '_blank')
  return {
    go: (url: string) => { if (w) w.location.href = url; else window.location.href = url },
    close: () => w?.close(),
  }
}

const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || ''
const when = (iso: string, tz: string, locale: string) => `${fmtIn(iso, tz, locale)} (${zoneCity(tz)})`

type Lang = 'en' | 'ar'

export function tutorMessage(o: {
  lang: Lang; tutorName: string | null; tutorTz: string | null; subject: string; courseCode: string | null
  student: string; startsAt: string; duration: number; note: string | null; fileCount: number; link: string
}) {
  const tz = o.tutorTz || ACADEMY_TZ
  const locale = o.lang === 'ar' ? 'ar' : 'en-GB'
  const link = o.link
  if (o.lang === 'ar') {
    return [
      `أهلاً ${first(o.tutorName)} 👋 عندنا جلسة جديدة لك`,
      `📘 المادة: ${o.subject}${o.courseCode ? ` (${o.courseCode})` : ''}`,
      `👤 الطالب: ${first(o.student)}`,
      `🗓 الموعد: ${when(o.startsAt, tz, locale)} · ${o.duration} دقيقة`,
      o.note ? `📝 ملاحظة الطالب: ${o.note}` : '',
      `📎 الملفات والتفاصيل (${o.fileCount}): ${link}`,
      '',
      'هل يناسبك؟',
    ].filter(Boolean).join('\n')
  }
  return [
    `Hi ${first(o.tutorName)} 👋 new session for you`,
    `📘 Subject: ${o.subject}${o.courseCode ? ` (${o.courseCode})` : ''}`,
    `👤 Student: ${first(o.student)}`,
    `🗓 When: ${when(o.startsAt, tz, locale)} · ${o.duration} min`,
    o.note ? `📝 Student's note: ${o.note}` : '',
    `📎 Materials & details (${o.fileCount} files): ${link}`,
    '',
    'Can you take it?',
  ].filter(Boolean).join('\n')
}

export function studentMessage(o: {
  lang: Lang; studentName: string | null; studentTz: string | null; subject: string
  startsAt: string; duration: number; zoom: string | null; pending?: boolean
}) {
  const tz = o.studentTz || ACADEMY_TZ
  const locale = o.lang === 'ar' ? 'ar' : 'en-GB'
  if (o.lang === 'ar') {
    return [
      o.pending ? `أهلاً ${first(o.studentName)}، وصل حجزك وبنراجع الموعد مع المدرّس. هنبلغك أول ما يتأكد.` : `أهلاً ${first(o.studentName)} 👋 تم تأكيد جلستك مع أكسيوم أكاديمي ✅`,
      `📘 ${o.subject}`,
      `🗓 ${when(o.startsAt, tz, locale)} · ${o.duration} دقيقة`,
      !o.pending ? '🎥 رابط الدخول على Zoom سيصلك قبل بداية الجلسة بـ 5 دقائق.' : '',
      `كل التفاصيل: ${SITE}/dashboard/sessions`,
    ].filter(Boolean).join('\n')
  }
  return [
    o.pending ? `Hi ${first(o.studentName)}, we are checking your requested time with the tutor and will let you know once it is agreed.` : `Hi ${first(o.studentName)} 👋 your Axiom Academy session is confirmed ✅`,
    `📘 ${o.subject}`,
    `🗓 ${when(o.startsAt, tz, locale)} · ${o.duration} min`,
    !o.pending ? '🎥 Your clickable Zoom link will be delivered 5 minutes before start time.' : '',
    `All details: ${SITE}/dashboard/sessions`,
  ].filter(Boolean).join('\n')
}
