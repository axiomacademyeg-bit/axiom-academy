import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert@1'
import { handleCourseEvent, hashEventIp } from '../functions/_shared/course-events-handler.ts'

const COURSE_ID = '22222222-2222-2222-2222-222222222211'

const post = (body: unknown, ip = '203.0.113.42') =>
  new Request('https://example.supabase.co/functions/v1/course-events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
  })

Deno.test('hashEventIp returns SHA-256 hex without raw IP', async () => {
  const h = await hashEventIp('203.0.113.42')
  assertEquals(h.length, 64)
  assert(!h.includes('203.0.113.42'))
  assertNotEquals(h, await hashEventIp('203.0.113.43'))
})

Deno.test('course-events returns 429 when rate limited', async () => {
  let seenHash = ''
  const res = await handleCourseEvent(post({ course_id: COURSE_ID, event_name: 'preview_play' }), {
    recordEvent: async (args) => {
      seenHash = args.p_ip_hash
      return { data: 'rate_limited', error: null }
    },
  })
  assertEquals(res.status, 429)
  assertEquals(await res.json(), { error: 'rate_limited' })
  assertEquals(seenHash.length, 64)
  assert(!seenHash.includes('203.0.113.42'))
})

Deno.test('course-events returns 200 deduped for duplicate course_view', async () => {
  const res = await handleCourseEvent(post({ course_id: COURSE_ID, event_name: 'course_view' }), {
    recordEvent: async () => ({ data: 'deduped', error: null }),
  })
  assertEquals(res.status, 200)
  assertEquals(await res.json(), { ok: true, deduped: true })
})

Deno.test('course-events returns 404 for unknown/unpublished course', async () => {
  const res = await handleCourseEvent(post({ course_id: COURSE_ID, event_name: 'course_view' }), {
    recordEvent: async () => ({ data: 'not_found', error: null }),
  })
  assertEquals(res.status, 404)
})

Deno.test('course-events fails open and logs when RPC fails', async () => {
  let logged = false
  const res = await handleCourseEvent(post({ course_id: COURSE_ID, event_name: 'course_view' }), {
    recordEvent: async () => ({ data: null, error: new Error('db down') }),
    logError: () => { logged = true },
  })
  assertEquals(res.status, 200)
  assertEquals(await res.json(), { ok: true, skipped: true })
  assertEquals(logged, true)
})
