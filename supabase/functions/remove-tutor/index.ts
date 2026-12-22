import '../_shared/ops.ts'
// Admin removes a tutor: their materials links stop working, then the login is deleted.
// Upcoming confirmed classes start an automatic substitute search first (_shared/substitute.ts); past ones keep existing with no tutor (ON DELETE SET NULL).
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

  // Their upcoming confirmed classes look for a substitute automatically; classes still being arranged go back to the admin.
  const now = new Date().toISOString()
  const { data: upcoming } = await db.from('sessions').select('id, ref, status, admin_approval_status').eq('tutor_id', id).in('status', ['scheduled', 'requested']).gt('starts_at', now)
  const sub = await import('../_shared/substitute.ts')
  const pending: string[] = []
  for (const s of upcoming ?? []) {
    if (s.status === 'scheduled' && s.admin_approval_status === 'APPROVED') await sub.startSubstitute(db, s.id, 'tutor_removed').catch((e) => console.error('[remove-tutor] substitute', e))
    else pending.push(`S-${s.ref}`)
  }
  if (pending.length) {
    const { notifyAdmin } = await import('../_shared/relay.ts')
    await notifyAdmin(db, `🔁 مدرّس اتشال وكان عليه طلبات لسه بتتظبط: ${pending.join('، ')}. محتاجين مدرّس تاني ليهم.\nhttps://axiomacademyeg.com/admin/sessions`).catch(() => {})
  }
  await db.from('share_links').delete().eq('tutor_id', id)
  const { error } = await db.auth.admin.deleteUser(id)
  if (error) return json({ error: error.message }, 500)
  return json({ ok: true })
})
