import { driveCourseVideo, type CourseVideoProvider } from './course-provider.ts'

export interface CourseVideoEnv {
  SUPABASE_URL: string
  SITE_ORIGIN: string
  SUPABASE_SERVICE_KEY: string
  SIGNING_KEY: string
  GOOGLE_DRIVE_CLIENT_ID: string
  GOOGLE_DRIVE_CLIENT_SECRET: string
  GOOGLE_DRIVE_REFRESH_TOKEN: string
  DESKTOP_RELEASE_KEY?: string
  DESKTOP_INSTALLERS?: R2Like
}

export interface R2Like {
  get(key: string): Promise<{ body: ReadableStream; size: number } | null>
  put(key: string, value: ReadableStream | ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>
  createMultipartUpload?(key: string, options?: { httpMetadata?: { contentType?: string } }): Promise<{ uploadId: string }>
  resumeMultipartUpload?(key: string, uploadId: string): { uploadPart(n: number, body: ReadableStream | ArrayBuffer): Promise<{ partNumber: number; etag: string }>; complete(parts: { partNumber: number; etag: string }[]): Promise<unknown> }
}

export interface CourseVideoDeps {
  fetchFn?: typeof fetch
  provider?: CourseVideoProvider
  driveTokenFn?: (env: CourseVideoEnv) => Promise<string>
  nowMs?: () => number
}

const TOKEN_TTL = 10 * 60 // seconds; the player renews it while watching

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

const b64u = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const safeEq = (a: string, b: string) =>
  a.length === b.length && [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0

export async function hmacCourse(env: Pick<CourseVideoEnv, 'SIGNING_KEY'>, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64u(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))
}

function corsHeaders(env: Pick<CourseVideoEnv, 'SITE_ORIGIN'>, extra: Record<string, string> = {}) {
  return {
    'Access-Control-Allow-Origin': env.SITE_ORIGIN,
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    Vary: 'Origin',
    ...extra,
  }
}

async function secretMatches(provided: string | null, expected: string | undefined) {
  if (!provided || !expected) return false
  const a = new TextEncoder().encode(provided), b = new TextEncoder().encode(expected)
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i % (a.length || 1)] ?? 0) ^ (b[i % (b.length || 1)] ?? 0)
  return diff === 0
}

export const DESKTOP_FILE = /^(AxiomAcademy-[0-9]+\.[0-9]+\.[0-9]+-(mac|win)\.(dmg|exe)|latest\.json)$/

/** Public installer downloads; uploads are restricted to the release secret and fixed filenames. */
export async function desktopFiles(req: Request, env: CourseVideoEnv, name: string): Promise<Response> {
  const bucket = env.DESKTOP_INSTALLERS
  if (!bucket || !DESKTOP_FILE.test(name)) return new Response('not found', { status: 404 })
  const url = new URL(req.url), key = `desktop/${name}`, q = url.searchParams
  if (req.method === 'POST' || (req.method === 'PUT' && q.has('uploadId'))) {
    if (!await secretMatches(req.headers.get('x-ops-key'), env.DESKTOP_RELEASE_KEY) || !bucket.createMultipartUpload || !bucket.resumeMultipartUpload) return new Response('forbidden', { status: 403 })
    if (req.method === 'POST' && q.has('start')) return Response.json(await bucket.createMultipartUpload(key, { httpMetadata: { contentType: 'application/octet-stream' } }))
    const upload = bucket.resumeMultipartUpload(key, String(q.get('uploadId')))
    if (req.method === 'PUT') {
      const part = Number(q.get('part'))
      if (!Number.isInteger(part) || part < 1 || part > 100 || !req.body) return new Response('bad part', { status: 400 })
      return Response.json(await upload.uploadPart(part, req.body))
    }
    const body = await req.json() as { parts?: { partNumber: number; etag: string }[] }
    if (!Array.isArray(body.parts)) return new Response('bad parts', { status: 400 })
    await upload.complete(body.parts)
    return Response.json({ ok: true })
  }
  if (req.method === 'PUT') {
    if (!await secretMatches(req.headers.get('x-ops-key'), env.DESKTOP_RELEASE_KEY) || !req.body) return new Response('forbidden', { status: 403 })
    await bucket.put(key, req.body, { httpMetadata: { contentType: name.endsWith('.json') ? 'application/json' : 'application/octet-stream' } })
    return Response.json({ ok: true })
  }
  if (req.method !== 'GET') return new Response('method not allowed', { status: 405 })
  const object = await bucket.get(key)
  if (!object) return new Response('not found', { status: 404 })
  return new Response(object.body, { headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': name.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'Content-Length': String(object.size), ...(name.endsWith('.json') ? { 'Cache-Control': 'no-cache' } : { 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'public, max-age=86400' }) } })
}

async function defaultDriveToken(env: CourseVideoEnv, fetchFn: typeof fetch): Promise<string> {
  const r = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_DRIVE_CLIENT_ID,
      client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_DRIVE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  })
  const d: Any = await r.json()
  if (!d.access_token) throw new Error('drive_auth')
  return d.access_token as string
}

function sbGet(env: CourseVideoEnv, fetchFn: typeof fetch) {
  const h = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' }
  return async (path: string): Promise<Any[]> => {
    const r = await fetchFn(`${env.SUPABASE_URL}/rest/v1/${path}`, { headers: h })
    if (!r.ok) throw new Error(`sb_get ${r.status}`)
    return r.json()
  }
}

/**
 * POST /course-token { lecture_id }
 * Anonymous visitors are allowed ONLY when `course.status === 'published'` AND `lecture.is_preview === true`,
 * gated by the global SHA-256 IP-hashed RPC `claim_course_preview_token` (30/min, fail-closed 503).
 * Authenticated users must be staff (admin / course instructor), enrolled, or requesting a published preview,
 * gated by `claim_course_token` (30/min, fail-closed 503).
 */
export async function issueCourseToken(req: Request, env: CourseVideoEnv, deps: CourseVideoDeps = {}): Promise<Response> {
  const fetchFn = deps.fetchFn ?? fetch
  const now = (deps.nowMs ?? Date.now)()
  const { lecture_id } = (await req.json().catch(() => ({}))) as Any
  if (!/^[0-9a-f-]{36}$/.test(String(lecture_id))) {
    return Response.json({ error: 'bad_lecture' }, { status: 400, headers: corsHeaders(env) })
  }

  const get = sbGet(env, fetchFn)
  const [lecture] = await get(`lectures?select=id,course_id,is_preview,type,video_key&id=eq.${lecture_id}`)
  if (!lecture || lecture.type !== 'video' || !lecture.video_key) {
    return Response.json({ error: 'not_found' }, { status: 404, headers: corsHeaders(env) })
  }
  const [course] = await get(`courses?select=id,status,instructor_id&id=eq.${lecture.course_id}`)
  if (!course) {
    return Response.json({ error: 'not_found' }, { status: 404, headers: corsHeaders(env) })
  }

  const jwt = req.headers.get('Authorization') ?? ''
  let userId: string | null = null
  if (jwt.startsWith('Bearer ') && jwt.length > 15) {
    const auth = await fetchFn(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: jwt },
    })
    if (auth.ok) {
      const user: Any = await auth.json()
      userId = user?.id ?? null
    }
  }

  const isPublicPreview = course.status === 'published' && Boolean(lecture.is_preview)
  let tokenSubject = userId ?? '00000000-0000-0000-0000-000000000000'
  if (!userId) {
    if (!isPublicPreview) {
      return Response.json({ error: 'unauthorized' }, { status: 401, headers: corsHeaders(env) })
    }
    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? 'unknown'
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`preview:${ip}`))
    const ipHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    const claim = await fetchFn(`${env.SUPABASE_URL}/rest/v1/rpc/claim_course_preview_token`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: ipHash, p_lecture: lecture_id }),
    }).catch(() => null)
    if (!claim?.ok) return Response.json({ error: 'rate_check_unavailable' }, { status: 503, headers: corsHeaders(env) })
    if ((await claim.json()) !== true) return Response.json({ error: 'rate_limited' }, { status: 429, headers: corsHeaders(env) })
  } else {
    const [profile] = await get(`profiles?select=role&id=eq.${userId}`)
    const staff = profile?.role === 'admin' || course.instructor_id === userId
    const enrolled = staff
      ? true
      : (await get(`enrollments?select=id&student_id=eq.${userId}&course_id=eq.${course.id}&limit=1`)).length > 0
    if (!staff && !(isPublicPreview || (course.status === 'published' && enrolled))) {
      return Response.json({ error: 'not_found' }, { status: 404, headers: corsHeaders(env) })
    }
    // Fail closed if Supabase cannot enforce the shared 30/minute quota.
    const claim = await fetchFn(`${env.SUPABASE_URL}/rest/v1/rpc/claim_course_token`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_user: userId, p_lecture: lecture_id }),
    }).catch(() => null)
    if (!claim?.ok) return Response.json({ error: 'rate_check_unavailable' }, { status: 503, headers: corsHeaders(env) })
    if ((await claim.json()) !== true) return Response.json({ error: 'rate_limited' }, { status: 429, headers: corsHeaders(env) })
    tokenSubject = userId
  }

  const exp = Math.floor(now / 1000) + TOKEN_TTL
  const payload = `${lecture.id}.${tokenSubject}.${exp}`
  const sig = await hmacCourse(env, `course:${payload}`)
  return Response.json(
    { url: `${new URL(req.url).origin}/course-v/${payload}.${sig}`, exp },
    { headers: corsHeaders(env, { 'Cache-Control': 'no-store' }) },
  )
}

/**
 * GET /course-v/<lecture_id>.<subject_uuid>.<exp>.<sig>
 * Validates token format, expiry, HMAC-SHA256 signature, and Referer origin, then streams Range-aware MP4
 * through the configured CourseVideoProvider (Google Drive today; Cloudflare Stream swappable).
 */
export async function streamCourse(req: Request, env: CourseVideoEnv, token: string, deps: CourseVideoDeps = {}): Promise<Response> {
  const fetchFn = deps.fetchFn ?? fetch
  const provider = deps.provider ?? driveCourseVideo
  const now = (deps.nowMs ?? Date.now)()
  const parts = token.split('.')
  if (parts.length !== 4) return new Response('not allowed', { status: 403 })
  const [lectureId, userId, exp, sig] = parts
  if (!/^[0-9a-f-]{36}$/.test(lectureId) || !/^[0-9a-f-]{36}$/.test(userId) || !/^\d+$/.test(exp)) {
    return new Response('not allowed', { status: 403 })
  }
  if (Number(exp) < now / 1000 || !safeEq(sig, await hmacCourse(env, `course:${lectureId}.${userId}.${exp}`))) {
    return new Response('not allowed', { status: 403 })
  }
  const ref = req.headers.get('Referer') ?? ''
  if (ref && !ref.startsWith(env.SITE_ORIGIN) && !ref.startsWith('capacitor://') && !ref.startsWith('https://localhost')) {
    return new Response('not allowed', { status: 403 })
  }
  const [lecture] = await sbGet(env, fetchFn)(`lectures?select=video_key&id=eq.${lectureId}`)
  if (!lecture?.video_key) return new Response('not found', { status: 404 })
  const dt = await (deps.driveTokenFn ? deps.driveTokenFn(env) : defaultDriveToken(env, fetchFn))
  return provider.stream(lecture.video_key, req.headers.get('Range'), dt)
}
