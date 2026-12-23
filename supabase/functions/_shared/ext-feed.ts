/* eslint-disable @typescript-eslint/no-explicit-any -- signed JSON payloads from the external feed */
// External requests feed client & HMAC helpers.
// Confidentiality: never writes to any Axiom table, never calls opsError or notifyAdmin,
// and logs at most one neutral warning on failure.

export type ExtBusyRange = { start: string; end: string }
export type ExtBusyMap = Record<string, ExtBusyRange[]>
export type FetchLike = typeof fetch

const WINDOW_SEC = 300
const DEFAULT_TIMEOUT_MS = 6000
const BUSY_TIMEOUT_MS = 2000

const env = (k: string) => Deno.env.get(k) ?? ''
const enc = new TextEncoder()

export const normPhone = (p: string | null | undefined) => String(p ?? '').replace(/\D/g, '')

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)))
}

export async function extSign(secret: string, rawBody: string, nowSec = Math.floor(Date.now() / 1000)): Promise<{ ts: string; sig: string }> {
  const ts = String(Math.trunc(nowSec))
  const sig = await hmacHex(secret, `${ts}.${rawBody}`)
  return { ts, sig }
}

export async function extVerify(
  secret: string,
  rawBody: string,
  tsHeader: string | null,
  sigHeader: string | null,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret || !tsHeader || !sigHeader) return false
  if (!/^\d+$/.test(tsHeader) || !/^[0-9a-f]{64}$/.test(sigHeader)) return false
  const ts = Number(tsHeader)
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > WINDOW_SEC) return false
  const expected = await hmacHex(secret, `${tsHeader}.${rawBody}`)
  return timingSafeEqual(expected, sigHeader)
}

function extConfig(): { url: string; secret: string } | null {
  const url = env('EXT_FEED_URL').trim()
  const secret = env('EXT_FEED_SECRET').trim()
  return url && secret ? { url, secret } : null
}

async function postSigned(
  action: string,
  body: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn: FetchLike = fetch,
): Promise<Response | null> {
  const cfg = extConfig()
  if (!cfg) return null
  const rawBody = JSON.stringify({ action, ...body })
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const { ts, sig } = await extSign(cfg.secret, rawBody)
    const res = await fetchFn(cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ext-ts': ts, 'x-ext-sig': sig },
      body: rawBody,
      signal: ac.signal,
    })
    if (!res.ok) {
      console.warn('[tutor] ext unavailable')
      return null
    }
    return res
  } catch {
    console.warn('[tutor] ext unavailable')
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function extCall<T = Record<string, unknown>>(
  action: string,
  body: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn: FetchLike = fetch,
): Promise<T | null> {
  const res = await postSigned(action, body, timeoutMs, fetchFn)
  if (!res) return null
  try {
    return (await res.json()) as T
  } catch {
    console.warn('[tutor] ext unavailable')
    return null
  }
}

export async function extFetchRaw(
  action: string,
  body: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchFn: FetchLike = fetch,
): Promise<Response | null> {
  const res = await postSigned(action, body, timeoutMs, fetchFn)
  if (!res || !res.body) return null
  return res
}

export async function extBusy(
  phones: (string | null | undefined)[],
  from: string,
  to: string,
  fetchFn: FetchLike = fetch,
): Promise<ExtBusyMap> {
  const list = [...new Set(phones.map(normPhone).filter(Boolean))]
  if (!list.length) return {}
  const data = await extCall<{ busy?: ExtBusyMap }>('busy', { phones: list, from, to }, BUSY_TIMEOUT_MS, fetchFn)
  const raw = data?.busy
  if (!raw || typeof raw !== 'object') return {}
  const out: ExtBusyMap = {}
  for (const [k, v] of Object.entries(raw)) {
    const p = normPhone(k)
    if (p && Array.isArray(v)) out[p] = v
  }
  return out
}

export function hasExtOverlap(
  busyMap: ExtBusyMap,
  phone: string | null | undefined,
  startMs: number,
  durationMin: number,
): boolean {
  const ranges = busyMap[normPhone(phone)]
  if (!ranges?.length || !Number.isFinite(startMs)) return false
  const endMs = startMs + Math.max(1, durationMin) * 60000
  return ranges.some((r) => {
    const rs = Date.parse(r.start)
    const re = Date.parse(r.end)
    return Number.isFinite(rs) && Number.isFinite(re) && rs < endMs && re > startMs
  })
}

export const EXT_PROXY_ACTIONS = new Set([
  'ext_list',
  'ext_respond',
  'ext_notes',
  'ext_problem',
  'ext_change',
  'ext_file',
  'ext_upload_start',
  'ext_upload_finish',
])

// deno-lint-ignore no-explicit-any
type DbLike = { from: (table: string) => any }
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>

export async function handleExtBusy(db: DbLike, body: Row): Promise<{ busy: ExtBusyMap }> {
  const phones = [...new Set((Array.isArray(body.phones) ? body.phones : []).map((p: unknown) => normPhone(String(p ?? ''))).filter(Boolean))]
  const fromMs = Date.parse(String(body.from ?? ''))
  const toMs = Date.parse(String(body.to ?? ''))
  if (!phones.length || !Number.isFinite(fromMs) || !Number.isFinite(toMs)) return { busy: {} }

  const phoneSet = new Set(phones)
  const { data: tutors } = await db.from('profiles').select('id, phone').eq('role', 'tutor').not('phone', 'is', null)
  const phoneByTutor = new Map<string, string>()
  for (const t of (tutors ?? []) as Row[]) {
    const p = normPhone(t.phone)
    if (p && phoneSet.has(p)) phoneByTutor.set(t.id, p)
  }
  const tutorIds = [...phoneByTutor.keys()]
  if (!tutorIds.length) return { busy: {} }

  const { data: sessions } = await db
    .from('sessions')
    .select('tutor_id, starts_at, duration')
    .in('tutor_id', tutorIds)
    .neq('status', 'cancelled')
    .eq('is_test', false)
    .lt('starts_at', new Date(toMs).toISOString())
    .gte('starts_at', new Date(fromMs - 24 * 3600e3).toISOString())

  const busy: ExtBusyMap = {}
  for (const s of (sessions ?? []) as Row[]) {
    const sStart = Date.parse(String(s.starts_at ?? ''))
    const sEnd = sStart + (Number(s.duration) || 60) * 60000
    if (!Number.isFinite(sStart) || sStart >= toMs || sEnd <= fromMs) continue
    const p = phoneByTutor.get(s.tutor_id)
    if (!p) continue
    ;(busy[p] ??= []).push({ start: new Date(sStart).toISOString(), end: new Date(sEnd).toISOString() })
  }
  return { busy }
}

export async function handleExtSignin(
  db: DbLike,
  body: Row,
  makeLink: (db: DbLike, tutorId: string) => Promise<string>,
): Promise<{ url: string | null }> {
  const phone = normPhone(String(body.phone ?? ''))
  if (!phone) return { url: null }
  const { data: tutors } = await db.from('profiles').select('id, phone').eq('role', 'tutor').not('phone', 'is', null)
  const match = ((tutors ?? []) as Row[]).find((t) => normPhone(t.phone) === phone)
  if (!match) return { url: null }
  return { url: await makeLink(db, match.id) }
}

export async function handleExtProxy(
  action: string,
  me: { role?: string | null; phone?: string | null } | null,
  body: Row,
  corsHeaders: Record<string, string>,
  fetchFn: FetchLike = fetch,
  origin: string | null = null,
): Promise<Response> {
  const json = (payload: unknown) =>
    new Response(JSON.stringify(payload), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  const empty = () => (action === 'ext_list' ? json({ items: [] }) : json({ ok: false, error: 'unavailable' }))

  if (me?.role !== 'tutor') return empty()
  const phone = normPhone(me.phone)
  const key = typeof body.key === 'string' ? body.key.trim() : ''
  if (!phone || !key) return empty()

  const extId = String(body.session_id ?? body.id ?? '').replace(/^x:/, '')
  if (action === 'ext_list') {
    const res = await extCall<{ items?: unknown[] }>('list', { phone, key }, DEFAULT_TIMEOUT_MS, fetchFn)
    return json({ items: Array.isArray(res?.items) ? res.items : [] })
  }
  if (action === 'ext_respond') {
    const times = Array.isArray(body.times) ? body.times : (body.at ? [String(body.at)] : undefined)
    const res = await extCall<{ ok?: boolean; error?: string }>(
      'respond',
      { phone, key, id: extId, choice: body.choice ?? body.decision, revision: body.revision, ...(times ? { times } : {}) },
      DEFAULT_TIMEOUT_MS,
      fetchFn,
    )
    return json(res && typeof res.ok === 'boolean' ? res : { ok: false, error: 'unavailable' })
  }
  if (action === 'ext_notes') {
    const res = await extCall<{ ok?: boolean; error?: string }>(
      'save_notes',
      { phone, key, id: extId, covered: body.covered ?? '', practise: body.practise ?? '', next: body.next ?? '' },
      DEFAULT_TIMEOUT_MS,
      fetchFn,
    )
    return json(res && typeof res.ok === 'boolean' ? res : { ok: false, error: 'unavailable' })
  }
  if (action === 'ext_problem') {
    const res = await extCall<{ ok?: boolean; error?: string }>(
      'report_problem',
      { phone, key, id: extId, kind: body.kind, text: body.text ?? body.details ?? '' },
      DEFAULT_TIMEOUT_MS,
      fetchFn,
    )
    return json(res && typeof res.ok === 'boolean' ? res : { ok: false, error: 'unavailable' })
  }
  if (action === 'ext_change') {
    const res = await extCall<{ ok?: boolean; error?: string }>(
      'request_change',
      { phone, key, id: extId, text: body.text ?? '' },
      DEFAULT_TIMEOUT_MS,
      fetchFn,
    )
    return json(res && typeof res.ok === 'boolean' ? res : { ok: false, error: 'unavailable' })
  }
  if (action === 'ext_file') {
    const res = await extFetchRaw('file', { phone, key, id: extId, file_id: body.file_id }, DEFAULT_TIMEOUT_MS, fetchFn)
    if (!res) return json({ ok: false, error: 'unavailable' })
    return new Response(res.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': res.headers.get('content-type') || 'application/octet-stream',
        'Content-Disposition': res.headers.get('content-disposition') || 'attachment',
      },
    })
  }
  if (action === 'ext_upload_start') {
    const res = await extCall<{ upload_url?: string; ticket?: string; mime?: string }>(
      'upload_start',
      { phone, key, id: extId, name: body.name, mime: body.mime, size: body.size, origin },
      DEFAULT_TIMEOUT_MS,
      fetchFn,
    )
    if (!res?.upload_url) return json({ ok: false, error: 'unavailable' })
    return json({ ok: true, upload_url: res.upload_url, ticket: res.ticket, mime: res.mime })
  }
  if (action === 'ext_upload_finish') {
    const res = await extCall<{ ok?: boolean; error?: string }>(
      'upload_finish',
      { phone, key, id: extId, ticket: body.ticket, drive_id: typeof body.drive_id === 'string' ? body.drive_id : '' },
      DEFAULT_TIMEOUT_MS,
      fetchFn,
    )
    return json(res && typeof res.ok === 'boolean' ? res : { ok: false, error: 'unavailable' })
  }
  return empty()
}
