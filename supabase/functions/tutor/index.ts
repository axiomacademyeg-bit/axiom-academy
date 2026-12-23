import '../_shared/ops.ts'
// The tutor dashboard's only door to the data. Tutors have no direct table access (migration 084): everything here is
// limited to sessions offered or assigned to the caller, without price, payment or the student's contact details.
//   enter          → spend a one-time WhatsApp link (no sign-in needed)
//   list           → my sessions, their state and their materials
//   file           → stream one material of one of my sessions
//   respond        → accept / propose / decline, through the same negotiation engine WhatsApp uses
//   request_change → ask the admin to move a confirmed session (nothing reopens on its own)
//   save_notes     → save structured post-session notes into sessions.notes (preserves WhatsApp notes)
//   upload_start   → open a Google Drive resumable upload (PDF, images, Office; 20 MB) for a session
//   upload_finish  → verify and record a tutor upload with from_tutor = true ("From Axiom")
//   get_availability / save_availability → tutor's own weekly free hours & days off
//   availability_hints → admin only: free / busy / not_set hint per tutor for a slot
//   students       → students this tutor has actually taught (first name only, sessions, notes, files, chat link)
//   report_problem → alert admin about a session problem (student absent, connection, other); changes no session
//   link           → admin only: a fresh sign-in link for a tutor
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { claimTutorSlot, coordinationMaintenance } from '../_shared/session-coordination.ts'
import { hardFilter, notifyAdmin } from '../_shared/relay.ts'
import { hasAdminApproval } from '../_shared/session-approval.ts'
import { finishSession } from '../_shared/session-disruption.ts'
import { tutorJoinUrl } from '../_shared/zoom-links.ts'
import { redeemTutorLink, tutorLink } from '../_shared/tutor-access.ts'
import { availabilityStatus, firstNameOnly, hasTaught, isProblemKind, overlaps, sanitizeAvailability, tutorState, type AvailabilityHint } from '../_shared/tutor-view.ts'
import { EXT_PROXY_ACTIONS, extBusy, extVerify, handleExtBusy, handleExtProxy, handleExtSignin, hasExtOverlap } from '../_shared/ext-feed.ts'
import { cleanNotesText, mergeDashboardNotes, sanitizeUploadName, TUTOR_MAX_FILE_BYTES } from '../_shared/session-notes.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''
const clean = (t: string | null | undefined) => hardFilter(String(t ?? '')).text.trim()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FILE = 'id, subject_id, student_id, session_id, original_name, storage_path, mime_type, size, uploaded_at, from_tutor'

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

async function listStudents(db: SupabaseClient, me: string) {
  const { data: rows, error } = await db.from('sessions').select('*').eq('tutor_id', me).eq('is_test', false).order('starts_at', { ascending: false }).limit(500)
  if (error) throw new Error(error.message)
  const now = Date.now()
  const taught = ((rows ?? []) as Row[]).filter((s) => hasTaught(s, me, now))
  if (!taught.length) return []
  const studentIds = [...new Set(taught.map((s) => s.student_id))]
  const subjectIds = [...new Set(taught.map((s) => s.subject_id).filter(Boolean))]
  const [profiles, subjects, threads, files] = await Promise.all([
    db.from('profiles').select('id, full_name').in('id', studentIds),
    subjectIds.length ? db.from('subjects').select('id, title, course_code').in('id', subjectIds) : Promise.resolve({ data: [] }),
    db.from('support_threads').select('id, student_id').eq('tutor_id', me).in('student_id', studentIds),
    materials(db, taught),
  ])
  const subMap = new Map(((subjects.data ?? []) as Row[]).map((x) => [x.id, x]))
  const nameMap = new Map(((profiles.data ?? []) as Row[]).map((p) => [p.id, firstNameOnly(p.full_name, clean)]))
  const threadMap = new Map(((threads.data ?? []) as Row[]).map((t) => [t.student_id, t.id as string]))

  return studentIds.map((sid) => {
    const mine = taught.filter((s) => s.student_id === sid)
    const subs = new Map<string, { id: string; title: string; course_code: string | null }>()
    for (const s of mine) {
      if (s.subject_id && subMap.has(s.subject_id)) {
        const sub = subMap.get(s.subject_id)!
        subs.set(sub.id, { id: sub.id, title: clean(sub.title) || '—', course_code: sub.course_code ?? null })
      }
    }
    return {
      id: sid,
      name: nameMap.get(sid) ?? 'Student',
      subjects: [...subs.values()],
      session_count: mine.length,
      last_at: mine[0]?.starts_at ?? null,
      chat_thread_id: threadMap.get(sid) ?? null,
      sessions: mine.map((s) => ({
        id: s.id,
        code: s.ref ? `S-${s.ref}` : null,
        subject: s.subject_id ? (clean(subMap.get(s.subject_id)?.title) || null) : null,
        at: s.starts_at,
        duration: s.duration,
        notes: cleanNotesText(s.notes, clean) || null,
        files: (files.get(s.id) ?? []).map((f) => ({ id: f.id, name: clean(f.original_name) || 'Material', size: f.size, attached: f.attached, from_tutor: Boolean(f.from_tutor) })),
      })),
    }
  }).sort((a, b) => Date.parse(b.last_at ?? '') - Date.parse(a.last_at ?? ''))
}

async function reportProblem(db: SupabaseClient, me: string, tutorName: string | null | undefined, body: Row) {
  const session = (await mySessions(db, me)).find((x) => x.id === body.session_id && x.tutor_id === me)
  if (!session) return json({ error: 'not_found' }, 404)
  if (!isProblemKind(body.kind)) return json({ error: 'invalid_problem' }, 400)
  const details = String(body.details ?? '').trim().slice(0, 300)
  const label = body.kind === 'student_absent' ? 'الطالب محضرش' : body.kind === 'connection' ? 'مشكلة اتصال' : 'مشكلة تانية'
  const extra = details ? `\n"${details}"` : ''
  await notifyAdmin(db, `⚠️ *S-${session.ref}* · ${tutorName ?? 'المدرّس'} بلّغ عن مشكلة في الحصة (${label})${extra}\nالحصة ما اتغيرتش تلقائي:\nhttps://axiomacademyeg.com/admin/sessions?open=${session.id}`)
  return json({ ok: true })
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
  // Group classes: first names of everyone attending (tutors never get more than a first name).
  const groupIds = sessions.filter((s) => s.is_group).map((s) => s.id)
  const { data: seats } = groupIds.length ? await db.from('session_participants').select('session_id, student_id').in('session_id', groupIds) : { data: [] }
  const seatIds = [...new Set((seats ?? []).map((x) => x.student_id))]
  const { data: seatProfiles } = seatIds.length ? await db.from('profiles').select('id, full_name').in('id', seatIds) : { data: [] }
  const seatName = new Map((seatProfiles ?? []).map((p) => [p.id, clean(p.full_name?.split(' ')[0]) || 'Student']))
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
      is_group: Boolean(s.is_group), seats: s.is_group ? s.group_size ?? null : null,
      attendees: s.is_group ? (seats ?? []).filter((x) => x.session_id === s.id).map((x) => seatName.get(x.student_id) ?? 'Student') : [],
      revision: c?.revision ?? null, respond_by: state === 'respond' ? s.offer_expires_at : null,
      by_student: last?.kind === 'propose' && last.actor === s.student_id,
      can_suggest: c?.tutor_id === me,
      replacing: s.sub_state === 'searching',
      join_url: live ? tutorJoinUrl(s) : null,
      notes: state === 'past' || state === 'confirmed' ? (cleanNotesText(s.notes, clean) || null) : null,
      has_notes: Boolean(String(s.notes ?? '').trim()),
      files: (files.get(s.id) ?? []).map((f) => ({ id: f.id, name: clean(f.original_name) || 'Material', size: f.size, attached: f.attached, from_tutor: Boolean(f.from_tutor) })),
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

/** One Drive folder per student (named by id only — no names), inside an "Axiom Academy" root. */
async function studentFolder(token: string, studentId: string) {
  const find = async (q: string) => {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`, { headers: { Authorization: `Bearer ${token}` } })
    return (await r.json()).files?.[0]?.id as string | undefined
  }
  const make = async (name: string, parent?: string) => {
    const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }),
    })
    return (await r.json()).id as string
  }
  const folder = "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  const root = (await find(`name = 'Axiom Academy' and 'root' in parents and ${folder}`)) ?? (await make('Axiom Academy'))
  return (await find(`name = '${studentId}' and '${root}' in parents and ${folder}`)) ?? (await make(studentId, root))
}

async function saveNotes(db: SupabaseClient, me: string, body: Row) {
  const session = (await mySessions(db, me)).find((x) => x.id === body.session_id && x.tutor_id === me)
  if (!session) return json({ error: 'not_found' }, 404)
  const covered = clean(String(body.covered ?? '').slice(0, 1500))
  const practise = clean(String(body.practise ?? '').slice(0, 1500))
  const next = clean(String(body.next ?? '').slice(0, 1500))
  const merged = mergeDashboardNotes(session.notes, { covered, practise, next })
  const update: Row = { notes: merged }
  if (merged && !session.notes_received_at) update.notes_received_at = new Date().toISOString()
  const { error } = await db.from('sessions').update(update).eq('id', session.id).eq('tutor_id', me)
  if (error) return json({ error: 'save_failed' }, 500)
  // Notes from the dashboard finish the class (closes any open early-end question), as notes on WhatsApp do.
  if (merged && ['scheduled', 'completed'].includes(String(session.status)) && Date.parse(String(session.starts_at)) <= Date.now()) await finishSession(db, session.id as string, 'tutor').catch(() => false)
  return json({ ok: true, notes: merged ? cleanNotesText(merged, clean) : null, has_notes: Boolean(merged) })
}

async function uploadStart(db: SupabaseClient, me: string, body: Row, origin: string | null) {
  const session = (await mySessions(db, me)).find((x) => x.id === body.session_id && x.tutor_id === me)
  if (!session) return json({ error: 'not_found' }, 404)
  const safe = sanitizeUploadName(String(body.name ?? ''), clean)
  if (!safe) return json({ error: 'unsupported_type' }, 400)
  const size = Number(body.size)
  if (!(size > 0 && size <= TUTOR_MAX_FILE_BYTES)) return json({ error: 'too_large' }, 400)
  const token = await driveToken()
  const parent = await studentFolder(token, session.student_id)
  const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': safe.mime, 'X-Upload-Content-Length': String(size),
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify({
      name: safe.name,
      parents: [parent],
      appProperties: { student: session.student_id, session: session.id, ...(session.subject_id ? { subject: session.subject_id } : {}), by: me },
    }),
  })
  const uploadUrl = r.headers.get('Location')
  if (!uploadUrl) return json({ error: 'drive_start_failed' }, 502)
  return json({ uploadUrl, mime: safe.mime, name: safe.name })
}

async function uploadFinish(db: SupabaseClient, me: string, body: Row) {
  const session = (await mySessions(db, me)).find((x) => x.id === body.session_id && x.tutor_id === me)
  if (!session) return json({ error: 'not_found' }, 404)
  const driveId = String(body.drive_id ?? '')
  if (!/^[A-Za-z0-9_-]{10,}$/.test(driveId)) return json({ error: 'bad_id' }, 400)
  const token = await driveToken()
  const meta = await (await fetch(`https://www.googleapis.com/drive/v3/files/${driveId}?fields=id,name,size,mimeType,appProperties`, { headers: { Authorization: `Bearer ${token}` } })).json()
  if (meta.appProperties?.by !== me || meta.appProperties?.session !== session.id || meta.appProperties?.student !== session.student_id) {
    return json({ error: 'not_your_upload' }, 403)
  }
  const safe = sanitizeUploadName(String(meta.name ?? ''), clean)
  if (!safe) return json({ error: 'unsupported_type' }, 400)
  const { data: row, error } = await db.from('files').insert({
    subject_id: session.subject_id || null,
    student_id: session.student_id,
    session_id: session.id,
    from_tutor: true,
    original_name: safe.name,
    storage_path: `drive:${driveId}`,
    mime_type: safe.mime,
    size: Number(meta.size),
  }).select('id, original_name, size, from_tutor').single()
  if (error || !row) return json({ error: 'save_failed' }, 500)
  return json({ ok: true, file: { id: row.id, name: clean(row.original_name) || safe.name, size: row.size, attached: true, from_tutor: true } })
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

async function respond(db: SupabaseClient, me: string, mePhone: string | null | undefined, body: Row) {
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
    if (mePhone) {
      const extMap = await extBusy([mePhone], new Date(ms).toISOString(), new Date(ms + (session.duration ?? 60) * 60000).toISOString())
      if (hasExtOverlap(extMap, mePhone, ms, session.duration ?? 60)) return json({ error: 'you_are_busy' }, 409)
    }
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
  const rawBody = await req.text()
  let body: Row = {}
  try { body = rawBody ? JSON.parse(rawBody) : {} } catch { body = {} }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    if (req.headers.has('x-ext-sig') || body.action === 'ext_busy' || body.action === 'ext_signin') {
      const valid = await extVerify(env('EXT_FEED_SECRET'), rawBody, req.headers.get('x-ext-ts'), req.headers.get('x-ext-sig'))
      if (!valid) return json({ error: 'unauthorized' }, 401)
      if (body.action === 'ext_busy') return json(await handleExtBusy(db, body))
      if (body.action === 'ext_signin') return json(await handleExtSignin(db, body, (d, tid) => tutorLink(d as SupabaseClient, tid)))
      return json({ error: 'unknown_action' }, 400)
    }
    if (body.action === 'enter') {
      const token_hash = await redeemTutorLink(db, body.token)
      return token_hash ? json({ token_hash }) : json({ error: 'link_invalid' }, 410)
    }
    const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: { user } } = await asUser.auth.getUser()
    if (!user) return json({ error: 'unauthorized' }, 401)
    const { data: me } = await db.from('profiles').select('role, full_name, phone').eq('id', user.id).maybeSingle()

    if (body.action === 'link') {
      if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403)
      const { data: t } = UUID.test(String(body.tutor_id)) ? await db.from('profiles').select('id').eq('id', body.tutor_id).eq('role', 'tutor').maybeSingle() : { data: null }
      return t ? json({ url: await tutorLink(db, t.id) }) : json({ error: 'not_found' }, 404)
    }
    if (body.action === 'availability_hints') {
      if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403)
      const at = String(body.at ?? '')
      const duration = Number(body.duration) || 60
      const startMs = Date.parse(at)
      const [{ data: rows }, { data: tutors }] = await Promise.all([
        db.from('tutor_availability').select('tutor_id, timezone, weekly, days_off'),
        Number.isFinite(startMs) ? db.from('profiles').select('id, phone').eq('role', 'tutor').not('phone', 'is', null) : Promise.resolve({ data: [] }),
      ])
      const hints: Record<string, AvailabilityHint> = {}
      for (const r of rows ?? []) hints[r.tutor_id] = availabilityStatus(r, at, duration)
      if (Number.isFinite(startMs) && (tutors ?? []).length) {
        const extMap = await extBusy((tutors ?? []).map((t) => t.phone), new Date(startMs).toISOString(), new Date(startMs + duration * 60000).toISOString())
        for (const t of (tutors ?? []) as Row[]) {
          if (hasExtOverlap(extMap, t.phone, startMs, duration)) hints[t.id] = 'busy'
        }
      }
      return json({ hints })
    }
    if (typeof body.action === 'string' && EXT_PROXY_ACTIONS.has(body.action)) {
      return await handleExtProxy(body.action, me, body, CORS, fetch, req.headers.get('Origin'))
    }
    if (me?.role !== 'tutor') return json({ error: 'forbidden' }, 403)
    if (body.action === 'list') return json({ sessions: await list(db, user.id) })
    if (body.action === 'students') return json({ students: await listStudents(db, user.id) })
    if (body.action === 'report_problem') return await reportProblem(db, user.id, me.full_name, body)
    if (body.action === 'get_availability') {
      const { data } = await db.from('tutor_availability').select('timezone, weekly, days_off').eq('tutor_id', user.id).maybeSingle()
      return json({ availability: data ?? { timezone: 'Africa/Cairo', weekly: [], days_off: [] } })
    }
    if (body.action === 'save_availability') {
      const cleanAvail = sanitizeAvailability(body)
      if (!cleanAvail) return json({ error: 'invalid_availability' }, 400)
      const { error } = await db.from('tutor_availability').upsert({
        tutor_id: user.id,
        timezone: cleanAvail.timezone,
        weekly: cleanAvail.weekly,
        days_off: cleanAvail.days_off,
        updated_at: new Date().toISOString(),
      })
      if (error) return json({ error: 'save_failed' }, 500)
      return json({ ok: true, availability: cleanAvail })
    }
    if (body.session_id && !UUID.test(String(body.session_id))) return json({ error: 'not_found' }, 404)
    if (body.action === 'file') return await file(db, user.id, body.session_id, body.file_id)
    if (body.action === 'respond') return await respond(db, user.id, me.phone, body)
    if (body.action === 'save_notes') return await saveNotes(db, user.id, body)
    if (body.action === 'upload_start') return await uploadStart(db, user.id, body, req.headers.get('Origin'))
    if (body.action === 'upload_finish') return await uploadFinish(db, user.id, body)
    if (body.action === 'get_courses') {
      const { data } = await db.from('tutor_profile').select('courses, accepts_substitutes').eq('tutor_id', user.id).maybeSingle()
      return json({ courses: data?.courses ?? [], accepts_substitutes: data?.accepts_substitutes ?? true })
    }
    if (body.action === 'save_courses') {
      if (me?.role !== 'tutor' && me?.role !== 'admin') return json({ error: 'forbidden' }, 403)
      const { courseKey } = await import('../_shared/substitute.ts')
      const seen = new Set<string>()
      const courses = (Array.isArray(body.courses) ? body.courses : []).map((c: unknown) => String(c ?? '').replace(/\s+/g, ' ').trim().slice(0, 60))
        .filter((c: string) => { const k = courseKey(c); if (!k || seen.has(k)) return false; seen.add(k); return true }).slice(0, 40)
      const row: Row = { tutor_id: user.id, courses, updated_at: new Date().toISOString() }
      if (typeof body.accepts_substitutes === 'boolean') row.accepts_substitutes = body.accepts_substitutes
      const { error } = await db.from('tutor_profile').upsert(row, { onConflict: 'tutor_id' })
      return error ? json({ error: 'save_failed' }, 500) : json({ ok: true, courses })
    }
    if (body.action === 'sub_offers') return json({ offers: await (await import('../_shared/substitute.ts')).openOffersFor(db, user.id) })
    if (body.action === 'sub_respond') {
      const sub = await import('../_shared/substitute.ts')
      if (typeof body.session_id !== 'string') return json({ error: 'not_found' }, 404)
      const r = body.accept === true ? await sub.acceptSubstitute(db, body.session_id, user.id) : await sub.declineSubstitute(db, body.session_id, user.id)
      return r.ok ? json({ ok: true }) : json({ error: (r as Row).error ?? 'unavailable' }, 409)
    }
    if (body.action === 'cancel_session') {
      // The tutor can't make a confirmed class: an automatic search for a substitute starts (or, too close to the start, the class is cancelled with a credit).
      const s = (await mySessions(db, user.id)).find((x) => x.id === body.session_id && x.tutor_id === user.id && x.status === 'scheduled' && !x.finished_at)
      if (!s) return json({ error: 'not_found' }, 404)
      if (Date.parse(s.starts_at) <= Date.now()) return json({ error: 'already_started' }, 409)
      const reason = hardFilter(String(body.reason ?? '').trim().slice(0, 300)).text || null
      const r = await (await import('../_shared/substitute.ts')).startSubstitute(db, s.id, 'tutor_cancelled', reason)
      return r.ok ? json(r) : json({ error: r.error }, 409)
    }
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
