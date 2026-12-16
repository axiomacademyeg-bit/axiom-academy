import { createHandler } from '../functions/icp-outreach/handler.ts'
const TOKEN = 'x'.repeat(48)
const ID = '11111111-1111-4111-8111-111111111111'
const env = (name: string) => ({ ICP_AGENT_GATEWAY_TOKEN: TOKEN, RESEND_API_KEY: 'provider-key',
  SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-key' } as Record<string, string>)[name]
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const request = (path = '/send', auth = true) => new Request(`https://test/icp-outreach${path}`, {
  method: path === '/health' ? 'GET' : 'POST',
  headers: { ...(auth ? { Authorization: `Bearer ${TOKEN}` } : {}), 'Content-Type': 'application/json' },
  ...(path === '/health' ? {} : { body: JSON.stringify({ queue_id: ID }) }),
})
function assert(value: unknown, message = 'Assertion failed'): asserts value { if (!value) throw Error(message) }
const queue = { id: ID, recipient_email: 'test@example.invalid', subject: 'Test', email_text: 'Draft', approved_at: '2026-11-05T10:00:00Z' }

Deno.test('ICP unauthorized requests make no external calls', async () => {
  const handler = createHandler({ env, fetch: (() => { throw Error('Unexpected call') }) as typeof fetch })
  assert((await handler(request('/send', false))).status === 401)
})
Deno.test('ICP health verifies domain without sending email', async () => {
  const handler = createHandler({ env, fetch: ((url: string) => {
    assert(url.endsWith('/domains'))
    return Promise.resolve(response({ data: [{ name: 'axiomacademyeg.com', status: 'verified' }] }))
  }) as typeof fetch })
  const result = await handler(request('/health'))
  assert((await result.json()).domain_verified)
})
Deno.test('ICP cannot send unapproved or already claimed item', async () => {
  let calls = 0
  const handler = createHandler({ env, fetch: (() => { calls++; return Promise.resolve(response([])) }) as typeof fetch })
  assert((await handler(request())).status === 409)
  assert(calls === 1)
})
Deno.test('ICP sends approved stored payload with stable idempotency and persists result', async () => {
  let calls = 0
  const handler = createHandler({ env, fetch: ((url: string, options: RequestInit) => {
    calls++
    if (url.includes('/rpc/')) return Promise.resolve(response([queue]))
    if (url === 'https://api.resend.com/emails') {
      const body = JSON.parse(options.body as string)
      assert(body.to[0] === queue.recipient_email)
      assert(body.text === queue.email_text)
      assert((options.headers as Record<string,string>)['Idempotency-Key'] === `icp/${ID}/${queue.approved_at}`)
      return Promise.resolve(response({ id: 'email-id' }))
    }
    assert(JSON.parse(options.body as string).outreach_state === 'sent')
    return Promise.resolve(response([{ id: ID }]))
  }) as typeof fetch })
  const result = await handler(request())
  assert(result.status === 200)
  assert((await result.json()).persisted === true)
  assert(calls === 3)
})
Deno.test('ICP network uncertainty is persisted and never retried', async () => {
  let sends = 0
  const handler = createHandler({ env, fetch: ((url: string, options: RequestInit) => {
    if (url.includes('/rpc/')) return Promise.resolve(response([queue]))
    if (url === 'https://api.resend.com/emails') { sends++; throw Error('Timeout') }
    assert(JSON.parse(options.body as string).outreach_state === 'uncertain')
    return Promise.resolve(response([{ id: ID }]))
  }) as typeof fetch })
  assert((await handler(request())).status === 502)
  assert(sends === 1)
})
Deno.test('ICP accepted email stays sent when persistence fails', async () => {
  let sends = 0
  const handler = createHandler({ env, fetch: ((url: string) => {
    if (url.includes('/rpc/')) return Promise.resolve(response([queue]))
    if (url === 'https://api.resend.com/emails') { sends++; return Promise.resolve(response({ id: 'email-id' })) }
    return Promise.resolve(response({}, 500))
  }) as typeof fetch })
  const result = await (await handler(request())).json()
  assert(result.state === 'sent' && result.persisted === false)
  assert(sends === 1)
})

Deno.test('ICP database health executes only fixed role-health RPC', async () => {
  const handler = createHandler({ env, fetch: ((url: string) => {
    assert(url.endsWith('/rpc/icp_agent_health'))
    return Promise.resolve(response({ role: 'icp_agent', can_login: false, can_read_website_leads: false, can_read_icp: true }))
  }) as typeof fetch })
  const result = await handler(new Request('https://test/icp-outreach/database-health', {
    headers: { Authorization: `Bearer ${TOKEN}` },
  }))
  assert((await result.json()).can_login === false)
})
Deno.test('ICP prospects route forwards only the fixed ICP RPC inputs', async () => {
  const handler = createHandler({ env, fetch: ((url: string, options: RequestInit) => {
    assert(url.endsWith('/rpc/icp_upsert_prospect'))
    const body = JSON.parse(options.body as string)
    assert(body.prospect.full_name === 'Synthetic student')
    assert(body.arbitrary_rpc === undefined)
    return Promise.resolve(response({ id: ID, queue_id: ID, outreach_state: 'queued' }))
  }) as typeof fetch })
  const result = await handler(new Request('https://test/icp-outreach/prospects', {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ prospect: { full_name: 'Synthetic student' }, draft: {}, arbitrary_rpc: 'website_table' }),
  }))
  assert(result.status === 200)
})
