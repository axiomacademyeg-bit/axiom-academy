// The tutor dashboard's only door to the data. Tutors have no direct table access (migration 084): everything here is
// limited to sessions offered or assigned to the caller, without price, payment or the student's contact details.
//   enter          → spend a one-time WhatsApp link (no sign-in needed)
//   list           → my sessions, their state and their materials
//   file           → stream one material of one of my sessions
//   respond        → accept / propose / decline, through the same negotiation engine WhatsApp uses
//   request_change → ask the admin to move a confirmed session (nothing reopens on its own)
//   link           → admin only: a fresh sign-in link for a tutor
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { claimTutorSlot, coordinationMaintenance } from '../_shared/session-coordination.ts'
import { hardFilter, notifyAdmin } from '../_shared/relay.ts'
import { hasAdminApproval } from '../_shared/session-approval.ts'
import { tutorJoinUrl } from '../_shared/zoom-links.ts'
import { redeemTutorLink, tutorLink } from '../_shared/tutor-access.ts'
import { overlaps, tutorState } from '../_shared/tutor-view.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''
const clean = (t: string | null | undefined) => hardFilter(String(t ?? '')).text.trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FILE = 'id, subject_id, student_id, session_id, original_name, storage_path, mime_type, size, uploaded_at'

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
const background = (work: Promise<unknown>) => {
  const safe = work.catch((e) => console.error('[tutor] background', e))
  ;(globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(safe)
}

async function mySessions(db: SupabaseClient, me: string) {
  const { data, error } = await db.from('sessions').select('*').or(`tutor_id.eq.${me},candidate_tutor_ids.cs.{${me}}`)
    .eq('is_test', false).gte('starts_at', new Date(Date.now() - 90 * 864e5).toISOString()).order('starts_at').limit(300)
  if (error) throw new Error(error.message)
  return (data ?? []) as Row[]
}

/** Files attached to the session, plus the rest of that subject's library. */
async function materials(db: SupabaseClient, sessions: Row[]) {
  const ids = sessions.map((s) => s.id), subjects = [...new Set(sessions.map((s) => s.subject_id).filter(Boolean))]
  if (!ids.length) return new Map<string, Row[]>()
  const [own, links, bySubject] = await Promise.all([
    db.from('files').select(FILE).in('session_id', ids),
    db.from('session_files').select('session_id, file_id').in('session_id', ids),
    subjects.length ? db.from('files').select(FILE).in('subject_id', subjects).order('uploaded_at', { ascending: false }).limit(1000) : Promise.resolve({ data: [] }),
  ])
  const linked = (links.data ?? []).map((l) => l.file_id)
  const { data: reused } = linked.length ? await db.from('files').select(FILE).in('id', linked) : { data: [] }
  return new Map(sessions.map((s) => {
    const attached = [...(own.data ?? []).filter((f) => f.session_id === s.id), ...(reused ?? []).filter((f) => (links.data ?? []).some((l) => l.session_id === s.id && l.file_id === f.id))]
    const rest = s.subject_id ? ((bySubject.data ?? []) as Row[]).filter((f) => f.subject_id === s.subject_id && f.student_id === s.student_id) : []
    const all = new Map<string, Row>()
    for (const f of attached as Row[]) all.set(f.id, { ...f, attached: true })
    for (const f of rest) if (!all.has(f.id)) all.set(f.id, { ...f, attached: false })
    return [s.id, [...all.values()]]
  }))
}

async function list(db: SupabaseClient, me: string) {
  const sessions = await mySessions(db, me)
  const ids = sessions.map((s) => s.id)
  if (!ids.length) return []
  const [threads, events, students, subjects, files] = await Promise.all([
    db.from('session_coordination').select('session_id, tutor_id, student_id, proposed_at, expected_party, revision, state, student_consented').in('session_id', ids),
    db.from('session_coordination_events').select('id, session_id, kind, actor').in('session_id', ids).neq('kind', 'reply').order('id', { ascending: false }).limit(1000),
    db.from('profiles').select('id, full_name').in('id', [...new Set(sessions.map((s) => s.student_id))]),
    db.from('subjects').select('id, title, course_code').in('id', [...new Set(sessions.map((s) => s.subject_id).filter(Boolean))]),
    materials(db, sessions),
  ])
  const now = Date.now()
  return sessions.map((s) => {
    const c = (threads.data ?? []).find((t) => t.session_id === s.id) ?? null
    const last = (events.data ?? []).find((e) => e.session_id === s.id) ?? null
    const subject = (subjects.data ?? []).find((x) => x.id === s.subject_id)
    const state = tutorState(s, c, last?.kind ?? null, now)
    const live = state === 'confirmed' && hasAdminApproval(s) && (s.links_dispatched_at || Date.parse(s.starts_at) - now < 10 * 60000)
    return {
      id: s.id, code: s.ref ? `S-${s.ref}` : null, state,
      student: clean((students.data ?? []).find((p) => p.id === s.student_id)?.full_name?.split(' ')[0]) || 'Student',
      subject: clean(subject?.title) || null, course_code: subject?.course_code ?? null,
      // While a time is being agreed the live proposal is the one that matters, not the original request.
      at: c && ['open', 'agreed', 'applying'].includes(c.state) ? c.proposed_at : s.starts_at,
      duration: s.duration, note: clean(s.request_note) || null,
      revision: c?.revision ?? null, respond_by: state === 'respond' ? s.offer_expires_at : null,
      by_student: last?.kind === 'propose' && last.actor === s.student_id,
      can_suggest: c?.tutor_id === me,
      join_url: live ? tutorJoinUrl(s) : null,
      notes: state === 'past' || state === 'confirmed' ? (clean(s.notes) || null) : null,
      has_notes: Boolean(String(s.notes ?? '').trim()),
      files: (files.get(s.id) ?? []).map((f) => ({ id: f.id, name: clean(f.original_name) || 'Material', size: f.size, attached: f.attached })),
    }
  })
}

async function driveToken() {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('GOOGLE_DRIVE_CLIENT_ID'), client_secret: env('GOOGLE_DRIVE_CLIENT_SECRET'), refresh_token: env('GOOGLE_DRIVE_REFRESH_TOKEN'), grant_type: 'refresh_token' }),
  })
  const d = await r.json()
  if (!d.access_token) throw new Error('drive_auth')
  return d.access_token as string
}

async function file(db: SupabaseClient, me: string, sessionId: string, fileId: string) {
  const session = (await mySessions(db, me)).find((s) => s.id === sessionId)
  const f = session ? (await materials(db, [session])).get(session.id)?.find((x) => x.id === fileId) : null
  if (!f) return json({ error: 'not_found' }, 404)
  const headers = { ...CORS, 'Content-Type': f.mime_type || 'application/octet-stream', 'Content-Disposition': 'attachment' }
  if (f.storage_path.startsWith('drive:')) {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${f.storage_path.slice(6)}?alt=media`, { headers: { Authorization: `Bearer ${await driveToken()}` } })
    return r.ok && r.body ? new Response(r.body, { headers }) : json({ error: 'download_failed' }, 502)
  }
  const { data: blob } = await db.storage.from('student-materials').download(f.storage_path)
  return blob ? new Response(blob, { headers }) : json({ error: 'download_failed' }, 502)
}

async function respond(db: SupabaseClient, me: string, body: Row) {
  const { session_id, revision, decision, at } = body
  const session = (await mySessions(db, me)).find((s) => s.id === session_id)
  if (!session || !Number.isInteger(revision)) return json({ error: 'not_found' }, 404)
  if (decision === 'accept') {
    const { data: last } = await db.from('session_coordination_events').select('kind').eq('session_id', session_id).neq('kind', 'reply').order('id', { ascending: false }).limit(1).maybeSingle()
    const { data: c } = await db.from('session_coordination').select('*').eq('session_id', session_id).maybeSingle()
    if (tutorState(session, c, last?.kind ?? null) === 'suggest') return json({ error: 'student_declined' }, 409)
    const r = await claimTutorSlot(db, session_id, me, revision)
    if (!r.ok) return json({ error: r.error }, 409)
  } else if (decision === 'propose') {
    const ms = Date.parse(String(at))
    if (!Number.isFinite(ms)) return json({ error: 'invalid_time' }, 400)
    const { data: booked } = await db.from('sessions').select('starts_at, duration').eq('tutor_id', me).eq('status', 'scheduled').neq('id', session_id)
      .gte('starts_at', new Date(ms - 864e5).toISOString()).lte('starts_at', new Date(ms + 864e5).toISOString())
    if ((booked ?? []).some((b) => overlaps(ms, session.duration, Date.parse(b.starts_at), b.duration))) return json({ error: 'you_are_busy' }, 409)
    const { data, error } = await db.rpc('coordinate_session', { p_session: session_id, p_actor: me, p_revision: revision, p_action: 'propose', p_at: new Date(ms).toISOString() })
    if (error || !data?.ok) return json({ error: data?.error ?? 'unavailable' }, 409)
  } else if (decision === 'decline') {
    const { data, error } = await db.rpc('coordinate_session', { p_session: session_id, p_actor: me, p_revision: revision, p_action: 'reject', p_at: null })
    if (error || !data?.ok) return json({ error: data?.error ?? 'unavailable' }, 409)
    if (data.action !== 'race_declined') {
      // Nobody else holds this offer: it goes back to the admin to reassign.
      await db.from('session_coordination').update({ state: 'needs_admin', updated_at: new Date().toISOString() }).eq('session_id', session_id).eq('revision', revision).eq('state', 'open')
      await db.from('sessions').update({ schedule_state: 'needs_admin' }).eq('id', session_id)
      const { data: t } = await db.from('profiles').select('full_name').eq('id', me).maybeSingle()
      background(notifyAdmin(db, `🙅 *S-${session.ref}* — ${t?.full_name ?? 'المدرّس'} اعتذر عن الحصة من الداشبورد. اختار مدرّس تاني:\nhttps://axiomacademyeg.com/admin/sessions?open=${session_id}`))
    }
  } else return json({ error: 'invalid_decision' }, 400)
  background(coordinationMaintenance(db))          // tell the other side now; the minute cron is the safety net
  return json({ ok: true })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const body: Row = await req.json().catch(() => ({}))
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    if (body.action === 'enter') {
      const token_hash = await redeemTutorLink(db, body.token)
      return token_hash ? json({ token_hash }) : json({ error: 'link_invalid' }, 410)
    }
    const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: { user } } = await asUser.auth.getUser()
    if (!user) return json({ error: 'unauthorized' }, 401)
    const { data: me } = await db.from('profiles').select('role, full_name').eq('id', user.id).maybeSingle()

    if (body.action === 'link') {
      if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403)
      const { data: t } = UUID.test(String(body.tutor_id)) ? await db.from('profiles').select('id').eq('id', body.tutor_id).eq('role', 'tutor').maybeSingle() : { data: null }
      return t ? json({ url: await tutorLink(db, t.id) }) : json({ error: 'not_found' }, 404)
    }
    if (me?.role !== 'tutor') return json({ error: 'forbidden' }, 403)
    if (body.action === 'list') return json({ sessions: await list(db, user.id) })
    if (body.session_id && !UUID.test(String(body.session_id))) return json({ error: 'not_found' }, 404)
    if (body.action === 'file') return await file(db, user.id, body.session_id, body.file_id)
    if (body.action === 'respond') return await respond(db, user.id, body)
    if (body.action === 'request_change') {
      const s = (await mySessions(db, user.id)).find((x) => x.id === body.session_id && x.tutor_id === user.id && x.status === 'scheduled')
      const text = String(body.text ?? '').trim().slice(0, 300)
      if (!s || !text) return json({ error: 'not_found' }, 404)
      await notifyAdmin(db, `🔁 *S-${s.ref}* · ${me.full_name ?? 'المدرّس'} طلب تغيير ميعاد حصة مؤكدة:\n"${text}"\nالحصة لسه زي ما هي لحد ما تغيّرها:\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`)
      return json({ ok: true })
    }
    return json({ error: 'unknown_action' }, 400)
  } catch (e) {
    console.error('[tutor]', e)
    return json({ error: 'server' }, 500)
  }
})
