import { downloadVoice, transcribeVoice } from '../functions/_shared/voice.ts'
import { handleAdmin } from '../functions/_shared/agent.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

function assert(value: unknown, message: string) { if (!value) throw new Error(message) }

Deno.test('voice downloads authenticated Meta audio without following redirects', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async (_url, init) => {
    calls++
    assert(Boolean(init?.signal), 'download timeout set')
    if (calls === 1) return Response.json({ url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/', file_size: 3 })
    assert(init?.redirect === 'error', 'no credential forwarding to redirects')
    return new Response(new Uint8Array([1, 2, 3]))
  }
  try { assert((await downloadVoice('123')).join(',') === '1,2,3', 'preserve audio bytes') }
  finally { globalThis.fetch = original }
})

for (const [name, metadata, response] of [
  ['untrusted host', { url: 'https://example.com/audio' }, null],
  ['oversized metadata', { url: 'https://lookaside.fbsbx.com/audio', file_size: 20 * 1024 * 1024 }, null],
  ['download error', { url: 'https://lookaside.fbsbx.com/audio' }, new Response('expired', { status: 403 })],
  ['oversized stream', { url: 'https://lookaside.fbsbx.com/audio' }, new Response(new Uint8Array(10 * 1024 * 1024 + 1))],
] as const) {
  Deno.test(`voice rejects ${name}`, async () => {
    const original = globalThis.fetch
    let calls = 0
    globalThis.fetch = async () => ++calls === 1 ? Response.json(metadata) : response!
    let rejected = false
    try { await downloadVoice('123') } catch { rejected = true }
    finally { globalThis.fetch = original }
    assert(rejected, name)
    if (!response) assert(calls === 1, 'no download for invalid metadata')
  })
}

Deno.test('spoken yes preserves pending action and requests typed confirmation', async () => {
  const original = globalThis.fetch
  const inserts: Record<string, unknown>[] = []
  const sent: string[] = []
  const pending = [{ tool: 'must_never_execute', args: {}, summary: 'Sensitive change' }]
  const chain = {
    select: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
    maybeSingle: () => Promise.resolve({ data: { pending, created_at: new Date().toISOString() } }),
    insert: (row: Record<string, unknown>) => { inserts.push(row); return Promise.resolve({ error: null }) },
  }
  const db = { from: () => chain } as unknown as SupabaseClient
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    sent.push(body.text?.body ?? '')
    return Response.json({})
  }
  try { await handleAdmin(db, '123', 'yes', 'voice') }
  finally { globalThis.fetch = original }
  assert(sent.length === 1 && sent[0].includes('type *yes*'), 'ask for typed yes')
  assert(inserts.length === 1 && inserts[0].role === 'admin', 'no action log or replacement of pending proposal')
})

Deno.test('voice rejects unsupported, empty and oversized media without sending it', async () => {
  const original = globalThis.fetch
  globalThis.fetch = () => { throw new Error('must not call provider') }
  try {
    assert(await transcribeVoice(new Uint8Array([1]), 'image/png') === null, 'reject image')
    assert(await transcribeVoice(new Uint8Array(), 'audio/ogg') === null, 'reject empty')
    assert(await transcribeVoice(new Uint8Array(10 * 1024 * 1024 + 1), 'audio/ogg') === null, 'reject large')
  } finally { globalThis.fetch = original }
})

for (const [name, out, expected] of [
  ['mixed Arabic and English', { clear: true, transcript: 'احجز session بكرة' }, 'احجز session بكرة'],
  ['uncertain command', { clear: false, transcript: 'pay 500' }, null],
  ['unclear amount', { clear: true, transcript: 'pay [unclear]' }, null],
  ['silence', { clear: true, transcript: '' }, null],
] as const) {
  Deno.test(`voice handles ${name}`, async () => {
    const original = globalThis.fetch
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      assert(body.contents[0].parts[0].inlineData.mimeType === 'audio/ogg', 'strip codec suffix')
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(out) }] } }] })
    }
    try { assert(await transcribeVoice(new Uint8Array([1, 2]), 'audio/ogg; codecs=opus') === expected, name) }
    finally { globalThis.fetch = original }
  })
}

Deno.test('voice falls back after provider error and rejects truncated output', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    if (calls === 1) return new Response('overloaded', { status: 503 })
    return Response.json({ candidates: [{ finishReason: calls === 2 ? 'MAX_TOKENS' : 'STOP', content: { parts: [{ text: '{"clear":true,"transcript":"hello"}' }] } }] })
  }
  try {
    assert(await transcribeVoice(new Uint8Array([1]), 'audio/ogg') === 'hello', 'fallback succeeds')
    assert(calls === 3, 'truncated response skipped')
  } finally { globalThis.fetch = original }
})
