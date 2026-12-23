// Capstone Lab texts (pure, tested in supabase/tests/capstone_notify_test.ts). We build the student's design and guide
// them; wording never says we do the project for them.
import { adminCard } from '../_shared/admin-card.ts'

export const TRACKS = ['pcb', 'mechanical', 'software', 'review'] as const
export type Track = typeof TRACKS[number]
export const TRACK_AR: Record<Track, string> = { pcb: 'تصنيع PCB', mechanical: 'ميكانيكال وCNC', software: 'سوفت وير وEmbedded', review: 'مراجعة مع خبير' }
export const PORTAL_URL = 'https://axiomacademyeg.com/dashboard/capstone'
export const adminUrl = (id: string) => `https://axiomacademyeg.com/admin/capstone?open=${id}`

export type Project = {
  id: string; ref: string; title: string; name?: string | null; phone?: string | null; university?: string | null; faculty?: string | null
  idea?: string | null; tracks?: string[] | null; deadline?: string | null; quote_egp?: number | null; deposit_egp?: number | null; status?: string
}

export const cleanTracks = (v: unknown): Track[] => Array.isArray(v) ? [...new Set(v.filter((t): t is Track => (TRACKS as readonly string[]).includes(String(t))))] : []
const trackLine = (t?: string[] | null) => cleanTracks(t ?? []).map((x) => TRACK_AR[x]).join('، ') || null
const short = (s: string | null | undefined, n = 280) => { const v = String(s ?? '').trim(); return v.length > n ? `${v.slice(0, n - 1)}…` : v || null }
const egp = (n?: number | null) => (n == null ? null : `${n.toLocaleString('en-US')} ج.م`)

/** Staff-side WhatsApp cards (admins). */
export type AdminEvent = 'new_site' | 'new_portal' | 'student_message' | 'accepted'
export function adminText(e: AdminEvent, p: Project, extra?: string | null): string {
  const base = { code: p.ref, link: adminUrl(p.id) }
  if (e === 'student_message') return adminCard({ ...base, icon: '💬', title: 'Capstone Lab: رسالة من الطالب', rows: [['المشروع', p.title], ['الرسالة', short(extra)]], ask: 'رد عليه من لوحة Capstone Lab' })
  if (e === 'accepted') return adminCard({ ...base, icon: '✅', title: 'Capstone Lab: الطالب وافق على عرض السعر', rows: [['المشروع', p.title], ['السعر', egp(p.quote_egp)], ['المقدم', egp(p.deposit_egp)]], ask: 'حط مراحل التنفيذ وابدأ الشغل بعد استلام المقدم' })
  return adminCard({
    ...base, icon: '🛠️', title: e === 'new_site' ? 'Capstone Lab: طلب جديد من الموقع' : 'Capstone Lab: طلب جديد من البورتال',
    rows: [['الطالب', p.name], ['الرقم', p.phone], ['الجامعة', [p.university, p.faculty].filter(Boolean).join(' · ')], ['المشروع', p.title], ['المطلوب', trackLine(p.tracks)], ['التسليم', p.deadline], ['الفكرة', short(p.idea)]],
    ask: 'راجع الملفات وابعت عرض سعر',
  })
}

/** Student-side WhatsApp texts. */
export type StudentEvent = 'received' | 'quoted' | 'step' | 'ready' | 'delivered' | 'staff_message' | 'declined'
export function studentText(e: StudentEvent, p: Project, extra?: string | null): string {
  const head = `🛠️ *Capstone Lab* · ${p.ref}\n«${p.title}»`
  const tail = `\n\nتابع مشروعك من هنا: ${PORTAL_URL}`
  switch (e) {
    case 'received': return `${head}\n\nوصلنا طلبك. المهندس هيراجع التصميم والملفات ويبعتلك عرض سعر قريب.${tail}`
    case 'quoted': return `${head}\n\nعرض السعر جاهز: ${egp(p.quote_egp)}${p.deposit_egp ? `، والمقدم ${egp(p.deposit_egp)}` : ''}.\nراجعه ووافق عليه من البورتال.${tail}`
    case 'step': return `${head}\n\n✅ خلصنا مرحلة: ${short(extra, 120)}${tail}`
    case 'ready': return `${head}\n\nمشروعك جاهز للاستلام 🎉 هنتواصل معاك نتفق على ميعاد الاستلام.${tail}`
    case 'delivered': return `${head}\n\nتم التسليم. بالتوفيق في المناقشة! لو احتجت مراجعة قبلها احجز جلسة مع الخبير من البورتال.${tail}`
    case 'declined': return `${head}\n\nللأسف مش هنقدر ننفذ الطلب ده بالشكل الحالي.${extra ? `\n${short(extra)}` : ''}${tail}`
    case 'staff_message': return `${head}\n\n💬 رسالة من فريق الورشة:\n${short(extra, 600)}${tail}`
  }
}
