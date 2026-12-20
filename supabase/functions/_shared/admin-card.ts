// One layout for every session alert the owner gets on WhatsApp: a title line, then short bullets, then what is needed, then the link.
// Arabic labels, so a glance finds the student, the code, the subject and the time without reading a paragraph.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const ADMIN_SESSIONS_URL = 'https://axiomacademyeg.com/admin/sessions'
export const adminLink = (sessionId: string) => `${ADMIN_SESSIONS_URL}?open=${sessionId}`

export const cairoTime = (iso?: string | null) => iso
  ? new Date(iso).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true })
  : null

export type CardRow = [label: string, value: string | number | null | undefined]
export type Card = { icon: string; title: string; code?: string | null; rows?: CardRow[]; ask?: string | null; link?: string | null }

/** "🚨 *عنوان* · S-1234" + "• الطالب: …" lines + "👉 المطلوب" + link. Empty rows are dropped. */
export function adminCard(c: Card): string {
  const head = `${c.icon} *${c.title}*${c.code ? ` · ${c.code}` : ''}`
  const rows = (c.rows ?? []).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '').map(([k, v]) => `• ${k}: ${v}`)
  return [head, ...rows, ...(c.ask ? ['', `👉 ${c.ask}`] : []), ...(c.link ? ['', c.link] : [])].join('\n')
}

export type SessionFacts = { code: string; student: string | null; tutor: string | null; subject: string | null; when: string | null; duration: number | null; link: string }

/** The few facts every session alert shows. Never throws: an alert with fewer bullets beats no alert. */
export async function sessionFacts(db: SupabaseClient, sessionId: string): Promise<SessionFacts> {
  const base: SessionFacts = { code: `S-${sessionId.slice(0, 6)}`, student: null, tutor: null, subject: null, when: null, duration: null, link: adminLink(sessionId) }
  try {
    const { data: s } = await db.from('sessions').select('ref, student_id, tutor_id, subject_id, starts_at, duration').eq('id', sessionId).maybeSingle()
    if (!s) return base
    const ids = [s.student_id, s.tutor_id].filter(Boolean)
    const [{ data: people }, { data: subject }] = await Promise.all([
      ids.length ? db.from('profiles').select('id, full_name').in('id', ids) : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const name = (id: string | null) => (people ?? []).find((p) => p.id === id)?.full_name ?? null
    return { ...base, code: s.ref ? `S-${s.ref}` : base.code, student: name(s.student_id), tutor: name(s.tutor_id), subject: subject?.title ?? null, when: cairoTime(s.starts_at), duration: s.duration ?? null }
  } catch { return base }
}

/** The standard bullets for a session, then any extra ones. */
export const factRows = (f: SessionFacts, extra: CardRow[] = []): CardRow[] => [
  ['الطالب', f.student], ['المادة', f.subject], ['الميعاد', f.when ? `${f.when} (القاهرة)` : null], ['المدة', f.duration ? `${f.duration} دقيقة` : null], ['المدرّس', f.tutor], ...extra,
]

/** Build a finished session alert in one call. */
export async function sessionCard(db: SupabaseClient, sessionId: string, o: { icon: string; title: string; extra?: CardRow[]; ask?: string | null }) {
  const f = await sessionFacts(db, sessionId)
  return adminCard({ icon: o.icon, title: o.title, code: f.code, rows: factRows(f, o.extra), ask: o.ask, link: f.link })
}
