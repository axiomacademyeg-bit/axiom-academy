import { driveCourseVideo, type CourseVideoProvider } from './course-provider.ts'

export interface CourseVideoEnv {
  SUPABASE_URL: string
  SITE_ORIGIN: string
  SUPABASE_SERVICE_KEY: string
  SIGNING_KEY: string
  GOOGLE_DRIVE_CLIENT_ID: string
  GOOGLE_DRIVE_CLIENT_SECRET: string
  GOOGLE_DRIVE_REFRESH_TOKEN: string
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
