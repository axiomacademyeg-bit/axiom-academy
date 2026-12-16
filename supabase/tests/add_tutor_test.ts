import { handleRequest } from '../functions/add-tutor/index.ts'

function assert(value: unknown, message: string) { if (!value) throw new Error(message) }

for (const scenario of ['phone only', 'email', 'existing phone', 'missing contact', 'bad phone', 'bad email', 'not admin'] as const) {
  Deno.test(`Add tutor: ${scenario}`, async () => {
    const keys = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']
    const previous = keys.map(key => Deno.env.get(key))
    keys.forEach(key => Deno.env.set(key, key === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'test-only'))
    const originalFetch = globalThis.fetch
    let created = 0
    let updated = 0
    let inviteUpdates = 0
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname === '/rest/v1/rpc/is_admin') return Response.json(scenario !== 'not admin')
      if (url.pathname === '/rest/v1/profiles' && (!init?.method || init.method === 'GET')) {
        if (scenario === 'phone only' || scenario === 'existing phone') assert(url.searchParams.has('phone'), 'phone lookup used without email')
        return Response.json(scenario === 'existing phone' ? { id: 'existing-id', role: 'tutor' } : null)
      }
      if (url.pathname === '/auth/v1/admin/users') {
        created++
        const body = JSON.parse(String(init?.body))
        if (scenario === 'phone only') {
          assert(body.phone === '+201012345678' && body.phone_confirm === true, 'normalized phone identity')
          assert(!('email' in body), 'no invented email address')
        } else assert(body.email === 'tutor@example.com' && body.email_confirm === true, 'email creation preserved')
        return Response.json({ id: 'new-id', email: body.email ?? '', phone: body.phone ?? '' })
      }
      if (url.pathname === '/rest/v1/profiles' && init?.method === 'PATCH') {
        updated++
        const body = JSON.parse(String(init.body))
        assert(body.role === 'tutor' && body.full_name === 'Test Tutor', 'profile ready for assignments')
        if (scenario !== 'email') assert(body.phone === '+201012345678', 'WhatsApp number saved')
        return new Response(null, { status: 204 })
      }
      if (url.pathname === '/rest/v1/staff_invites') { inviteUpdates++; return new Response(null, { status: 204 }) }
      throw new Error(`Unexpected external request: ${url}`)
    }
    const body = { full_name: 'Test Tutor', email: scenario === 'email' ? 'TUTOR@example.com' : scenario === 'bad email' ? 'invalid' : '', phone: scenario === 'missing contact' || scenario === 'email' ? '' : scenario === 'bad phone' ? '+20 1' : '+20 1012345678', timezone: 'Africa/Cairo' }
    try {
      const response = await handleRequest(new Request('https://test/add-tutor', { method: 'POST', headers: { Authorization: 'Bearer admin', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
      const succeeds = ['phone only', 'email', 'existing phone'].includes(scenario)
      assert(response.status === (succeeds ? 200 : scenario === 'not admin' ? 403 : 400), `correct status, received ${response.status}`)
      assert(created === (scenario === 'phone only' || scenario === 'email' ? 1 : 0), 'existing phone reused; invalid/nonadmin requests never create users')
      assert(updated === (succeeds ? 1 : 0), 'only successful requests update profiles')
      assert(inviteUpdates === (scenario === 'email' ? 1 : 0), 'phone-only tutor does not touch email invites')
    } finally {
      globalThis.fetch = originalFetch
      keys.forEach((key, index) => previous[index] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[index]!))
    }
  })
}
