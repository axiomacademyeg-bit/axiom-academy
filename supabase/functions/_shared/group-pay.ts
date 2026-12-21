// Group sessions: pure helpers for what each friend pays. No I/O here, so they are easy to test.
export type PayState = 'none' | 'awaiting' | 'proof_submitted' | 'paid' | 'rejected' | 'waived'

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
    none: ['awaiting', 'waived'],
    awaiting: ['proof_submitted', 'paid', 'waived', 'awaiting'],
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
