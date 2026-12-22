// Ops error capture. Importing this file (first line of every function's index.ts) wraps Deno.serve so that
// any thrown error or 5xx response is written to public.ops_errors; the media worker reads that table every
// 5 minutes and alerts the admins directly. opsError() records a failure that the code caught itself.
// deno-lint-ignore-file no-explicit-any

export async function opsError(source: string, e: unknown, detail?: string) {
  console.error(`[${source}]`, e)
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return
  const err = e as { message?: string; stack?: string } | null
  try {
    await fetch(`${url}/rest/v1/ops_errors`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ source: source.slice(0, 120), message: String(err?.message ?? e).slice(0, 500), detail: (detail ?? err?.stack ?? '').slice(0, 2000) || null }),
    })
  } catch { /* never let reporting break the caller */ }
}

const fnName = (req: Request) => new URL(req.url).pathname.split('/').filter((p) => p && p !== 'functions' && p !== 'v1')[0] ?? 'function'

type Handler = (req: Request, info: any) => Response | Promise<Response>
function guard(h: Handler): Handler {
  return async (req, info) => {
    try {
      const res = await h(req, info)
      if (res.status >= 500) await opsError(fnName(req), `HTTP ${res.status}`, `${req.method} ${new URL(req.url).pathname}`)
      return res
    } catch (e) {
      await opsError(fnName(req), e)
      return new Response(JSON.stringify({ error: 'internal' }), { status: 500, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } })
    }
  }
}

const D = Deno as any
if (!D.__opsGuarded) {
  try {
    const serve = D.serve.bind(Deno)
    D.serve = (a: any, b?: any) => {
      if (typeof a === 'function') return serve(guard(a))
      if (typeof b === 'function') return serve(a, guard(b))
      if (a && typeof a.handler === 'function') return serve({ ...a, handler: guard(a.handler) })
      return serve(a, b)
    }
    D.__opsGuarded = true
  } catch { /* runtime refused the patch: functions still run, just unguarded */ }
}
