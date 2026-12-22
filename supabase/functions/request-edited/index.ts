import '../_shared/ops.ts'
// A student changed the time (or length/subject) of a booking that is still waiting for approval.
// The admin hears about it, and so does the tutor if one is already attached. Nothing else changes here:
// the database already reopens the coordination for the admin when a thread exists.
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const url = env('SUPABASE_URL')
  const asUser = createClient(url, env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const { session_id } = await req.json().catch(() => ({})) as { session_id?: string }
  if (!session_id) return json({ error: 'bad_request' }, 400)
  const db = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'))
  const r = await (await import('../_shared/session-intake.ts')).requestEdited(db, session_id, user.id)
  if (r === 'skipped') return json({ ok: true, skipped: true })
  return json({ ok: true })
})
