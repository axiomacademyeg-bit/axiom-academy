import '../_shared/ops.ts'
// Academic support chat, the only door to support_threads / support_messages. Signed-in students, tutors and admins.
//   list, thread, upload, send, file, report      → everyone, limited to their own chats
//   done, need_session                            → tutor
//   review, set_status, transfer, counts          → admin
// A student never sees the tutor's name, a tutor sees the student's first name only, and nobody sees a held message but its writer and admins.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { hardFilter, notifyAdmin } from '../_shared/relay.ts'
import { addMessage, AUDIO_EXT, BUCKET, deliver, FILE_EXT, kindOf, MAX_BYTES, processMessage, type Sender } from '../_shared/support.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clean = (t: string | null | undefined) => hardFilter(String(t ?? '')).text.trim()
const background = (work: Promise<unknown>) => {
  const safe = work.catch((e) => console.error('[support] background', e))
  ;(globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(safe)
}
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>
type Me = { id: string; role: Sender }

const visible = (me: Me, m: Row) => me.role === 'admin' || m.status === 'delivered' || m.sender === me.role
const showMessage = (me: Me, m: Row) => ({
  id: m.id, from: m.sender === 'admin' ? 'team' : m.sender, mine: m.sender === me.role, kind: m.kind,
  // The writer sees their own words; the other side sees the checked version.
  body: m.sender === me.role || me.role === 'admin' ? (m.kind === 'voice' ? m.transcript ?? m.body : m.original) : m.body,
  file_name: m.file_name ? (m.sender === me.role || me.role === 'admin' ? m.file_name : clean(m.file_name) || 'File') : null, size: m.size,
  status: m.status, at: m.delivered_at ?? m.created_at,
  ...(me.role === 'admin' ? { reason: m.reason, delivered_body: m.status === 'delivered' && m.kind !== 'voice' && m.body !== m.original ? m.body : null } : {}),
})

async function threadsFor(db: SupabaseClient, me: Me): Promise<Row[]> {
  if (me.role !== 'admin') {
    await db.rpc('support_open_threads', { p_user: me.id })
    if (me.role === 'student') await db.from('support_threads').insert({ student_id: me.id, tutor_id: null }).then(() => {}, () => {})   // unique: one per student
  }
  let q = db.from('support_threads').select('*').order('last_at', { ascending: false }).limit(500)
  if (me.role !== 'admin') q = q.eq(me.role === 'tutor' ? 'tutor_id' : 'student_id', me.id)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return data ?? []
}

async function list(db: SupabaseClient, me: Me) {
  const threads = await threadsFor(db, me)
  if (!threads.length) return { threads: [] }
  const ids = threads.map((t) => t.id), month = new Date(Date.now() - 30 * 864e5).toISOString()
  const [{ data: msgs }, { data: people }, { data: sessions }] = await Promise.all([
    db.from('support_messages').select('thread_id, sender, kind, body, original, transcript, file_name, status, created_at, delivered_at, needs_reply, answer_secs').in('thread_id', ids).order('created_at', { ascending: false }).limit(3000),
    db.from('profiles').select('id, full_name').in('id', [...new Set(threads.flatMap((t) => [t.student_id, t.tutor_id]).filter(Boolean))]),
    db.from('sessions').select('student_id, tutor_id, subject_id').in('student_id', [...new Set(threads.map((t) => t.student_id))]).not('tutor_id', 'is', null).not('subject_id', 'is', null).order('starts_at', { ascending: false }).limit(2000),
  ])
  const { data: subjects } = await db.from('subjects').select('id, title').in('id', [...new Set((sessions ?? []).map((s) => s.subject_id))])
  const name = (id: string | null) => (people ?? []).find((p) => p.id === id)?.full_name ?? null
  const out = threads.map((t) => {
    const all = (msgs ?? []).filter((m) => m.thread_id === t.id && visible(me, m))
    const titles = [...new Set((sessions ?? []).filter((s) => s.student_id === t.student_id && s.tutor_id === t.tutor_id).map((s) => (subjects ?? []).find((x) => x.id === s.subject_id)?.title).filter(Boolean))]
    const readAt = me.role === 'student' ? t.student_read_at : me.role === 'tutor' ? t.tutor_read_at : null
    const last = all[0]
    return {
      id: t.id, status: t.status, team: !t.tutor_id, subject: titles.slice(0, 3).map((x) => me.role === 'tutor' ? clean(x as string) : x).join(' · ') || null,
      student: me.role === 'student' ? null : me.role === 'tutor' ? clean(name(t.student_id)?.split(' ')[0]) || 'Student' : name(t.student_id),
      tutor: me.role === 'admin' ? name(t.tutor_id) : null, tutor_id: me.role === 'admin' ? t.tutor_id : undefined, student_id: me.role === 'admin' ? t.student_id : undefined,
      waiting_since: me.role === 'student' ? null : t.waiting_since,
      unread: me.role === 'admin' ? 0 : all.filter((m) => m.sender !== me.role && (!readAt || (m.delivered_at ?? m.created_at) > readAt)).length,
      last: last ? { kind: last.kind, body: (last.sender === me.role || me.role === 'admin' ? (last.kind === 'voice' ? last.transcript : last.original) : last.body)?.slice(0, 120) ?? null, mine: last.sender === me.role, at: last.delivered_at ?? last.created_at } : null,
      ...(me.role === 'admin' ? { held: all.filter((m) => m.status === 'held').length, questions: all.filter((m) => m.sender === 'student' && m.needs_reply && m.created_at > month).length, reported_at: t.reported_at, report_reason: t.report_reason } : {}),
    }
  }).filter((t) => me.role !== 'admin' || t.last)
  if (me.role !== 'admin') return { threads: out }
  const byTutor = new Map<string, number[]>()
  for (const m of msgs ?? []) {
    const id = threads.find((t) => t.id === m.thread_id)?.tutor_id
    if (id && m.answer_secs !== null && m.created_at > month) byTutor.set(id, [...(byTutor.get(id) ?? []), m.answer_secs])
  }
  const tutors = [...byTutor].map(([id, secs]) => ({ id, name: name(id), answers: secs.length, avg_min: Math.round(secs.reduce((a, b) => a + b, 0) / secs.length / 60) })).sort((a, b) => b.avg_min - a.avg_min)
  return { threads: out, tutors }
}

async function mine(db: SupabaseClient, me: Me, id: unknown): Promise<Row | null> {
  if (!UUID.test(String(id))) return null
  const { data: t } = await db.from('support_threads').select('*').eq('id', String(id)).maybeSingle()
  return t && (me.role === 'admin' || t[me.role === 'tutor' ? 'tutor_id' : 'student_id'] === me.id) ? t : null
}

async function send(db: SupabaseClient, me: Me, t: Row, body: Row) {
  if (t.status !== 'open') return json({ error: 'closed' }, 409)
  if (me.role !== 'admin') {
    const { count } = await db.from('support_messages').select('id', { count: 'exact', head: true }).eq('sender_id', me.id).gte('created_at', new Date(Date.now() - 10 * 60000).toISOString())
    if ((count ?? 0) >= 40) return json({ error: 'slow_down' }, 429)
  }
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (text.length > 4000) return json({ error: 'too_long' }, 400)
  let file: Row = { kind: 'text' }
  if (body.path) {
    const path = String(body.path)
    // Only an object this chat just uploaded; size and type are read from storage, not from the client.
    if (!path.startsWith(`${t.id}/`) || path.split('/').length !== 2 || path.includes('..')) return json({ error: 'bad_file' }, 400)
    const { data: used } = await db.from('support_messages').select('id').eq('path', path).limit(1)
    const { data: info } = used?.length ? { data: null } : await db.storage.from(BUCKET).info(path)
    const mime = String(info?.contentType ?? '').split(';')[0], kind = kindOf(mime)
    if (!info || !kind || (info.size ?? 0) > MAX_BYTES) return json({ error: 'bad_file' }, 400)
    file = { kind, path, mime, size: info.size, fileName: kind === 'file' ? String(body.name ?? 'file').slice(0, 200) : null }
  } else if (!text) return json({ error: 'empty' }, 400)
  const id = await addMessage(db, { threadId: t.id, sender: me.role, senderId: me.id, kind: 'text', body: text, ...file })
  if (!id) return json({ error: 'send_failed' }, 500)
  background(processMessage(db, id))
  return json({ ok: true, id })
}

async function adminAction(db: SupabaseClient, me: Me, body: Row) {
  if (body.action === 'counts') {
    const [held, waiting, desk] = await Promise.all([
      db.from('support_messages').select('id', { count: 'exact', head: true }).eq('status', 'held'),
      db.from('support_threads').select('id', { count: 'exact', head: true }).eq('status', 'open').or(`tutor_id.is.null,waiting_since.lt.${new Date(Date.now() - 30 * 60000).toISOString()}`).not('waiting_since', 'is', null),
      db.from('inbox_desk').select('ext_id', { count: 'exact', head: true }).not('waiting_since', 'is', null),
    ])
    return json({ support: (held.count ?? 0) + (waiting.count ?? 0), inbox: desk.count ?? 0 })
  }
  if (body.action === 'review') {
    const { data: m } = UUID.test(String(body.message)) ? await db.from('support_messages').select('*').eq('id', body.message).eq('status', 'held').maybeSingle() : { data: null }
    if (!m) return json({ error: 'not_found' }, 404)
    if (body.approve !== true) {
      await db.from('support_messages').update({ status: 'rejected' }).eq('id', m.id).eq('status', 'held')
      return json({ ok: true })
    }
    const edited = typeof body.text === 'string' && body.text.trim() ? body.text.trim().slice(0, 4000) : null
    return json({ ok: await deliver(db, m.id, edited ?? (m.kind === 'voice' ? m.transcript : m.original), m.needs_reply, 'held') })
  }
  const t = await mine(db, me, body.thread)
  if (!t) return json({ error: 'not_found' }, 404)
  if (body.action === 'set_status') {
    if (!['open', 'closed'].includes(body.status)) return json({ error: 'bad_request' }, 400)
    await db.from('support_threads').update({ status: body.status, ...(body.status === 'open' ? { reported_at: null, report_reason: null } : { waiting_since: null }) }).eq('id', t.id)
    return json({ ok: true })
  }
  // transfer: the unanswered questions move to another tutor, in a new chat with the same student
  const { data: tutor } = UUID.test(String(body.tutor)) ? await db.from('profiles').select('id').eq('id', body.tutor).eq('role', 'tutor').maybeSingle() : { data: null }
  if (!tutor || tutor.id === t.tutor_id) return json({ error: 'bad_tutor' }, 400)
  if (!t.waiting_since) return json({ error: 'nothing_waiting' }, 409)
  const { data: questions } = await db.from('support_messages').select('*').eq('thread_id', t.id).eq('sender', 'student').eq('status', 'delivered').gte('delivered_at', t.waiting_since).order('created_at')
  const { data: claimed } = await db.from('support_threads').update({ waiting_since: null, reminded_at: null, escalated_at: null }).eq('id', t.id).eq('waiting_since', t.waiting_since).select('id')
  if (!claimed?.length) return json({ error: 'nothing_waiting' }, 409)
  let { data: to } = await db.from('support_threads').select('id').eq('student_id', t.student_id).eq('tutor_id', tutor.id).maybeSingle()
  if (to) await db.from('support_threads').update({ status: 'open', granted: true }).eq('id', to.id)
  else to = (await db.from('support_threads').insert({ student_id: t.student_id, tutor_id: tutor.id, granted: true }).select('id').single()).data
  // Already checked (and maybe edited by an admin) once: the new tutor gets exactly the delivered version.
  background((async () => {
    for (const q of questions ?? []) {
      const id = await addMessage(db, { threadId: to!.id, sender: 'student', senderId: t.student_id, kind: q.kind, body: q.original, path: q.path, fileName: q.file_name, mime: q.mime, size: q.size, transcript: q.transcript })
      if (id) await deliver(db, id, q.body, q.needs_reply, 'checking')
    }
  })())
  return json({ ok: true, thread: to!.id })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: profile } = await db.from('profiles').select('role, full_name').eq('id', user.id).maybeSingle()
  if (!profile) return json({ error: 'forbidden' }, 403)
  const me: Me = { id: user.id, role: profile.role }
  const body: Row = await req.json().catch(() => ({}))
  try {
    if (body.action === 'list') return json(await list(db, me))
    if (['review', 'set_status', 'transfer', 'counts'].includes(body.action)) return me.role === 'admin' ? await adminAction(db, me, body) : json({ error: 'forbidden' }, 403)
    if (body.action === 'file') {
      const { data: m } = UUID.test(String(body.message)) ? await db.from('support_messages').select('*').eq('id', body.message).maybeSingle() : { data: null }
      if (!m?.path || !(await mine(db, me, m.thread_id)) || !visible(me, m)) return json({ error: 'not_found' }, 404)
      const { data } = await db.storage.from(BUCKET).createSignedUrl(m.path, 3600, m.kind === 'file' ? { download: clean(m.file_name) || 'file' } : undefined)
      return data ? json({ url: data.signedUrl }) : json({ error: 'not_found' }, 404)
    }
    const t = await mine(db, me, body.thread)
    if (!t) return json({ error: 'not_found' }, 404)
    if (body.action === 'thread') {
      const { data, error } = await db.from('support_messages').select('*').eq('thread_id', t.id).order('created_at', { ascending: false }).limit(200)
      if (error) throw new Error(error.message)
      if (me.role !== 'admin' && body.read !== false) await db.from('support_threads').update({ [`${me.role}_read_at`]: new Date().toISOString() }).eq('id', t.id)
      return json({ status: t.status, messages: (data ?? []).filter((m) => visible(me, m)).reverse().map((m) => showMessage(me, m)) })
    }
    if (body.action === 'upload') {
      const mime = String(body.mime ?? '').split(';')[0], ext = AUDIO_EXT[mime] ?? FILE_EXT[mime]
      if (t.status !== 'open') return json({ error: 'closed' }, 409)
      if (!ext || !(Number(body.size) > 0)) return json({ error: 'bad_file' }, 400)
      if (Number(body.size) > MAX_BYTES) return json({ error: 'too_large' }, 400)
      const path = `${t.id}/${crypto.randomUUID()}.${ext}`
      const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path)
      return error || !data ? json({ error: 'upload_failed' }, 500) : json({ path, token: data.token, mime })
    }
    if (body.action === 'send') return await send(db, me, t, body)
    if (me.role === 'tutor' && body.action === 'done') {
      await db.from('support_threads').update({ waiting_since: null, reminded_at: null, escalated_at: null }).eq('id', t.id)
      return json({ ok: true })
    }
    if (me.role === 'tutor' && body.action === 'need_session') {
      if (t.status !== 'open') return json({ error: 'closed' }, 409)
      const id = await addMessage(db, { threadId: t.id, sender: 'tutor', senderId: me.id, kind: 'need_session' })
      if (id) background(processMessage(db, id))
      return id ? json({ ok: true }) : json({ error: 'send_failed' }, 500)
    }
    if (me.role !== 'admin' && body.action === 'report') {
      const reason = String(body.reason ?? '').trim().slice(0, 500)
      if (!reason) return json({ error: 'empty' }, 400)
      await db.from('support_threads').update({ reported_at: new Date().toISOString(), report_reason: `${me.role}: ${reason}`, ...(body.block === true && t.tutor_id ? { status: 'blocked', waiting_since: null } : {}) }).eq('id', t.id)
      await notifyAdmin(db, `🎓 *بلاغ من ${me.role === 'tutor' ? 'المدرّس' : 'الطالب'} ${profile.full_name ?? ''}*${body.block === true && t.tutor_id ? ' (وقف الشات)' : ''}:\n"${reason}"\nhttps://axiomacademyeg.com/admin/support?open=${t.id}`)
      return json({ ok: true })
    }
    return json({ error: 'unknown_action' }, 400)
  } catch (e) {
    console.error('[support]', e)
    return json({ error: 'server' }, 500)
  }
})
