// What a tutor may see of a session, and what is expected of them now. Pure: no price, no payment, no contact details.
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export type TutorState = 'respond' | 'suggest' | 'waiting_student' | 'waiting_admin' | 'with_admin' | 'confirmed' | 'expired' | 'past' | 'cancelled'

/** lastKind: the newest negotiation event, to tell "new offer" from "the student turned that time down". */
export function tutorState(s: Row, c: Row | null, lastKind: string | null, now = Date.now()): TutorState {
  if (s.status === 'cancelled') return 'cancelled'
  if (['completed', 'no_show', 'needs_review'].includes(s.status) || s.finished_at) return 'past'
  if (s.status === 'scheduled' && s.schedule_state === 'confirmed') return Date.parse(s.starts_at) + (s.duration ?? 60) * 60000 < now ? 'past' : 'confirmed'
  if (s.lifecycle_state === 'OFFER_EXPIRED' || (s.lifecycle_state === 'TUTOR_OFFERED' && s.offer_expires_at && Date.parse(s.offer_expires_at) < now)) return 'expired'
  if (c?.state === 'open') {
    if (c.expected_party === 'student') return 'waiting_student'
    return lastKind === 'reject' && !c.student_consented ? 'suggest' : 'respond'
  }
  if (c && ['agreed', 'applying'].includes(c.state)) return 'waiting_admin'
  if (Date.parse(s.starts_at) + (s.duration ?? 60) * 60000 < now) return 'past'
  return 'with_admin'
}

export const overlaps = (aStart: number, aMin: number, bStart: number, bMin: number) => aStart < bStart + bMin * 60000 && bStart < aStart + aMin * 60000

export type AvailabilitySlot = { day: number; start: string; end: string }
export type TutorAvailability = { timezone: string; weekly: AvailabilitySlot[]; days_off: string[] }
export type AvailabilityHint = 'free' | 'busy' | 'not_set'

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const YMD = /^\d{4}-\d{2}-\d{2}$/
const toMin = (t: string) => { const m = t.match(HHMM); return m ? Number(m[1]) * 60 + Number(m[2]) : -1 }

export function sanitizeAvailability(raw: Row): TutorAvailability | null {
  const timezone = typeof raw.timezone === 'string' && raw.timezone.trim() ? raw.timezone.trim().slice(0, 64) : 'Africa/Cairo'
  const weeklyIn = Array.isArray(raw.weekly) ? raw.weekly : []
  const weekly: AvailabilitySlot[] = []
  for (const w of weeklyIn.slice(0, 42)) {
    const day = Number(w?.day)
    const start = String(w?.start ?? '')
    const end = String(w?.end ?? '')
    if (!Number.isInteger(day) || day < 0 || day > 6) return null
    const sm = toMin(start), em = toMin(end)
    if (sm < 0 || em < 0 || sm === em) return null // end <= start means the slot runs past midnight
    weekly.push({ day, start, end })
  }
  const offIn = Array.isArray(raw.days_off) ? raw.days_off : []
  const days_off = [...new Set(offIn.map((d) => String(d ?? '').trim()).filter((d) => YMD.test(d)))].sort().slice(0, 120)
  return { timezone, weekly, days_off }
}

const WEEKDAY_MAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

function localParts(ms: number, tz: string): { date: string; day: number; minutes: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    day: WEEKDAY_MAP[p.weekday] ?? 0,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  }
}

/** Hint only (never a block): checks weekly hours and days off in the tutor's timezone. */
export function availabilityStatus(avail: TutorAvailability | null | undefined, atIso: string, durationMin = 60): AvailabilityHint {
  if (!avail || (!avail.weekly?.length && !avail.days_off?.length)) return 'not_set'
  const startMs = Date.parse(atIso)
  if (!Number.isFinite(startMs)) return 'not_set'
  let tz = avail.timezone || 'Africa/Cairo'
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }) } catch { tz = 'Africa/Cairo' }
  const start = localParts(startMs, tz)
  if (avail.days_off?.includes(start.date)) return 'busy'
  if (!avail.weekly?.length) return 'not_set'
  const endMin = start.minutes + Math.max(1, durationMin)
  const span = (w: AvailabilitySlot) => { const a = toMin(w.start); let b = toMin(w.end); if (b <= a) b += 1440; return [a, b] as const }
  const covers = avail.weekly.some((w) => {
    const [a, b] = span(w)
    if (w.day === start.day && a <= start.minutes && b >= endMin) return true
    // the part after midnight of the previous day's overnight slot
    return (w.day + 1) % 7 === start.day && b > 1440 && start.minutes + 1440 >= a && endMin + 1440 <= b
  })
  return covers ? 'free' : 'busy'
}

export const PROBLEM_KINDS = ['student_absent', 'connection', 'other'] as const
export type ProblemKind = typeof PROBLEM_KINDS[number]
export const isProblemKind = (v: unknown): v is ProblemKind => typeof v === 'string' && (PROBLEM_KINDS as readonly string[]).includes(v)

/** Pure check: a session counts as "taught" only when this tutor was assigned and it ended/completed. */
export function hasTaught(s: Row, me: string, now = Date.now()): boolean {
  if (s.tutor_id !== me || s.status === 'cancelled') return false
  if (['completed', 'no_show', 'needs_review'].includes(s.status) || s.finished_at) return true
  return s.status === 'scheduled' && s.schedule_state === 'confirmed' && Date.parse(s.starts_at) + (s.duration ?? 60) * 60000 < now
}

/** First name only, stripped of contact details. Never returns a surname. */
export const firstNameOnly = (fullName: string | null | undefined, cleanFn: (t: string) => string) =>
  cleanFn(String(fullName ?? '').trim().split(/\s+/)[0] ?? '') || 'Student'
