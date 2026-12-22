import '../_shared/ops.ts'
import { notifySessionTutor } from '../_shared/session-tutor.ts'
import { assignSessionTutor } from '../_shared/sessions.ts'
// "Send to tutor": copy the session's files into a fresh Google Drive folder (neutral account),
// share it view-only by link, and WhatsApp the tutor from the neutral "Tutoring" number.
// Tutors never see the academy's name: Drive owner, sender name and message text are all neutral.
// Also handles { cleanup: true }: deletes folders older than 7 days (called on a schedule).
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''

async function driveToken() {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('GOOGLE_DRIVE_CLIENT_ID'), client_secret: env('GOOGLE_DRIVE_CLIENT_SECRET'), refresh_token: env('GOOGLE_DRIVE_REFRESH_TOKEN'), grant_type: 'refresh_token' }),
  })
  const d = await r.json()
  if (!d.access_token) throw new Error(`drive_auth: ${d.error ?? r.status}`)
  return d.access_token as string
}

async function drive(token: string, path: string, init: RequestInit = {}) {
  const r = await fetch(`https://www.googleapis.com/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } })
  if (!r.ok && r.status !== 404) throw new Error(`drive ${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`)
  return r.status === 204 || r.status === 404 ? null : r.json()
}


Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const url = env('SUPABASE_URL')
  const asUser = createClient(url, env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: isAdmin } = await asUser.rpc('is_admin')
  const body = await req.json().catch(() => ({}))
  const db = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'))

  // Scheduled cleanup (service role) or an admin: remove folders older than 7 days.
  if (body.cleanup) {
    const service = (req.headers.get('Authorization') ?? '') === `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`
    if (!service && isAdmin !== true) return json({ error: 'forbidden' }, 403)
    const { data: old } = await db.from('tutor_drive_folders').select('id, folder_id').is('deleted_at', null).lt('created_at', new Date(Date.now() - 7 * 864e5).toISOString())
    if (!old?.length) return json({ ok: true, deleted: 0 })
    const token = await driveToken()
    for (const f of old) {
      await drive(token, `drive/v3/files/${f.folder_id}`, { method: 'DELETE' })
      await db.from('tutor_drive_folders').update({ deleted_at: new Date().toISOString() }).eq('id', f.id)
    }
    return json({ ok: true, deleted: old.length })
  }

  if (isAdmin !== true) return json({ error: 'forbidden' }, 403)
  const { session_id, tutor_id } = body
  const lang = body.lang === 'ar' ? 'ar' : 'en'
  if (typeof session_id !== 'string' || typeof tutor_id !== 'string') return json({ error: 'session_id and tutor_id required' }, 400)

  // A new request starts negotiation and notifies the tutor. Zoom waits for explicit final approval.
  const { data: current } = await db.from('sessions').select('status').eq('id', session_id).maybeSingle()
  if (current?.status === 'requested') {
    const confirmed = await assignSessionTutor(db, session_id, { tutorId: tutor_id, lang })
    const n = (confirmed.ok ? confirmed.tutor_notification : null) ?? { ok: false, error: confirmed.error ?? 'notification_failed' }
    return json(n, n.ok ? 200 : n.error === 'not_found' ? 404 : 502)
  }
  const result = await notifySessionTutor(db, session_id, tutor_id, lang)
  if (result.ok || result.folder) await db.from('sessions').update({ tutor_id }).eq('id', session_id)
  return json(result, result.ok ? 200 : result.error === 'not_found' ? 404 : 502)
})
