import { handleRequest, readAudioUpload } from '../functions/admin-assistant/index.ts'
import { handleAdmin } from '../functions/_shared/agent.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

function assert(value: unknown, message: string) { if (!value) throw new Error(message) }

Deno.test('CRM audio upload validates type and bounds request bytes before parsing', async () => {
  const form = new FormData()
  form.append('audio', new File([new Uint8Array([1, 2, 3])], 'note.webm', { type: 'audio/webm' }))
  const file = await readAudioUpload(new Request('https://test/audio', { method: 'POST', body: form }))
  assert(file.size === 3 && file.type === 'audio/webm', 'valid audio preserved')
  const invalid = new FormData()
  invalid.append('audio', new File(['text'], 'file.txt', { type: 'text/plain' }))
  let invalidRejected = false
  try { await readAudioUpload(new Request('https://test/audio', { method: 'POST', body: invalid })) } catch { invalidRejected = true }
  assert(invalidRejected, 'non-audio rejected')
  let largeRejected = false
  try {
    await readAudioUpload(new Request('https://test/audio', { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=test' }, body: new Uint8Array(10 * 1024 * 1024 + 65537) }))
  } catch (error) { largeRejected = error instanceof Error && error.message === 'audio_too_large' }
  assert(largeRejected, 'stream size bounded without Content-Length')
})

for (const role of ['admin', 'student', 'tutor']) {
  Deno.test(`CRM voice transcription only, with role ${role}`, async () => {
    const originalFetch = globalThis.fetch
    const keys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']
    const previous = keys.map(key => Deno.env.get(key))
    keys.forEach(key => Deno.env.set(key, key === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'test-key'))
    let transcriptions = 0
    globalThis.fetch = async input => {
      const url = String(input)
      if (url.includes('/auth/v1/user')) return Response.json({ id: 'admin-user', aud: 'authenticated', role: 'authenticated' })
      if (url.includes('/rest/v1/profiles')) return Response.json([{ role }])
      if (url.includes('generativelanguage')) {
        transcriptions++
        return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"clear":true,"transcript":"yes"}' }] } }] })
      }
      throw new Error(`Transcription must not call Haiku, send messages, or modify the CRM: ${url}`)
    }
    const form = new FormData()
    form.append('audio', new File([new Uint8Array([1, 2])], 'voice.webm', { type: 'audio/webm;codecs=opus' }))
    try {
      const response = await handleRequest(new Request('https://test/assistant', { method: 'POST', headers: { Authorization: 'Bearer test-user-token' }, body: form }))
      assert(response.status === (role === 'admin' ? 200 : 403), 'only admin can upload')
      assert(transcriptions === (role === 'admin' ? 1 : 0), 'nonadmins never reach transcription')
      if (role === 'admin') assert((await response.json()).transcript === 'yes', 'spoken yes returns a draft only')
    } finally {
      globalThis.fetch = originalFetch
      keys.forEach((key, index) => previous[index] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[index]!))
    }
  })
}

Deno.test('CRM assistant rejects unauthenticated requests', async () => {
  const response = await handleRequest(new Request('https://test/assistant', { method: 'POST', body: '{}' }))
  assert(response.status === 401, 'authentication required')
})

for (const role of ['student', 'tutor', 'admin']) {
  Deno.test(`CRM assistant authorisation and history: ${role}`, async () => {
    const originalFetch = globalThis.fetch
    const keys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']
    const previous = keys.map(key => Deno.env.get(key))
    keys.forEach(key => Deno.env.set(key, key === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'test-key'))
    let historyRead = false
    globalThis.fetch = async input => {
      const url = new URL(String(input))
      if (url.pathname === '/auth/v1/user') return Response.json({ id: 'admin-user', aud: 'authenticated', role: 'authenticated' })
      if (url.pathname === '/rest/v1/profiles') return Response.json([{ role }])
      if (url.pathname === '/rest/v1/assistant_log') {
        assert(role === 'admin', 'only admins read history')
        assert(url.searchParams.get('conversation_key') === 'eq.crm:admin-user', 'conversation derived from authenticated identity')
        historyRead = true
        return Response.json([])
      }
      throw new Error(`Unexpected request: ${url}`)
    }
    try {
      const response = await handleRequest(new Request('https://test/assistant', { method: 'POST', headers: { Authorization: 'Bearer test-user-token' }, body: JSON.stringify({ action: 'history', conversation_key: 'crm:someone-else' }) }))
      assert(response.status === (role === 'admin' ? 200 : 403), 'correct access result')
      assert(historyRead === (role === 'admin'), 'no nonadmin history reads')
    } finally {
      globalThis.fetch = originalFetch
      keys.forEach((key, index) => previous[index] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[index]!))
    }
  })
}

Deno.test('CRM confirmation runs once and never sends assistant replies to WhatsApp', async () => {
  const proposal = [{ tool: 'complete_follow_up', args: { follow_up_id: 'follow-up-id' }, summary: 'Complete follow-up' }]
  let consumed = false
  let writes = 0
  const replies: string[] = []
  const db = {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: (field: string, value: string) => { if (field === 'conversation_key') assert(value === 'crm:admin', 'scoped query'); return chain },
        order: () => chain, limit: () => chain,
        maybeSingle: () => Promise.resolve({ data: { id: 'proposal', pending: proposal, created_at: new Date().toISOString(), consumed_at: null }, error: null }),
        insert: () => Promise.resolve({ error: null }),
        update: () => { if (table === 'follow_ups') writes++; return chain },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ id: 'follow-up-id' }], error: null }).then(resolve),
      }
      return chain
    },
    rpc(_name: string, args: { proposal_id: string; conversation: string }) {
      assert(args.proposal_id === 'proposal' && args.conversation === 'crm:admin', 'claim exact proposal and conversation')
      const data = consumed ? null : proposal
      consumed = true
      return Promise.resolve({ data, error: null })
    },
  } as unknown as SupabaseClient
  const options = { conversationKey: 'crm:admin', expectedPendingId: 'proposal', respond: async (text: string) => { replies.push(text) } }
  await handleAdmin(db, '', 'yes', 'crm', options)
  assert(writes === 1 && replies.length === 1, 'action executed and response returned to CRM')
  let rejected = false
  try { await handleAdmin(db, '', 'yes', 'crm', options) } catch { rejected = true }
  assert(rejected && writes === 1, 'duplicate confirmation never repeats action')
})

Deno.test('CRM messages use the shared Claude tool loop and save the returned reply', async () => {
  const previousFetch = globalThis.fetch
  const previousKey = Deno.env.get('ANTHROPIC_API_KEY')
  Deno.env.set('ANTHROPIC_API_KEY', 'test-only')
  const rows: { role: string; body: string; conversation_key: string }[] = []
  const replies: string[] = []
  const db = { from() {
    const chain = {
      select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, in: () => chain, gte: () => chain,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
      insert: (row: typeof rows[number]) => { rows.push(row); return Promise.resolve({ error: null }) },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [...rows].reverse(), error: null }).then(resolve),
    }
    return chain
  } } as unknown as SupabaseClient
  globalThis.fetch = async (input, init) => {
    assert(String(input) === 'https://api.anthropic.com/v1/messages', 'only Claude called, no WhatsApp replies')
    const body = JSON.parse(String(init?.body))
    assert(body.model === (Deno.env.get('BRAIN_WORK_MODEL') || 'claude-sonnet-5-5') && body.tools.length > 0, 'same model and CRM tools')
    assert(body.messages[0].content === 'Show me today’s sessions', 'user request reaches Claude')
    return Response.json({ content: [{ type: 'text', text: 'I can check today’s sessions.' }] })
  }
  try {
    await handleAdmin(db, '', 'Show me today’s sessions', 'crm', { conversationKey: 'crm:admin', respond: async text => { replies.push(text) } })
    assert(replies[0] === 'I can check today’s sessions.', 'reply returned to web conversation')
    assert(rows.length === 2 && rows.every(row => row.conversation_key === 'crm:admin'), 'both turns persisted in the correct conversation')
  } finally {
    globalThis.fetch = previousFetch
    if (previousKey === undefined) Deno.env.delete('ANTHROPIC_API_KEY')
    else Deno.env.set('ANTHROPIC_API_KEY', previousKey)
  }
})

for (const scenario of [
  { label: 'explicit routine message', requested: true, routine: true, tool: 'academy_send', executes: true },
  { label: 'suggested message', requested: false, routine: true, tool: 'academy_send', executes: false },
  { label: 'message with commitment', requested: true, routine: false, tool: 'academy_send', executes: false },
  { label: 'record change even with authorization flags', requested: true, routine: true, tool: 'complete_follow_up', executes: false },
]) Deno.test(`Assistant approval policy: ${scenario.label}`, async () => {
  const originalFetch = globalThis.fetch
  const previousKey = Deno.env.get('ANTHROPIC_API_KEY')
  Deno.env.set('ANTHROPIC_API_KEY', 'test-only')
  const rows: { role: string; body: string; pending?: unknown[] }[] = []
  const replies: string[] = []
  const db = { from() {
    const chain = {
      select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, in: () => chain, gte: () => chain,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
      insert: (row: typeof rows[number]) => { rows.push(row); return Promise.resolve({ error: null }) },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [...rows].reverse(), error: null }).then(resolve),
    }
    return chain
  } } as unknown as SupabaseClient
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    // Repeat the same tool call to verify it is executed/proposed only once.
    return Response.json({ content: calls <= 2 ? [{ type: 'tool_use', id: `call-${calls}`, name: scenario.tool,
      input: { number: '123', text: 'Are you available tomorrow?', follow_up_id: 'follow-up', admin_requested: scenario.requested, routine_message: scenario.routine } }]
      : [{ type: 'text', text: 'Reply yes to confirm.' }] })
  }
  try {
    await handleAdmin(db, '', 'Send this availability question', 'crm', { conversationKey: 'crm:admin', respond: async text => { replies.push(text) } })
    const actions = rows.filter(row => row.role === 'action')
    assert(actions.length === (scenario.executes ? 1 : 0), 'only explicit routine messages run, repeated calls are deduplicated')
    const pending = rows.at(-1)?.pending
    assert((pending?.length ?? 0) === (scenario.executes ? 0 : 1), 'all other actions get one proposal')
    if (!scenario.executes) assert((replies[0].match(/confirm/g) ?? []).length === 1, 'system asks exactly once despite model asking too')
  } finally {
    globalThis.fetch = originalFetch
    if (previousKey === undefined) Deno.env.delete('ANTHROPIC_API_KEY')
    else Deno.env.set('ANTHROPIC_API_KEY', previousKey)
  }
})
