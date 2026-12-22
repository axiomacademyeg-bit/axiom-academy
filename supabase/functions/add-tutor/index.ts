import '../_shared/ops.ts'
// Admin adds a tutor directly: creates the login (no sign-up needed) and fills name, WhatsApp, timezone.
// If the email already has an account (e.g. a student), that person is promoted to tutor instead.
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

export async function handleRequest(req: Request) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: isAdmin } = await asUser.rpc('is_admin')
  if (isAdmin !== true) return json({ error: 'forbidden' }, 403)
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const body = await req.json().catch(() => ({}))
  const email = String(body.email ?? '').trim().toLowerCase()
  const fullName = String(body.full_name ?? '').trim().slice(0, 120)
  const rawPhone = String(body.phone ?? '').trim().slice(0, 40)
  const phoneDigits = rawPhone.replace(/\D/g, '').replace(/^00/, '')
  const phone = phoneDigits ? `+${phoneDigits}` : null
  const timezone = String(body.timezone ?? '').trim() || null
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'invalid_email' }, 400)
  if (!email && !phone) return json({ error: 'contact_required' }, 400)
  if (rawPhone && (!phone || !/^[1-9]\d{7,14}$/.test(phoneDigits))) return json({ error: 'invalid_phone' }, 400)
  if (!fullName) return json({ error: 'name_required' }, 400)
  if (timezone) { try { new Intl.DateTimeFormat('en', { timeZone: timezone }) } catch { return json({ error: 'invalid_timezone' }, 400) } }

  // Existing account with this email → promote; otherwise create a confirmed login.
  const lookup = db.from('profiles').select('id, role')
  const { data: found, error: lookupError } = email
    ? await lookup.eq('email', email).maybeSingle()
    : await lookup.in('phone', [...new Set([rawPhone, phone!, phoneDigits])]).maybeSingle()
  if (lookupError) return json({ error: 'contact_lookup_failed' }, 500)
  let existing = found
  let promoted = false
  if (!existing) {
    const { data: created, error } = await db.auth.admin.createUser({ ...(email ? { email, email_confirm: true } : { phone: phone!, phone_confirm: true }), user_metadata: { full_name: fullName } })
    if (error || !created.user) return json({ error: error?.message ?? 'create_failed' }, 500)
    existing = { id: created.user.id, role: 'student' }
  } else {
    promoted = existing.role === 'student'
  }
  if (existing.role === 'admin') return json({ error: 'already_admin' }, 409)

  const { error: upErr } = await db.from('profiles')
    .update({ role: 'tutor', full_name: fullName, ...(phone ? { phone } : {}), ...(timezone ? { timezone } : {}) })
    .eq('id', existing.id)
  if (upErr) return json({ error: upErr.message }, 500)

  // A pending invite for the same email is now fulfilled.
  if (email) await db.from('staff_invites').update({ accepted_at: new Date().toISOString() }).eq('email', email).is('accepted_at', null)

  return json({ ok: true, id: existing.id, promoted })
}

if (import.meta.main) Deno.serve(handleRequest)
