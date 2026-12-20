import type { Session } from '../../lib/database.types'
import type { Agreement } from './data'

export type Stage = 'ready' | 'student' | 'tutor' | 'blocked' | 'expired' | 'applying'

/** Who agreed to the time on the table, and who has to act next. */
export function agreementOf(session: Session, c: Agreement, now: number): { stage: Stage; student: boolean; tutor: boolean; passed: boolean } {
  const both = Boolean(c.agreed_at) || ['agreed', 'applying', 'done'].includes(c.state)
  const student = both || c.student_consented
  const tutor = both || c.expected_party === 'student'
  const passed = new Date(c.proposed_at).getTime() <= now
  const same = c.tutor_id === session.tutor_id
  const stage: Stage = c.state === 'applying' ? 'applying'
    : session.lifecycle_state === 'OFFER_EXPIRED' ? 'expired'
    : both && same && !passed && c.review_reason !== 'clash' ? 'ready'
    : c.state === 'needs_admin' || both ? 'blocked'
    : c.expected_party === 'student' ? 'student' : 'tutor'
  return { stage, student, tutor, passed }
}

/** The negotiation that still decides this session's time, if there is one. */
export const liveThread = (session: Session, all: Agreement[]) =>
  ['requested', 'scheduled'].includes(session.status) && session.schedule_state !== 'confirmed' ? all.find((c) => c.session_id === session.id && c.state !== 'done') ?? null : null
