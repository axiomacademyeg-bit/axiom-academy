import '../_shared/ops.ts'
// Admin removes a tutor: their materials links stop working, then the login is deleted.
// Sessions they had keep existing with no tutor (sessions.tutor_id ON DELETE SET NULL).
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: isAdmin } = await asUser.rpc('is_admin')
  if (isAdmin !== true) return json({ error: 'forbidden' }, 403)
  const { data: { user: me } } = await asUser.auth.getUser()
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { id } = await req.json().catch(() => ({}))
  if (typeof id !== 'string') return json({ error: 'id required' }, 400)
  if (id === me?.id) return json({ error: 'cannot_remove_self' }, 409)
  const { data: target } = await db.from('profiles').select('role').eq('id', id).maybeSingle()
  if (!target) return json({ error: 'not_found' }, 404)
  if (target.role !== 'tutor') return json({ error: 'only_tutors' }, 409)   // admins are demoted first, on purpose

  await db.from('share_links').delete().eq('tutor_id', id)
  const { error } = await db.auth.admin.deleteUser(id)
  if (error) return json({ error: error.message }, 500)
  return json({ ok: true })
})
