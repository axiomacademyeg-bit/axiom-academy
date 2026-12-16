// Builds one assignment's conversation across both WhatsApp lines. Pure, so it can be tested without the CRM.
export type Lane = 'student' | 'admin' | 'tutor'
export type TreeItem = {
  key: string
  at: string
  lane: Lane
  kind: 'message' | 'step'
  incoming: boolean // written by that person, not by us
  author: string
  line: 'tutoring' | 'academy' | null
  type: string
  body: string
  crmOnly: boolean
}
export type TreeSource = {
  inbox: { id: string; from_number: string; kind: string | null; body: string | null; received_at: string; phone_number_id?: string | null }[]
  outbox: { id: string; to_number: string; author: string | null; kind: string | null; body: string | null; created_at: string }[]
  academy: { id: string; number: string; direction: string; author: string | null; kind: string | null; body: string | null; created_at: string }[]
  alerts: { id: string; body: string; created_at: string }[]
  steps: { id: string | number; event: string; created_at: string }[]
}
export type TreePeople = { code: string; ref: number; student: string | null; tutor: string | null; admins: string[] }

/** Assignment or session codes in a message, in one form: A13 and A-1013 both give ref 13. */
export function mentioned(text: string | null | undefined): { assignments: number[]; session: boolean } {
  const t = text ?? ''
  const assignments = [...t.matchAll(/(?:^|[^\p{L}\d])A[\s-]?(\d{1,6})(?![\d])/giu)].map((m) => {
    const n = Number(m[1])
    return n > 1000 ? n - 1000 : n
  })
  return { assignments, session: /(?:^|[^\p{L}\d])S-\d+/iu.test(t) }
}

const about = (text: string | null | undefined, ref: number) => mentioned(text).assignments.includes(ref)
/** Student and tutor messages count unless they clearly name other work. */
const otherWork = (text: string | null | undefined, ref: number) => {
  const m = mentioned(text)
  return m.session || (m.assignments.length > 0 && !m.assignments.includes(ref))
}

const ADJACENT_MS = 5 * 60000

export function buildTree(src: TreeSource, p: TreePeople, all = false): TreeItem[] {
  const items: TreeItem[] = []
  const add = (i: Omit<TreeItem, 'crmOnly' | 'kind'> & { crmOnly?: boolean; kind?: TreeItem['kind'] }) => items.push({ crmOnly: false, kind: 'message', ...i })
  const laneOf = (n: string): Lane | null => (n === p.student ? 'student' : n === p.tutor ? 'tutor' : p.admins.includes(n) ? 'admin' : null)

  // The owner's own short answers ("yes") belong here only when the bot's message next to them names this request.
  const adminOut = src.outbox.filter((o) => p.admins.includes(o.to_number) && about(o.body, p.ref))
  const nearAbout = (at: string) => adminOut.some((o) => Math.abs(Date.parse(o.created_at) - Date.parse(at)) <= ADJACENT_MS)
  const wanted = (lane: Lane, body: string | null, at: string) => all || (lane === 'admin' ? about(body, p.ref) || nearAbout(at) : !otherWork(body, p.ref))

  for (const m of src.inbox) {
    const lane = laneOf(m.from_number)
    if (lane && wanted(lane, m.body, m.received_at)) add({ key: `i${m.id}`, at: m.received_at, lane, incoming: true, author: lane, line: 'tutoring', type: m.kind ?? 'text', body: m.body ?? '' })
  }
  for (const m of src.outbox) {
    const lane = laneOf(m.to_number)
    if (lane && wanted(lane, m.body, m.created_at)) add({ key: `o${m.id}`, at: m.created_at, lane, incoming: false, author: m.author ?? 'system', line: 'tutoring', type: m.kind ?? 'text', body: m.body ?? '' })
  }
  for (const m of src.academy) {
    const lane = laneOf(m.number)
    const incoming = m.direction === 'in'
    if (lane && wanted(lane, m.body, m.created_at)) add({ key: `p${m.id}`, at: m.created_at, lane, incoming, author: incoming ? lane : m.author ?? 'ai', line: 'academy', type: m.kind ?? 'text', body: m.body ?? '' })
  }
  // Alerts that stayed out of WhatsApp are in the log only, so they show here too.
  const delivered = new Set(src.outbox.filter((o) => p.admins.includes(o.to_number)).map((o) => o.body))
  for (const l of src.alerts) {
    if (about(l.body, p.ref) && !delivered.has(l.body)) add({ key: `l${l.id}`, at: l.created_at, lane: 'admin', incoming: false, author: 'system', line: null, type: 'text', body: l.body, crmOnly: true })
  }
  for (const s of src.steps) add({ key: `s${s.id}`, at: s.created_at, lane: 'admin', kind: 'step', incoming: false, author: 'system', line: null, type: 'step', body: s.event })
  return items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
