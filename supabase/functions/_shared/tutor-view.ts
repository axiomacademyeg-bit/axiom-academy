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
