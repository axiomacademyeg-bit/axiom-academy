import { overlaps, tutorState } from '../functions/_shared/tutor-view.ts'
import { asksForDashboard } from '../functions/_shared/tutor-access.ts'
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`) }
const now = Date.now(), soon = new Date(now + 86400000).toISOString(), ago = new Date(now - 86400000).toISOString()
const s = (x = {}) => ({ status: 'requested', starts_at: soon, duration: 60, schedule_state: 'negotiating', ...x })
const c = (x = {}) => ({ state: 'open', expected_party: 'tutor', ...x })

Deno.test('what the tutor is asked to do follows the negotiation', () => {
  eq(tutorState(s(), c(), 'offer', now), 'respond', 'new offer')
  eq(tutorState(s(), c(), 'reject', now), 'suggest', 'student turned the time down')
  eq(tutorState(s(), c({ student_consented: true }), 'propose', now), 'respond', 'student counter-offer')
  eq(tutorState(s(), c({ expected_party: 'student' }), 'propose', now), 'waiting_student', 'student turn')
  eq(tutorState(s(), c({ state: 'agreed' }), 'accept', now), 'waiting_admin', 'agreed still needs the admin')
  eq(tutorState(s(), c({ state: 'needs_admin' }), 'reject', now), 'with_admin', 'escalated')
  eq(tutorState(s({ status: 'scheduled', schedule_state: 'confirmed' }), null, null, now), 'confirmed', 'confirmed')
  eq(tutorState(s({ status: 'scheduled', schedule_state: 'confirmed', starts_at: ago }), null, null, now), 'past', 'finished')
  eq(tutorState(s({ lifecycle_state: 'TUTOR_OFFERED', offer_expires_at: ago }), c(), 'offer', now), 'expired', 'deadline passed')
  eq(tutorState(s({ status: 'cancelled' }), c(), 'offer', now), 'cancelled', 'cancelled')
})
Deno.test('back-to-back sessions do not clash, overlapping ones do', () => {
  eq(overlaps(0, 60, 3600000, 60), false, 'back to back')
  eq(overlaps(0, 60, 1800000, 60), true, 'overlap')
})
Deno.test('only a bare dashboard request sends a link', () => {
  for (const t of ['dashboard', 'Dashboard!', 'داشبورد', ' الداشبورد ']) eq(asksForDashboard(t), true, t)
  for (const t of ['the dashboard shows the wrong time', 'ok', '']) eq(asksForDashboard(t), false, t)
})
