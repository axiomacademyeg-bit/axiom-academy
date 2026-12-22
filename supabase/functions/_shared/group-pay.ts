// Group sessions: helpers for what each friend pays (pure, easy to test) plus one tiny lookup. Imports nothing from other _shared files, so any module can use it.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export type PayState = 'none' | 'awaiting' | 'proof_submitted' | 'paid' | 'rejected' | 'waived' | 'pay_later'

/** assistant_state rows `group_price_2` .. `group_price_5` (EGP per student) → {2: 150, ...}. Empty or invalid values are left out. */
export function parsePrices(rows: { key: string; value: unknown }[]): Record<number, number> {
  const out: Record<number, number> = {}
  for (const r of rows) {
    const m = /^group_price_([2-5])$/.exec(r.key)
    const n = Math.round(Number(String(r.value ?? '').trim()))
    if (m && Number.isFinite(n) && n > 0 && n <= 100000) out[Number(m[1])] = n
  }
  return out
}

/** The per-student price for a class of `size` seats, or null when the owner has not set it. */
export const priceFor = (prices: Record<number, number>, size: number | null | undefined) => (size && prices[size]) || null

/** Allowed payment moves. Anything else is refused, so a repeated tap or a stale screen cannot skip a step. */
export function canMove(from: PayState, to: PayState): boolean {
  const ok: Record<PayState, PayState[]> = {
    none: ['awaiting', 'waived', 'pay_later'],
    pay_later: ['awaiting', 'proof_submitted', 'paid', 'waived'],
    awaiting: ['proof_submitted', 'paid', 'waived', 'awaiting', 'pay_later'],
    proof_submitted: ['paid', 'rejected', 'proof_submitted'],
    rejected: ['proof_submitted', 'awaiting', 'waived', 'paid'],
    paid: [],
    waived: ['awaiting'],
  }
  return ok[from].includes(to)
}

/** Receipt paths must live in the friend's own folder for this session: `<student>/<session>/<file>`. */
export const receiptPathOk = (path: string, studentId: string, sessionId: string) =>
  path.startsWith(`${studentId}/${sessionId}/`) && !path.includes('..') && path.length < 300

export const FIRST_REMINDER_HOURS = 6
export const DEADLINE_HOURS = 12

/** What a friend who has not paid should be told right now. 'first': 6h after the price was sent. 'last': the class is under 12h away.
 *  Each is sent once (the caller stamps pay_reminder_at / pay_overdue_alerted_at). Nothing after the class starts. */
export function reminderDue(now: number, p: { priceAt: string | null; remindedAt: string | null; alertedAt: string | null }, startsAt: string): 'first' | 'last' | null {
  const start = Date.parse(startsAt)
  if (!(now < start) || !p.priceAt) return null
  if (start - now <= DEADLINE_HOURS * 3600e3) return p.alertedAt ? null : 'last'
  return !p.remindedAt && now - Date.parse(p.priceAt) >= FIRST_REMINDER_HOURS * 3600e3 ? 'first' : null
}

/** Scenario 19: an unpaid seat is released this long before the class, once the last reminder went out. The others' price stays the same. */
export const RELEASE_HOURS = 2
export function releaseDue(now: number, alertedAt: string | null, startsAt: string): boolean {
  const start = Date.parse(startsAt)
  // The last reminder warns about the release; give the friend at least 30 min after it.
  return Boolean(alertedAt) && now - Date.parse(alertedAt!) >= 30 * 60e3 && now < start && start - now <= RELEASE_HOURS * 3600e3
}

/** PostgREST `or` filter for "sessions this student owns or joined as a friend" (so chat, notes and support see group classes too). */
export async function mySessionsOr(db: SupabaseClient, studentId: string) {
  const { data } = await db.from('session_participants').select('session_id').eq('student_id', studentId)
  const ids = (data ?? []).map((x) => x.session_id as string).filter((x) => /^[0-9a-f-]{36}$/.test(x))
  return ids.length ? `student_id.eq.${studentId},id.in.(${ids.join(',')})` : `student_id.eq.${studentId}`
}
