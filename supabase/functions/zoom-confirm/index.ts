import '../_shared/ops.ts'
// Legacy CRM endpoint: assign the tutor and start negotiation. Final approval is a separate action.
// Called by the admin's "Confirm" button. Only admins may call it; Zoom/Resend keys never leave the server.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { assignSessionTutor } from '../_shared/sessions.ts'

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
  // Caller's own identity → must be an admin (role is read from profiles server-side).
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: isAdmin } = await asUser.rpc('is_admin')
  if (isAdmin !== true) return json({ error: 'forbidden' }, 403)
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { session_id, tutor_id, tutor_ids, sla_override, notes, lang } = await req.json().catch(() => ({}))
  if (typeof session_id !== 'string') return json({ error: 'session_id required' }, 400)
  const r = await assignSessionTutor(db, session_id, {
    tutorId: tutor_id,
    tutorIds: Array.isArray(tutor_ids) ? tutor_ids : undefined,
    slaOverride: ['15m', '30m', '2h'].includes(sla_override) ? sla_override : null,
    notes,
    lang: lang === 'en' ? 'en' : 'ar',
  })
  return json(r, r.ok ? 200 : r.error === 'not_found' ? 404 : 500)
})
