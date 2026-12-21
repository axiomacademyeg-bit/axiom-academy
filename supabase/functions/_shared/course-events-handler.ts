import { CORS, reply, uuid } from './course-api.ts'

export const PUBLIC_EVENTS = new Set(['course_view', 'preview_play'])

export type RecordEventOutcome = 'inserted' | 'deduped' | 'rate_limited' | 'not_found'

export interface CourseEventDeps {
  recordEvent: (args: {
    p_ip_hash: string
    p_course: string
    p_event: string
    p_user: string | null
    p_session_key: string | null
    p_meta: Record<string, unknown>
  }) => Promise<{ data: RecordEventOutcome | null; error: unknown }>
  getUserId?: (token: string) => Promise<string | null>
  logError?: (...args: unknown[]) => void
}

/** Hash client IP with SHA-256 (matching anonymous preview quota); raw IP is never stored. */
export async function hashEventIp(ip: string): Promise<string> {
  const clean = ip.trim() || 'unknown'
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`event:${clean}`))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Handles public funnel events (`course_view`, `preview_play`).
 * Rate-limit policy: fail open on RPC failure so analytics outages never block the page,
 * log the failure, and do NOT perform an unchecked fallback insert.
 */
export async function handleCourseEvent(req: Request, deps: CourseEventDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)

  const input = await req.json().catch(() => ({}))
  const eventName = String(input.event_name ?? '')
  if (!uuid(input.course_id) || !PUBLIC_EVENTS.has(eventName)) return reply({ error: 'invalid_input' }, 400)

  const rawIp = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown'
  const ipHash = await hashEventIp(rawIp)

  let userId: string | null = null
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (token && deps.getUserId) {
    userId = await deps.getUserId(token).catch(() => null)
  }

  const sessionKey = typeof input.session_key === 'string'
    ? input.session_key.replace(/[^\w-]/g, '').slice(0, 64)
    : null
  const meta: Record<string, unknown> = {}
  if (uuid(input.lecture_id)) meta.lecture_id = input.lecture_id
  if (typeof input.ref === 'string' && input.ref.trim()) meta.ref = input.ref.trim().slice(0, 32)

  try {
    const { data, error } = await deps.recordEvent({
      p_ip_hash: ipHash,
      p_course: input.course_id,
      p_event: eventName,
      p_user: userId,
      p_session_key: sessionKey || null,
      p_meta: meta,
    })
    if (error) {
      (deps.logError ?? console.error)('[course-events] rpc failed, failing open:', error)
      return reply({ ok: true, skipped: true })
    }
    if (data === 'not_found') return reply({ error: 'not_found' }, 404)
    if (data === 'rate_limited') return reply({ error: 'rate_limited' }, 429)
    if (data === 'deduped') return reply({ ok: true, deduped: true })
    return reply({ ok: true })
  } catch (err) {
    (deps.logError ?? console.error)('[course-events] rpc threw, failing open:', err)
    return reply({ ok: true, skipped: true })
  }
}
