import {
  EXT_PROXY_ACTIONS,
  extBusy,
  extCall,
  extSign,
  extVerify,
  handleExtBusy,
  handleExtProxy,
  handleExtSignin,
  hasExtOverlap,
} from '../functions/_shared/ext-feed.ts'

const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg)
}

const eq = (a: unknown, b: unknown, msg: string) => {
  if (a !== b) throw new Error(`${msg}: ${a} !== ${b}`)
}

Deno.test('HMAC sign/verify round trip and rejection of bad signature or expired timestamp', async () => {
  const secret = 'test-secret-32-bytes-minimum-key!'
  const body = JSON.stringify({ action: 'list', phone: '201000000001' })
  const now = 1_700_000_000
  const { ts, sig } = await extSign(secret, body, now)

  assert(/^\d+$/.test(ts), 'ts should be integer seconds')
  assert(/^[0-9a-f]{64}$/.test(sig), 'sig should be 64 lowercase hex chars')
  assert(await extVerify(secret, body, ts, sig, now + 299), 'valid within 300s window')
  assert(!(await extVerify(secret, body, ts, sig, now + 301)), 'rejected outside 300s window')
  assert(!(await extVerify(secret, body, ts, sig, now - 301)), 'rejected before -300s window')

  const badSig = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1)
  assert(!(await extVerify(secret, body, ts, badSig, now)), 'bad signature rejected')
  assert(!(await extVerify(secret, body + ' ', ts, sig, now)), 'tampered body rejected')
  assert(!(await extVerify('', body, ts, sig, now)), 'empty secret rejected')
})

Deno.test('extCall returns null on timeout, network error, or 500 and never throws', async () => {
  Deno.env.set('EXT_FEED_URL', 'https://example.invalid/tutor-feed')
  Deno.env.set('EXT_FEED_SECRET', 'test-secret-32-bytes-minimum-key!')

  try {
    const res500 = await extCall('list', { phone: '2010' }, 500, async () => new Response('boom', { status: 500 }))
    eq(res500, null, '500 returns null')

    const resThrow = await extCall('list', { phone: '2010' }, 500, async () => {
      throw new Error('network down')
    })
    eq(resThrow, null, 'network error returns null')

    const resTimeout = await extCall(
      'list',
      { phone: '2010' },
      25,
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    eq(resTimeout, null, 'timeout returns null')

    const busy = await extBusy(['+20 100-000-0001'], '2026-12-23T10:00:00Z', '2026-12-23T11:00:00Z', async () => new Response('err', { status: 503 }))
    eq(Object.keys(busy).length, 0, 'extBusy returns {} on failure')
  } finally {
    Deno.env.delete('EXT_FEED_URL')
    Deno.env.delete('EXT_FEED_SECRET')
  }
})

Deno.test('proxy actions return empty for admin callers and when env is missing', async () => {
  const cors = { 'Access-Control-Allow-Origin': '*' }

  // 1. Missing env with tutor caller
  Deno.env.delete('EXT_FEED_URL')
  Deno.env.delete('EXT_FEED_SECRET')
  const listNoEnv = await (await handleExtProxy('ext_list', { role: 'tutor', phone: '201000000001' }, { key: 'k' }, cors)).json()
  eq(Array.isArray(listNoEnv.items) && listNoEnv.items.length === 0, true, 'ext_list empty when env missing')

  for (const action of EXT_PROXY_ACTIONS) {
    if (action === 'ext_list') continue
    const r = await (await handleExtProxy(action, { role: 'tutor', phone: '201000000001' }, { key: 'k', session_id: 'x:1' }, cors)).json()
    eq(r.ok, false, `${action} ok=false when env missing`)
    eq(r.error, 'unavailable', `${action} unavailable when env missing`)
  }

  // 2. Admin caller even when env is present and key is provided
  Deno.env.set('EXT_FEED_URL', 'https://example.invalid/tutor-feed')
  Deno.env.set('EXT_FEED_SECRET', 'test-secret-32-bytes-minimum-key!')
  try {
    let called = false
    const mockFetch = async () => {
      called = true
      return new Response(JSON.stringify({ items: [{ id: 'x:1' }], ok: true }), { status: 200 })
    }
    const adminList = await (await handleExtProxy('ext_list', { role: 'admin', phone: '201000000001' }, { key: 'k' }, cors, mockFetch)).json()
    eq(adminList.items.length, 0, 'admin gets empty ext_list')
    for (const action of EXT_PROXY_ACTIONS) {
      if (action === 'ext_list') continue
      const r = await (await handleExtProxy(action, { role: 'admin', phone: '201000000001' }, { key: 'k', session_id: 'x:1' }, cors, mockFetch)).json()
      eq(r.ok, false, `admin ${action} ok=false`)
    }
    eq(called, false, 'admin caller must never trigger outbound ext fetch')

    // 3. Tutor caller forwards with profile phone (ignoring body.phone)
    let seenPhone = ''
    const tutorFetch = async (_u: string | URL | Request, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}'))
      seenPhone = parsed.phone
      return new Response(JSON.stringify({ items: [{ id: 'x:abc' }] }), { status: 200 })
    }
    const tutorList = await (await handleExtProxy('ext_list', { role: 'tutor', phone: '+20 100 000 0001' }, { key: 'k', phone: '999999' }, cors, tutorFetch)).json()
    eq(seenPhone, '201000000001', 'phone must come from profile, never body')
    eq(tutorList.items.length, 1, 'tutor receives items')
  } finally {
    Deno.env.delete('EXT_FEED_URL')
    Deno.env.delete('EXT_FEED_SECRET')
  }
})

Deno.test('handleExtBusy, handleExtSignin, and hasExtOverlap work without writing to DB', async () => {
  const db = {
    from(table: string) {
      const filters: ((r: Record<string, unknown>) => boolean)[] = []
      const base: Record<string, unknown>[] =
        table === 'profiles'
          ? [
              { id: 't1', role: 'tutor', phone: '201000000001' },
              { id: 'a1', role: 'admin', phone: '201000000002' },
            ]
          : [
              { tutor_id: 't1', starts_at: '2026-12-24T12:00:00Z', duration: 60, status: 'scheduled', is_test: false },
              { tutor_id: 't1', starts_at: '2026-12-24T14:00:00Z', duration: 60, status: 'cancelled', is_test: false },
            ]
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters.push((r) => r[k] === v)
          return q
        },
        neq: (k: string, v: unknown) => {
          filters.push((r) => r[k] !== v)
          return q
        },
        not: (k: string, _op: string, v: unknown) => {
          filters.push((r) => r[k] !== v)
          return q
        },
        in: (k: string, vs: unknown[]) => {
          filters.push((r) => vs.includes(r[k]))
          return q
        },
        lt: () => q,
        gte: () => q,
        then: (r: (v: { data: unknown[] }) => unknown) => Promise.resolve({ data: base.filter((row) => filters.every((f) => f(row))) }).then(r),
      }
      return q
    },
  }

  const busyRes = await handleExtBusy(db, {
    phones: ['+20 100 000 0001', '201000000002'],
    from: '2026-12-24T10:00:00Z',
    to: '2026-12-24T18:00:00Z',
  })
  eq(busyRes.busy['201000000001']?.length, 1, 'only non-cancelled session for tutor')
  eq(busyRes.busy['201000000002'], undefined, 'admin phone excluded')

  assert(
    hasExtOverlap(busyRes.busy, '201000000001', Date.parse('2026-12-24T12:30:00Z'), 60),
    'overlap detected',
  )
  assert(
    !hasExtOverlap(busyRes.busy, '201000000001', Date.parse('2026-12-24T13:00:00Z'), 60),
    'back-to-back does not overlap',
  )

  const linkFound = await handleExtSignin(db, { phone: '+20 100 000 0001' }, async (_d, id) => `https://example/enter#${id}`)
  eq(linkFound.url, 'https://example/enter#t1', 'signin link created for matching tutor')
  const linkMissing = await handleExtSignin(db, { phone: '201099999999' }, async () => 'nope')
  eq(linkMissing.url, null, 'unknown phone returns null url')
})

Deno.test('confidentiality: ext-feed.ts never calls opsError, notifyAdmin, or DB writes', async () => {
  const src = await Deno.readTextFile(new URL('../functions/_shared/ext-feed.ts', import.meta.url))
  assert(!/\bopsError\s*\(/.test(src), 'ext-feed.ts must never call opsError')
  assert(!/\bnotifyAdmin\s*\(/.test(src), 'ext-feed.ts must never call notifyAdmin')
  assert(!/\.(insert|update|upsert|delete)\s*\(/.test(src), 'ext-feed.ts must never write to any table')
})

Deno.test('upload proxy forwards origin and drive id, and returns the upload mime', async () => {
  Deno.env.set('EXT_FEED_URL', 'https://feed.invalid/ext')
  Deno.env.set('EXT_FEED_SECRET', 'test-secret-with-more-than-32-bytes-xxxxxxxx')
  try {
    const seen: Record<string, unknown>[] = []
    const feed = async (_u: string | URL | Request, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}'))
      seen.push(parsed)
      return new Response(JSON.stringify(parsed.action === 'upload_start' ? { upload_url: 'https://upload.invalid/u', ticket: 't', mime: 'application/pdf' } : { ok: true }), { status: 200 })
    }
    const me = { role: 'tutor', phone: '201000000001' }
    const cors = { 'Access-Control-Allow-Origin': '*' }
    const start = await (await handleExtProxy('ext_upload_start', me, { key: 'k', session_id: 'x:1', name: 'a.pdf', mime: '', size: 10 }, cors, feed, 'https://portal.invalid')).json()
    eq(start.mime, 'application/pdf', 'mime comes back to the browser')
    eq(seen[0].origin, 'https://portal.invalid', 'origin is forwarded')
    const fin = await (await handleExtProxy('ext_upload_finish', me, { key: 'k', session_id: 'x:1', ticket: 't', drive_id: 'drive-file-123' }, cors, feed)).json()
    eq(fin.ok, true, 'finish succeeds')
    eq(seen[1].drive_id, 'drive-file-123', 'drive id is forwarded')
  } finally {
    Deno.env.delete('EXT_FEED_URL')
    Deno.env.delete('EXT_FEED_SECRET')
  }
})
