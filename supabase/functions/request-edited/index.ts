import '../_shared/ops.ts'
// A student changed the time (or length/subject) of a booking that is still waiting for approval.
// The admin hears about it, and so does the tutor if one is already attached. Nothing else changes here:
// the database already reopens the coordination for the admin when a thread exists.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from '../_shared/relay.ts'
import { sendSessionUpdate } from '../_shared/session-messaging.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''
const cairo = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)) + ' Cairo'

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
  const { data: s } = await db.from('sessions').select('id, ref, student_id, tutor_id, status, starts_at, duration, subject:subjects(title)').eq('id', session_id).eq('student_id', user.id).maybeSingle()
  if (!s || s.status !== 'requested') return json({ ok: true, skipped: true })
  const { data: st } = await db.from('profiles').select('full_name').eq('id', user.id).maybeSingle()
  const title = (s as any).subject?.title ?? 'session'
  const when = cairo(s.starts_at)
  await notifyAdmin(db, `✏️ *S-${s.ref}* · ${String(st?.full_name ?? 'The student').split(' ')[0]} edited a booking that is still waiting for approval: ${title}, now ${when}, ${s.duration} min.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`).catch(() => {})
  if (s.tutor_id) {
    const { data: t } = await db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle()
    const to = waNumber(t?.phone)
    const msg = `✏️ الطالب عدّل طلب حصة ${title} (S-${s.ref}). الميعاد المطلوب دلوقتي: ${when}. هنأكد لك بعد مراجعة الإدارة.`
    if (to) await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch(() => ({ id: null }))
  }
  return json({ ok: true })
})
