type Dependencies = {
  env: (name: string) => string | undefined
  fetch: typeof fetch
}
const SENDER = 'Axiom Academy <customerservice@axiomacademyeg.com>'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
})

async function tokenMatches(provided: string, expected: string): Promise<boolean> {
  const hash = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  const [left, right] = await Promise.all([hash(provided), hash(expected)])
  return left.reduce((difference, byte, index) => difference | (byte ^ right[index]), 0) === 0
}

export function createHandler(deps: Dependencies): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const expected = deps.env('ICP_AGENT_GATEWAY_TOKEN') ?? ''
    const provided = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
    if (expected.length < 32 || !await tokenMatches(provided, expected)) return json({ error: 'Unauthorized' }, 401)
    const key = deps.env('RESEND_API_KEY') ?? ''
    const projectUrl = deps.env('SUPABASE_URL') ?? ''
    const serviceKey = deps.env('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    if (!key || !projectUrl || !serviceKey) return json({ error: 'Server configuration incomplete' }, 503)
    const path = new URL(request.url).pathname
    const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' }
    if (request.method === 'GET' && path.endsWith('/database-health')) {
      try {
        const result = await deps.fetch(`${projectUrl}/rest/v1/rpc/icp_agent_health`, {
          method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(15000),
        })
        if (!result.ok) return json({ error: 'Database health check failed' }, 502)
        return json(await result.json())
      } catch { return json({ error: 'Database health check unavailable' }, 502) }
    }
    if (request.method === 'POST' && path.endsWith('/prospects')) {
      try {
        const text = await request.text()
        if (text.length > 64000) return json({ error: 'Payload too large' }, 413)
        const body = JSON.parse(text)
        if (!body.prospect || typeof body.prospect !== 'object' || Array.isArray(body.prospect) ||
          !body.draft || typeof body.draft !== 'object' || Array.isArray(body.draft)) {
          return json({ error: 'Prospect and draft objects required' }, 400)
        }
        const result = await deps.fetch(`${projectUrl}/rest/v1/rpc/icp_upsert_prospect`, {
          method: 'POST', headers, body: JSON.stringify({ prospect: body.prospect, draft: body.draft }),
          signal: AbortSignal.timeout(15000),
        })
        if (!result.ok) return json({ error: 'ICP upsert rejected or unavailable' }, result.status < 500 ? 400 : 502)
        return json(await result.json())
      } catch { return json({ error: 'Invalid payload or ICP upsert unavailable' }, 400) }
    }
    if (request.method === 'GET' && path.endsWith('/health')) {
      try {
        const result = await deps.fetch('https://api.resend.com/domains', {
          headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000),
        })
        if (!result.ok) return json({ configured: true, sender: SENDER, domain_verified: null, provider_status: result.status })
        const data = await result.json()
        const domain = data.data?.find((item: { name: string; status: string }) => item.name === 'axiomacademyeg.com')
        return json({ configured: true, sender: SENDER, domain_verified: domain?.status === 'verified' })
      } catch {
        return json({ error: 'Provider health check unavailable' }, 502)
      }
    }
    if (request.method !== 'POST' || !path.endsWith('/send')) return json({ error: 'Not found' }, 404)
    let id: string
    try {
      const body = await request.json()
      if (typeof body.queue_id !== 'string' || !UUID.test(body.queue_id)) return json({ error: 'Valid queue_id required' }, 400)
      id = body.queue_id
    } catch { return json({ error: 'Invalid JSON' }, 400) }
    let queue: { id: string; recipient_email: string; subject: string; email_text: string; approved_at: string }
    try {
      const result = await deps.fetch(`${projectUrl}/rest/v1/rpc/icp_claim_outreach`, {
        method: 'POST', headers, body: JSON.stringify({ queue_id: id }), signal: AbortSignal.timeout(15000),
      })
      if (!result.ok) return json({ error: 'Queue claim failed' }, 502)
      const rows = await result.json()
      if (!Array.isArray(rows) || rows.length !== 1) return json({ error: 'Item is not approved, consented and available' }, 409)
      queue = rows[0]
    } catch {
      // A lost claim response may have changed the DB: do not attempt delivery.
      return json({ error: 'Claim outcome unknown; review queue before retrying' }, 502)
    }
    let state = 'uncertain'
    let messageId: string | null = null
    let error: string | null = 'Provider outcome unknown; manual review required'
    try {
      const result = await deps.fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
          'Idempotency-Key': `icp/${queue.id}/${queue.approved_at}` },
        body: JSON.stringify({ from: SENDER, to: [queue.recipient_email], subject: queue.subject, text: queue.email_text }),
        signal: AbortSignal.timeout(20000),
      })
      if (result.ok) {
        const data = await result.json()
        if (typeof data.id === 'string') { state = 'sent'; messageId = data.id; error = null }
      } else if (result.status >= 400 && result.status < 500) {
        state = 'failed'; error = `Provider rejected request (${result.status})`
      }
    } catch { /* Unknown delivery must never be automatically resent. */ }
    try {
      const saved = await deps.fetch(`${projectUrl}/rest/v1/icp_outreach_queue?id=eq.${id}&outreach_state=eq.sending`, {
        method: 'PATCH', headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({ outreach_state: state, provider_message_id: messageId, last_error: error }),
        signal: AbortSignal.timeout(15000),
      })
      const rows = saved.ok ? await saved.json() : []
      if (!Array.isArray(rows) || rows.length !== 1) {
        return json({ state, provider_message_id: messageId, persisted: false, error: 'Review queue; do not resend' }, 502)
      }
    } catch {
      return json({ state, provider_message_id: messageId, persisted: false, error: 'Review queue; do not resend' }, 502)
    }
    return json({ state, provider_message_id: messageId, persisted: true }, state === 'sent' ? 200 : 502)
  }
}
