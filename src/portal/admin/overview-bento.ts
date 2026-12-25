import type { BentoSeriesPoint } from '../../components/ui/axiom-bento.types.ts'
import type { Lead, Payment, Profile, Session } from '../../lib/database.types.ts'

export const CAIRO = 'Africa/Cairo'
export const DAY_MS = 86_400_000
export const MASKED_MONEY = '••••••'
export const moneyDisplay = (value: string, visible: boolean): string => visible ? value : MASKED_MONEY

type Parts = { year: number; month: number; day: number; hour: number; minute: number }
type DateLike = string | number | Date
/** The parts of the CRM data these figures read (kept local so the tests need no React import). */
type Data = { leads: Lead[]; profiles: Profile[]; sessions: Session[]; payments: Payment[] }

export type PaidItem = { id: string; studentId: string; amount: number; currency: string; at: string; sessionId: string | null }
export type OverviewStats = {
  contacts: Lead[]
  signups: Profile[]
  requests: Session[]
  held: Session[]
  paid: PaidItem[]
  revenue: Record<string, number>
  sources: [string, number][]
}
export type OverviewRange = '1W' | '1M' | '1Y'

const parts = (date: DateLike): Parts => {
  const values = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAIRO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(date))
  const get = (type: string) => Number(values.find((x) => x.type === type)?.value ?? 0)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') }
}

export const cairoDateKey = (date: DateLike): string => {
  const p = parts(date)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

export const cairoMonthKey = (date: DateLike): string => cairoDateKey(date).slice(0, 7)

export const cairoMinutes = (date: DateLike): number => {
  const p = parts(date)
  return p.hour * 60 + p.minute
}

const offsetMinutes = (date: Date): number => {
  const value = new Intl.DateTimeFormat('en', { timeZone: CAIRO, timeZoneName: 'shortOffset' }).formatToParts(date).find((x) => x.type === 'timeZoneName')?.value ?? 'GMT+2'
  const match = value.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/) 
  if (!match) return 120
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0))
}

/** UTC instant for Cairo local midnight, including the April/October offset change. */
export const cairoMidnight = (year: number, month: number, day: number): number => {
  let value = Date.UTC(year, month - 1, day)
  for (let i = 0; i < 3; i++) value = Date.UTC(year, month - 1, day) - offsetMinutes(new Date(value)) * 60_000
  return value
}

export const monthBounds = (key: string): readonly [number, number] => {
  const [year, month] = key.split('-').map(Number)
  return [cairoMidnight(year, month, 1), cairoMidnight(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1)]
}

export const dayBounds = (key: string): readonly [number, number] => {
  const [year, month, day] = key.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + 1))
  return [cairoMidnight(year, month, day), cairoMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate())]
}

export const dateKeys = (from: DateLike, count: number): string[] => {
  const p = parts(from)
  const start = new Date(Date.UTC(p.year, p.month - 1, p.day))
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(start)
    d.setUTCDate(d.getUTCDate() + i)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  })
}

export const dateKeysEndingAt = (date: DateLike, count: number): string[] => {
  const p = parts(date)
  const start = new Date(Date.UTC(p.year, p.month - 1, p.day - count + 1))
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(start)
    d.setUTCDate(d.getUTCDate() + i)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  })
}

export const isInBounds = (value: string | null | undefined, bounds: readonly [number, number]): boolean => {
  if (!value) return false
  const time = Date.parse(value)
  return time >= bounds[0] && time < bounds[1]
}

const realSessions = (sessions: Session[]) => sessions.filter((session) => !session.is_test)

export function statsForMonth(data: Pick<Data, 'leads' | 'profiles' | 'sessions' | 'payments'>, key: string, now: DateLike): OverviewStats {
  const bounds = monthBounds(key)
  const contacts = data.leads.filter((lead) => isInBounds(lead.created_at, bounds))
  const signups = data.profiles.filter((profile) => profile.role === 'student' && isInBounds(profile.created_at, bounds))
  const requests = realSessions(data.sessions).filter((session) => isInBounds(session.created_at, bounds))
  const held = realSessions(data.sessions).filter((session) => session.status !== 'cancelled' && isInBounds(session.starts_at, bounds) && Date.parse(session.starts_at) < new Date(now).getTime())
  const paid: PaidItem[] = []
  const revenue: Record<string, number> = {}
  for (const payment of data.payments) {
    if (payment.status !== 'paid' || !isInBounds(payment.paid_at, bounds)) continue
    addPaid(paid, revenue, payment)
  }
  for (const session of realSessions(data.sessions)) {
    if (session.payment_state !== 'paid' || !isInBounds(session.paid_at, bounds) || !session.payment_amount) continue
    const currency = session.payment_currency ?? 'EGP'
    paid.push({ id: session.id, studentId: session.student_id, amount: Number(session.payment_amount), currency, at: session.paid_at!, sessionId: session.id })
    revenue[currency] = (revenue[currency] ?? 0) + Number(session.payment_amount)
  }
  paid.sort((a, b) => b.at.localeCompare(a.at))
  const sourceMap = new Map<string, number>()
  for (const lead of contacts) {
    const source = lead.source || '—'
    sourceMap.set(source, (sourceMap.get(source) ?? 0) + 1)
  }
  return { contacts, signups, requests, held, paid, revenue, sources: [...sourceMap].sort((a, b) => b[1] - a[1]) }
}

function addPaid(out: PaidItem[], revenue: Record<string, number>, payment: Payment) {
  const amount = Number(payment.amount)
  out.push({ id: payment.id, studentId: payment.student_id, amount, currency: payment.currency, at: payment.paid_at!, sessionId: payment.session_id ?? null })
  revenue[payment.currency] = (revenue[payment.currency] ?? 0) + amount
}

export function dailyContacts(data: Pick<Data, 'leads'>, month: string, now: DateLike): { key: string; value: number }[] {
  const [from, to] = monthBounds(month)
  const end = Math.min(to, new Date(now).getTime() + 1)
  const days = dateKeys(cairoMidnight(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1), new Date(to).getUTCDate() + 31)
    .filter((key) => dayBounds(key)[0] < end && dayBounds(key)[1] > from)
  const counts = new Map(days.map((key) => [key, 0]))
  for (const lead of data.leads) {
    const time = Date.parse(lead.created_at)
    if (time >= from && time < end) {
      const key = cairoDateKey(time)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return days.map((key) => ({ key, value: counts.get(key) ?? 0 }))
}

export function chartSeries(data: Pick<Data, 'leads' | 'sessions' | 'payments'>, range: OverviewRange, now: DateLike): BentoSeriesPoint[] {
  const end = new Date(now).getTime()
  const buckets = range === '1W' ? 7 : range === '1M' ? 30 : 12
  const keys = range === '1Y' ? monthKeysEndingAt(now, 12) : dateKeysEndingAt(now, buckets)
  const counts = new Map(keys.map((key) => [key, { contacts: 0, paid: 0 }]))
  for (const lead of data.leads) {
    const key = range === '1Y' ? cairoMonthKey(lead.created_at) : cairoDateKey(lead.created_at)
    const bucket = counts.get(key)
    if (bucket && Date.parse(lead.created_at) <= end) bucket.contacts++
  }
  // The same two kinds of payment the monthly figure counts, so chart and figure agree.
  const paidAt = [
    ...data.payments.filter((payment: Payment) => payment.status === 'paid').map((payment: Payment) => payment.paid_at),
    ...realSessions(data.sessions).filter((session: Session) => session.payment_state === 'paid' && session.payment_amount).map((session: Session) => session.paid_at),
  ]
  for (const at of paidAt) {
    if (!at || Date.parse(at) > end) continue
    const bucket = counts.get(range === '1Y' ? cairoMonthKey(at) : cairoDateKey(at))
    if (bucket) bucket.paid++
  }
  return keys.map((key) => ({ label: key, ...counts.get(key)! }))
}

export const monthKeysEndingAt = (date: DateLike, count: number): string[] => {
  const p = parts(date)
  const start = new Date(Date.UTC(p.year, p.month - count, 1))
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(start)
    d.setUTCMonth(d.getUTCMonth() + i)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  })
}

export function peakOf(list: { s: number; e: number }[], bufMs: number): number {
  const events = list.flatMap((item) => [[item.s - bufMs / 2, 1], [item.e + bufMs / 2, -1]] as [number, number][]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let current = 0
  let peak = 0
  for (const [, delta] of events) { current += delta; peak = Math.max(peak, current) }
  return peak
}

export function zoomPeaks(busy: { s: string; e: string }[], bufferMin: number, now: DateLike): { id: string; peak: number; classes: number }[] {
  const days = dateKeys(now, 7)
  const byDay = new Map(days.map((key) => [key, [] as { s: number; e: number }[]]))
  for (const item of busy) {
    const window = { s: Date.parse(item.s), e: Date.parse(item.e) }
    byDay.get(cairoDateKey(window.s))?.push(window)
  }
  const week = [...byDay.values()].flat()
  return [
    { id: 'today', peak: peakOf(byDay.get(days[0]) ?? [], bufferMin * 60_000), classes: (byDay.get(days[0]) ?? []).length },
    { id: 'tomorrow', peak: peakOf(byDay.get(days[1]) ?? [], bufferMin * 60_000), classes: (byDay.get(days[1]) ?? []).length },
    { id: '7d', peak: peakOf(week, bufferMin * 60_000), classes: week.length },
  ]
}

export function todaySessions(sessions: Session[], now: DateLike): Session[] {
  const today = cairoDateKey(now)
  return realSessions(sessions).filter((session) => session.status !== 'cancelled' && cairoDateKey(session.starts_at) === today).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
}

export function heldBars(sessions: Session[], now: DateLike, count = 42): { label: string; value: number }[] {
  const days = dateKeysEndingAt(now, count)
  const map = new Map(days.map((key) => [key, 0]))
  for (const session of realSessions(sessions)) {
    if (session.status === 'cancelled' || Date.parse(session.starts_at) > new Date(now).getTime()) continue
    const key = cairoDateKey(session.starts_at)
    if (map.has(key)) map.set(key, (map.get(key) ?? 0) + 1)
  }
  return days.map((label) => ({ label, value: map.get(label) ?? 0 }))
}

export type OverviewEvent = { id: string; kind: 'contact' | 'signup' | 'request' | 'payment'; at: string; personId?: string; sessionId?: string | null; payment?: PaidItem }

export function latestEvents(data: Pick<Data, 'leads' | 'profiles' | 'sessions' | 'payments'>, now: DateLike, limit = 6): OverviewEvent[] {
  const events: OverviewEvent[] = []
  for (const lead of data.leads) events.push({ id: `contact:${lead.id}`, kind: 'contact', at: lead.created_at, personId: lead.id })
  for (const profile of data.profiles) if (profile.role === 'student') events.push({ id: `signup:${profile.id}`, kind: 'signup', at: profile.created_at, personId: profile.id })
  for (const session of realSessions(data.sessions)) if (session.created_at) events.push({ id: `request:${session.id}`, kind: 'request', at: session.created_at, sessionId: session.id, personId: session.student_id })
  const seen = new Set<string>()
  for (const payment of data.payments) if (payment.status === 'paid' && payment.paid_at) {
    const item = { id: `payment:${payment.id}`, studentId: payment.student_id, amount: Number(payment.amount), currency: payment.currency, at: payment.paid_at, sessionId: payment.session_id ?? null }
    events.push({ id: `payment:${payment.id}`, kind: 'payment', at: payment.paid_at, personId: payment.student_id, sessionId: item.sessionId, payment: item })
    seen.add(payment.session_id ?? '')
  }
  for (const session of realSessions(data.sessions)) if (session.payment_state === 'paid' && session.paid_at && !seen.has(session.id)) {
    const item = { id: session.id, studentId: session.student_id, amount: Number(session.payment_amount ?? 0), currency: session.payment_currency ?? 'EGP', at: session.paid_at, sessionId: session.id }
    events.push({ id: `payment:session:${session.id}`, kind: 'payment', at: session.paid_at, personId: session.student_id, sessionId: session.id, payment: item })
  }
  return events.filter((event) => Date.parse(event.at) <= new Date(now).getTime()).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit)
}

