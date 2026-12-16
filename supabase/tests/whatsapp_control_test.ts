import { handleRequest } from '../functions/admin-assistant/index.ts'
import { academyText } from '../functions/_shared/academy.ts'
import { handleTutoringChat } from '../functions/_shared/tutoring.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
function assert(value: unknown, message: string) { if (!value) throw new Error(message) }

for (const scenario of ['read paused', 'read active', 'pause', 'student blocked', 'tutor blocked', 'write failure', 'read failure', 'unconfirmed resume', 'resume', 'student resume blocked', 'resume write failure'] as const) {
  Deno.test(`WhatsApp emergency control: ${scenario}`, async () => {
    const originalFetch = globalThis.fetch
    const keys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']
    const previous = keys.map(key => Deno.env.get(key))
    keys.forEach(key => Deno.env.set(key, key === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'test-only'))
    let paused = scenario === 'read paused' || scenario.includes('resume')
    let writes = 0
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname === '/auth/v1/user') return Response.json({ id: 'admin-user' })
      if (url.pathname === '/rest/v1/profiles') return Response.json([{ role: scenario.startsWith('student') ? 'student' : scenario === 'tutor blocked' ? 'tutor' : 'admin' }])
      if (url.pathname === '/rest/v1/assistant_state') {
        assert(!scenario.endsWith('blocked'), 'nonadmins never read or mutate state')
        if (init?.method === 'POST') {
          writes++
          const body = JSON.parse(String(init.body))
          assert(body.key === 'whatsapp_replies_paused' && body.value === (scenario.includes('resume') ? 'false' : 'true'), 'only explicitly confirmed resume clears the pause')
          if (scenario.endsWith('write failure')) return Response.json({ message: 'unavailable' }, { status: 500 })
          paused = body.value === 'true'
          return new Response(null, { status: 201 })
        }
        if (scenario === 'read failure') return Response.json({ message: 'unavailable' }, { status: 500 })
        return Response.json([{ value: paused ? 'true' : 'false', updated_at: '2026-11-04T08:00:00Z' }])
      }
      throw new Error(`Control must not call AI, WhatsApp or history: ${url}`)
    }
    try {
      const action = scenario.includes('resume') ? 'resume_whatsapp' : scenario.startsWith('read ') ? 'whatsapp_status' : 'pause_whatsapp'
      const response = await handleRequest(new Request('https://test/control', { method: 'POST', headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...(scenario.includes('resume') && scenario !== 'unconfirmed resume' ? { confirm_resume: true } : {}) }) }))
      const expected = scenario.endsWith('blocked') ? 403 : scenario === 'unconfirmed resume' ? 400 : scenario.endsWith('failure') ? 503 : 200
      assert(response.status === expected, `expected ${expected}, got ${response.status}`)
      if (response.status === 200) assert((await response.json()).paused === (!['read active', 'resume'].includes(scenario)), 'confirmed state returned')
      assert(writes === (['pause', 'write failure', 'resume', 'resume write failure'].includes(scenario) ? 1 : 0), 'only requested admin stop writes state')
    } finally {
      globalThis.fetch = originalFetch
      keys.forEach((key, i) => previous[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[i]!))
    }
  })
}

for (const fail of [false, true]) Deno.test(`Public AI reply rechecks pause before send, state read failure=${fail}`, async () => {
  let network = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = () => { network++; throw new Error('must not send') }
  const db = { from() {
    let key = ''
    const chain = {
      select: () => chain, eq: (field: string, value: string) => { if (field === 'key') key = value; return chain }, limit: () => chain,
      maybeSingle: () => Promise.resolve({ data: { value: 'test-phone' }, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: key === 'whatsapp_replies_paused' ? [{ value: 'true' }] : [], error: fail && key === 'whatsapp_replies_paused' ? { message: 'unavailable' } : null }).then(resolve),
    }
    return chain
  } } as unknown as SupabaseClient
  try { const result = await academyText(db, '123456789', 'draft before stop', 'ai'); assert(!result.id && network === 0, 'no public send while paused or unreadable') }
  finally { globalThis.fetch = originalFetch }
})

Deno.test('Tutoring draft is suppressed if stop happens while its model reply is being generated', async () => {
  const originalFetch = globalThis.fetch, originalNow = Date.now
  const oldKey = Deno.env.get('ANTHROPIC_API_KEY')
  Deno.env.set('ANTHROPIC_API_KEY', 'test-only')
  let paused = false, now = 0, sends = 0
  Date.now = () => now
  const db = { from(table: string) {
    const chain = {
      select: () => chain, eq: () => chain, not: () => chain, order: () => chain, limit: () => chain,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === 'assistant_state' ? [{ value: String(paused) }] : table === 'whatsapp_inbox' ? [{ body: 'hello', received_at: new Date().toISOString() }] : [], error: null }).then(resolve),
    }
    return chain
  } } as unknown as SupabaseClient
  globalThis.fetch = async input => {
    if (String(input) === 'https://api.anthropic.com/v1/messages') {
      paused = true; now = 10000
      return Response.json({ content: [{ type: 'text', text: '{"reply":"Hello","escalate":false}' }] })
    }
    sends++; throw new Error('draft must not reach WhatsApp')
  }
  try { await handleTutoringChat(db, { from: '123', id: 'incoming', type: 'text', text: { body: 'hello' } }); assert(paused && sends === 0, 'stop wins over an in-flight model reply') }
  finally { globalThis.fetch = originalFetch; Date.now = originalNow; if (oldKey === undefined) Deno.env.delete('ANTHROPIC_API_KEY'); else Deno.env.set('ANTHROPIC_API_KEY', oldKey) }
})
