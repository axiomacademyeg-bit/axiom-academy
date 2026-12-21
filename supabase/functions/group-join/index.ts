// Group sessions: a friend opens the invite link, signs in, and takes a seat in the SAME session.
//   info → what the invite is for (subject, time, seats left). Signed-in students only.
//   join → takes a seat through join_group_session (locks the session row, so two people can't take the last seat).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { pushUser } from '../_shared/push.ts'
import { notifyAdmin } from '../_shared/relay.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''
const first = (n: string | null | undefined) => String(n ?? '').trim().split(/\s+/)[0] || ''

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const url = env('SUPABASE_URL')
  const asUser = createClient(url, env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const db = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'))
  const body = await req.json().catch(() => ({})) as { action?: string; code?: string }
  const code = String(body.code ?? '').trim()
  if (!/^[a-z0-9]{10,16}$/.test(code)) return json({ error: 'not_found' }, 404)

  const { data: me } = await db.from('profiles').select('role, full_name').eq('id', user.id).maybeSingle()
  const { data: s } = await db.from('sessions').select('id, student_id, subject_id, starts_at, duration, status, group_size, is_group').eq('invite_code', code).eq('is_group', true).maybeSingle()
  if (!s) return json({ error: 'not_found' }, 404)
  const [{ data: subject }, { data: organizer }, { count }, { data: mine }] = await Promise.all([
    s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('profiles').select('full_name').eq('id', s.student_id).maybeSingle(),
    db.from('session_participants').select('student_id', { count: 'exact', head: true }).eq('session_id', s.id),
    db.from('session_participants').select('student_id').eq('session_id', s.id).eq('student_id', user.id).maybeSingle(),
  ])
  const taken = count ?? 1
  const closed = !['requested', 'scheduled'].includes(String(s.status)) || Date.parse(s.starts_at) - 12 * 3600e3 < Date.now()
  const info = {
    subject: subject?.title ?? null, starts_at: s.starts_at, duration: s.duration, organizer: first(organizer?.full_name),
    seats: s.group_size, taken, left: Math.max(0, (s.group_size ?? 0) - taken), closed, joined: Boolean(mine), is_organizer: s.student_id === user.id,
  }
  if (body.action !== 'join') return json({ ok: true, info })

  if (me?.role !== 'student') return json({ error: 'students_only', info }, 403)
  const r = await db.rpc('join_group_session', { p_code: code, p_student: user.id })
  const res = (r.data ?? {}) as { ok?: boolean; error?: string; already?: boolean; joined?: number; size?: number }
  if (r.error || !res.ok) return json({ error: res.error ?? 'failed', info }, res.error === 'full' || res.error === 'closed' ? 409 : 500)
  if (!res.already) {
    const label = `${info.subject ?? 'your session'}`
    await pushUser(db, s.student_id, { url: '/dashboard/sessions', en: { title: 'A friend joined your group', body: `${first(me.full_name) || 'A friend'} took a seat (${res.joined}/${res.size}) in ${label}.` }, ar: { title: 'صاحبك انضم للجروب', body: `${first(me.full_name) || 'صديق'} حجز مكان (${res.joined}/${res.size}) في ${label}.` } }).catch(() => 0)
    await notifyAdmin(db, `👥 Group session: ${first(me.full_name) || 'a student'} joined ${first(organizer?.full_name)}'s ${label} (${res.joined}/${res.size}).`).catch(() => {})
  }
  return json({ ok: true, already: Boolean(res.already), info: { ...info, taken: res.joined ?? taken, joined: true } })
})
