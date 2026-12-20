// Runs one real edge function with every outside service replaced by a recorder.
const real = globalThis.fetch; let n = 0
globalThis.fetch = (async (i: any, o: any) => {
  const url = String(i?.url ?? i)
  if (url.startsWith('http://127.0.0.1:54321')) return real(i, o)
  const body = typeof o?.body === 'string' ? o.body : ''
  if (url.includes('generativelanguage')) {
    const said = JSON.parse(body).contents?.[0]?.parts?.map((p: any) => p.text ?? '').join(' ') ?? ''
    const out = { verdict: /solve my assignment/i.test(said) ? 'hold' : 'clean', redacted: '', reason: /solve my assignment/i.test(said) ? 'asks for graded work' : '', needs_reply: !/thanks/i.test(said) }
    const text = body.includes('responseSchema') || body.includes('responseJsonSchema') ? JSON.stringify(out) : 'What is the difference between the two formulas?'
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] })
  }
  Deno.writeTextFileSync(Deno.env.get('OUT')!, JSON.stringify({ url: url.slice(0, 80), body: body.slice(0, 700) }) + '\n', { append: true })
  if (url.includes('zoom.us/oauth')) return Response.json({ access_token: 'x' })
  if (url.includes('api.zoom.us')) { let ok = false; try { ok = Deno.readTextFileSync(Deno.env.get('LAB') + '/zoom_ok') === '1' } catch { /* off */ } return ok ? Response.json({ id: 900000000 + ++n, join_url: 'https://zoom.us/j/9', password: '1' }) : Response.json({ message: 'down' }, { status: 500 }) }
  return url.includes('graph.facebook.com') ? Response.json({ messages: [{ id: `wamid.${Deno.env.get('FN')}.${++n}.${Date.now()}` }] }) : Response.json({})
}) as typeof fetch
await import(Deno.env.get('SRC')!)
