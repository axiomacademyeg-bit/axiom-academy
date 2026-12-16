import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export type SlaLabel = '15m' | '30m' | '2h'
export type LifecycleState =
  | 'NEW_BOOKING'
  | 'AWAITING_ADMIN_ASSIGNMENT'
  | 'TUTOR_OFFERED'
  | 'SLOT_NEGOTIATING'
  | 'PENDING_ADMIN_APPROVAL'
  | 'CONFIRMED'
  | 'LIVE_IN_PROGRESS'
  | 'COMPLETED'
  | 'OFFER_EXPIRED'
  | 'CANCELLED'
  | 'RESCHEDULED'
  | 'UNAPPROVED'

export type SlaResult = {
  label: SlaLabel
  ttlMin: number
  nudgeMin: number
  expiresAt: string
  nudgeAt: string
  pausedOvernight: boolean
}

const MIN = 60_000
const HOUR = 3_600_000

/** True when local clock in `timeZone` is within [23:00, 08:00). */
export function isQuietHours(ms: number, timeZone = 'Africa/Cairo'): boolean {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '12')
  return hour >= 23 || hour < 8
}

/** Advance a timer by `durationMs`, pausing the countdown between 23:00 and 08:00 local time when `pauseOvernight` is true. */
export function advanceWithQuietPause(startMs: number, durationMs: number, pauseOvernight: boolean, timeZone = 'Africa/Cairo') {
  if (!pauseOvernight) return { targetMs: startMs + durationMs, paused: false }
  const step = 30_000 // 30s resolution so 7.5m and 60m are exact
  let remaining = durationMs
  let cursor = startMs
  let paused = false
  let guard = 0
  while (remaining > 0 && guard < 4000) {
    guard++
    if (isQuietHours(cursor, timeZone)) {
      paused = true
      cursor += step
    } else {
      const slice = Math.min(step, remaining)
      remaining -= slice
      cursor += slice
    }
  }
  return { targetMs: cursor, paused }
}

/**
 * Dynamic SLA Timer (`offer_expires_at`):
 * - `< 6 hours`: `15 minutes` TTL (midpoint nudge at `7.5 minutes`)
 * - `6 to 24 hours`: `30 minutes` TTL (midpoint nudge at `15 minutes`)
 * - `> 24 hours`: `2 hours` TTL (midpoint nudge at `60 minutes`; pause expiry countdown between 23:00–08:00 local time unless session is <12h away)
 */
export function computeOfferSla(
  startsAtIso: string,
  nowMs = Date.now(),
  override?: SlaLabel | null,
  timeZone = 'Africa/Cairo',
): SlaResult {
  const startMs = Date.parse(startsAtIso)
  const timeUntilMs = Math.max(0, startMs - nowMs)
  const label: SlaLabel =
    override === '15m' || override === '30m' || override === '2h'
      ? override
      : timeUntilMs < 6 * HOUR
        ? '15m'
        : timeUntilMs <= 24 * HOUR
          ? '30m'
          : '2h'

  const ttlMin = label === '15m' ? 15 : label === '30m' ? 30 : 120
  const nudgeMin = label === '15m' ? 7.5 : label === '30m' ? 15 : 60
  const pauseOvernight = label === '2h' && timeUntilMs >= 12 * HOUR

  const nudge = advanceWithQuietPause(nowMs, nudgeMin * MIN, pauseOvernight, timeZone)
  const expiry = advanceWithQuietPause(nowMs, ttlMin * MIN, pauseOvernight, timeZone)

  return {
    label,
    ttlMin,
    nudgeMin,
    nudgeAt: new Date(nudge.targetMs).toISOString(),
    expiresAt: new Date(expiry.targetMs).toISOString(),
    pausedOvernight: expiry.paused,
  }
}

export async function logSessionAudit(
  db: SupabaseClient,
  entry: {
    session_id?: string
    sessionId?: string
    event?: string
    eventType?: string
    from_state?: string | null
    fromState?: string | null
    to_state?: string | null
    toState?: string | null
    actor_id?: string | null
    actorId?: string | null
    actorRole?: string | null
    revision?: number | null
    zoom_meeting_id?: string | null
    zoom_status?: string | null
    detail?: Record<string, unknown>
    metadata?: Record<string, unknown>
  },
) {
  try {
    const sid = entry.session_id ?? entry.sessionId ?? ''
    const ev = entry.event ?? entry.eventType ?? 'audit'
    const det = { ...(entry.detail ?? {}), ...(entry.metadata ?? {}), ...(entry.actorRole ? { actor_role: entry.actorRole } : {}) }
    await db.from('session_audit_logs').insert({
      session_id: sid,
      event: ev,
      from_state: entry.from_state ?? entry.fromState ?? null,
      to_state: entry.to_state ?? entry.toState ?? null,
      actor_id: entry.actor_id ?? entry.actorId ?? null,
      revision: entry.revision ?? null,
      zoom_meeting_id: entry.zoom_meeting_id ?? null,
      zoom_status: entry.zoom_status ?? null,
      detail: det,
    })
  } catch {
    // Non-fatal in lightweight unit test mocks that only stub `sessions`.
  }
}
