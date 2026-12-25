import { assert, assertEquals } from 'jsr:@std/assert@1'
import { desktopFiles, issueCourseToken, streamCourse, type CourseVideoEnv } from '../../workers/media/src/course-video.ts'
import type { CourseVideoProvider } from '../../workers/media/src/course-provider.ts'

const ENV: CourseVideoEnv = {
  SUPABASE_URL: 'https://fake.supabase.co',
  SITE_ORIGIN: 'https://axiomacademyeg.com',
  SUPABASE_SERVICE_KEY: 'svc-key',
  SIGNING_KEY: 'test-signing-secret-key',
  GOOGLE_DRIVE_CLIENT_ID: 'cid',
  GOOGLE_DRIVE_CLIENT_SECRET: 'csec',
  GOOGLE_DRIVE_REFRESH_TOKEN: 'rtok',
}

const COURSE_ID = '22222222-2222-2222-2222-222222222222'
const PREVIEW_ID = '33333333-3333-3333-3333-333333333333'
const PRIVATE_ID = '44444444-4444-4444-4444-444444444444'
const STUDENT_ID = '55555555-5555-5555-5555-555555555555'
const OTHER_STUDENT_ID = '66666666-6666-6666-6666-666666666666'
const TUTOR_ID = '77777777-7777-7777-7777-777777777777'

function installerBucket() {
  const objects = new Map<string, { body: ReadableStream; size: number }>()
  return {
    objects,
    async get(key: string) { return objects.get(key) ?? null },
    async put(key: string, value: ReadableStream | ArrayBuffer | Uint8Array | string) {
      const body = typeof value === 'string' || value instanceof ArrayBuffer || value instanceof Uint8Array
        ? new Response(value as never).body!
        : value
      objects.set(key, { body, size: Number(new TextEncoder().encode(typeof value === 'string' ? value : '').byteLength) })
    },
    async createMultipartUpload(key: string) { return { uploadId: `upload:${key}` } },
    resumeMultipartUpload(key: string, _uploadId: string) {
      return {
        async uploadPart(partNumber: number, body: ReadableStream) { objects.set(`${key}:${partNumber}`, { body, size: 0 }); return { partNumber, etag: `etag-${partNumber}` } },
        async complete() { objects.set(key, { body: new Response('installer').body!, size: 9 }) },
      }
    },
  }
}

Deno.test('desktop installers are public GETs, fixed-name only, and key-protected for uploads', async () => {
  const bucket = installerBucket()
  const env = { ...ENV, DESKTOP_RELEASE_KEY: 'release-secret', DESKTOP_INSTALLERS: bucket }
  await bucket.put('desktop/latest.json', '{"version":"1.0.0"}')
  const publicGet = await desktopFiles(new Request('https://media.axiomacademyeg.com/download/latest.json'), env, 'latest.json')
  assertEquals(publicGet.status, 200)
  const badName = await desktopFiles(new Request('https://media.axiomacademyeg.com/download/anything.exe'), env, 'anything.exe')
  assertEquals(badName.status, 404)
  const denied = await desktopFiles(new Request('https://media.axiomacademyeg.com/download/AxiomAcademy-1.0.0-win.exe?start=1', { method: 'POST' }), env, 'AxiomAcademy-1.0.0-win.exe')
  assertEquals(denied.status, 403)
  const start = await desktopFiles(new Request('https://media.axiomacademyeg.com/download/AxiomAcademy-1.0.0-win.exe?start=1', { method: 'POST', headers: { 'x-ops-key': 'release-secret' } }), env, 'AxiomAcademy-1.0.0-win.exe')
  assertEquals(start.status, 200)
})

function makeFakeFetch(opts: {
  courseStatus?: string
  previewAllowed?: boolean
  previewRpcStatus?: number
  enrolledIds?: string[]
  onPreviewRpcBody?: (body: Record<string, unknown>) => void
}): typeof fetch {
  const status = opts.courseStatus ?? 'published'
  const enrolled = new Set(opts.enrolledIds ?? [STUDENT_ID])
  return async (input, init) => {
    const url = String(input)
    if (url.includes('/rest/v1/lectures?')) {
      if (url.includes(PREVIEW_ID)) {
        return Response.json([{ id: PREVIEW_ID, course_id: COURSE_ID, is_preview: true, type: 'video', video_key: 'drive-preview-key' }])
      }
      if (url.includes(PRIVATE_ID)) {
        return Response.json([{ id: PRIVATE_ID, course_id: COURSE_ID, is_preview: false, type: 'video', video_key: 'drive-private-key' }])
      }
      return Response.json([])
    }
    if (url.includes('/rest/v1/courses?')) {
      return Response.json([{ id: COURSE_ID, status, instructor_id: TUTOR_ID }])
    }
    if (url.includes('/auth/v1/user')) {
      const auth = new Headers(init?.headers).get('Authorization') ?? ''
      if (auth === 'Bearer enrolled-student-token') return Response.json({ id: STUDENT_ID })
      if (auth === 'Bearer other-student-token') return Response.json({ id: OTHER_STUDENT_ID })
      return new Response('unauthorized', { status: 401 })
    }
    if (url.includes('/rest/v1/profiles?')) {
      return Response.json([{ role: 'student' }])
    }
    if (url.includes('/rest/v1/enrollments?')) {
      const match = [...enrolled].some((id) => url.includes(id))
      return Response.json(match ? [{ id: 'enr-1' }] : [])
    }
    if (url.includes('/rest/v1/rpc/claim_course_preview_token')) {
      if (opts.onPreviewRpcBody && init?.body) opts.onPreviewRpcBody(JSON.parse(String(init.body)))
      if (opts.previewRpcStatus && opts.previewRpcStatus >= 400) {
        return new Response('error', { status: opts.previewRpcStatus })
      }
      return Response.json(opts.previewAllowed ?? true)
    }
    if (url.includes('/rest/v1/rpc/claim_course_token')) {
      return Response.json(true)
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }
}

function makeFakeProvider(): { provider: CourseVideoProvider; calls: { key: string; range: string | null }[] } {
  const calls: { key: string; range: string | null }[] = []
  return {
    calls,
    provider: {
      async stream(key, range) {
        calls.push({ key, range })
        return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
          status: 206,
          headers: {
            'Content-Type': 'video/mp4',
            'Cache-Control': 'private, no-store',
            'Content-Disposition': 'inline',
            'Content-Range': 'bytes 0-7/100',
          },
        })
      },
    },
  }
}

Deno.test('anonymous visitor can preview published preview video end-to-end with hashed IP', async () => {
  let rpcBody: Record<string, unknown> = {}
  const fakeFetch = makeFakeFetch({ onPreviewRpcBody: (b) => { rpcBody = b } })
  const fake = makeFakeProvider()
  const now = 1_700_000_000_000

  const tokRes = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.7' },
      body: JSON.stringify({ lecture_id: PREVIEW_ID }),
    }),
    ENV,
    { fetchFn: fakeFetch, provider: fake.provider, nowMs: () => now },
  )
  assertEquals(tokRes.status, 200)
  const { url } = await tokRes.json() as { url: string }
  assert(url.startsWith('https://media.axiomacademyeg.com/course-v/'))
  assertEquals(String(rpcBody.p_key).length, 64)
  assert(!String(rpcBody.p_key).includes('198.51.100.7'))

  const token = new URL(url).pathname.slice('/course-v/'.length)
  const streamRes = await streamCourse(
    new Request(url, {
      method: 'GET',
      headers: { Referer: 'https://axiomacademyeg.com/courses/demo', Range: 'bytes=0-7' },
    }),
    ENV,
    token,
    { fetchFn: fakeFetch, provider: fake.provider, driveTokenFn: async () => 'fake-drive-tok', nowMs: () => now + 5_000 },
  )
  assertEquals(streamRes.status, 206)
  assertEquals(streamRes.headers.get('Content-Type'), 'video/mp4')
  assertEquals(streamRes.headers.get('Cache-Control'), 'private, no-store')
  assertEquals(fake.calls, [{ key: 'drive-preview-key', range: 'bytes=0-7' }])
})

Deno.test('anonymous visitor is refused non-preview and unpublished preview videos', async () => {
  const nonPreview = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lecture_id: PRIVATE_ID }),
    }),
    ENV,
    { fetchFn: makeFakeFetch({}) },
  )
  assertEquals(nonPreview.status, 401)

  const draftPreview = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lecture_id: PREVIEW_ID }),
    }),
    ENV,
    { fetchFn: makeFakeFetch({ courseStatus: 'draft' }) },
  )
  assertEquals(draftPreview.status, 401)
})

Deno.test('anonymous preview enforces 429 rate limit and fails closed with 503', async () => {
  const limited = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.8' },
      body: JSON.stringify({ lecture_id: PREVIEW_ID }),
    }),
    ENV,
    { fetchFn: makeFakeFetch({ previewAllowed: false }) },
  )
  assertEquals(limited.status, 429)

  const down = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.8' },
      body: JSON.stringify({ lecture_id: PREVIEW_ID }),
    }),
    ENV,
    { fetchFn: makeFakeFetch({ previewRpcStatus: 500 }) },
  )
  assertEquals(down.status, 503)
})

Deno.test('non-enrolled student is refused non-preview video; enrolled student streams 206', async () => {
  const fakeFetch = makeFakeFetch({})
  const denied = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-student-token' },
      body: JSON.stringify({ lecture_id: PRIVATE_ID }),
    }),
    ENV,
    { fetchFn: fakeFetch },
  )
  assertEquals(denied.status, 404)

  const allowed = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer enrolled-student-token' },
      body: JSON.stringify({ lecture_id: PRIVATE_ID }),
    }),
    ENV,
    { fetchFn: fakeFetch },
  )
  assertEquals(allowed.status, 200)
})

Deno.test('streamCourse rejects tampered signature, expired token, and foreign Referer', async () => {
  const fakeFetch = makeFakeFetch({})
  const fake = makeFakeProvider()
  const now = 1_700_000_000_000
  const tokRes = await issueCourseToken(
    new Request('https://media.axiomacademyeg.com/course-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lecture_id: PREVIEW_ID }),
    }),
    ENV,
    { fetchFn: fakeFetch, provider: fake.provider, nowMs: () => now },
  )
  const { url } = await tokRes.json() as { url: string }
  const token = new URL(url).pathname.slice('/course-v/'.length)

  const tampered = await streamCourse(new Request(url), ENV, `${token}x`, { fetchFn: fakeFetch, provider: fake.provider, nowMs: () => now })
  assertEquals(tampered.status, 403)

  const expired = await streamCourse(new Request(url), ENV, token, { fetchFn: fakeFetch, provider: fake.provider, nowMs: () => now + 11 * 60_000 })
  assertEquals(expired.status, 403)

  const badRef = await streamCourse(
    new Request(url, { headers: { Referer: 'https://evil.example/steal' } }),
    ENV,
    token,
    { fetchFn: fakeFetch, provider: fake.provider, nowMs: () => now },
  )
  assertEquals(badRef.status, 403)
  assertEquals(fake.calls.length, 0)
})
