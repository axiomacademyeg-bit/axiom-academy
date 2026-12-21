// Axiom media worker: Zoom cloud recordings → Google Drive (cron), and protected playback for students.
// Inbox: WhatsApp voice notes and photos live in R2 (bucket axiom-inbox); /inbox/* is written by Supabase (INBOX_KEY) and read with signed links.
// Video bytes pass through Cloudflare only; Supabase is used for small reads/writes (sessions, recording_transfers).
import { driveCourseVideo } from './course-provider'
export interface Env {
  SUPABASE_URL: string; SITE_ORIGIN: string; SUPABASE_SERVICE_KEY: string; SIGNING_KEY: string
  ZOOM_ACCOUNT_ID: string; ZOOM_CLIENT_ID: string; ZOOM_CLIENT_SECRET: string
  GOOGLE_DRIVE_CLIENT_ID: string; GOOGLE_DRIVE_CLIENT_SECRET: string; GOOGLE_DRIVE_REFRESH_TOKEN: string
  INBOX: R2Bucket; INBOX_KEY: string
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

const CHUNK = 64 * 1024 * 1024 // multiple of 256 KiB (Drive resumable rule)
const TOKEN_TTL = 10 * 60      // seconds; the player renews it while watching
const BUDGET_MS = 10 * 60_000  // per cron run

// ── Supabase (service role, REST) ─────────────────────────────
function sb(env: Env) {
  const h = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' }
  return {
    async get(path: string): Promise<Any[]> { const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { headers: h }); if (!r.ok) throw new Error(`sb_get ${r.status}`); return r.json() },
    async patch(path: string, body: unknown, ret = false): Promise<Any[]> {
      const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { method: 'PATCH', headers: { ...h, Prefer: ret ? 'return=representation' : 'return=minimal' }, body: JSON.stringify(body) })
      if (!r.ok) throw new Error(`sb_patch ${r.status}`); return ret ? r.json() : []
    },
    async insert(table: string, body: unknown) {
      const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?on_conflict=zoom_file_id`, { method: 'POST', headers: { ...h, Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(body) })
      if (!r.ok) throw new Error(`sb_insert ${r.status}`)
    },
  }
}

// ── Tokens ────────────────────────────────────────────────────
async function zoomToken(env: Env) {
  const r = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(env.ZOOM_ACCOUNT_ID)}`, { method: 'POST', headers: { Authorization: `Basic ${btoa(`${env.ZOOM_CLIENT_ID}:${env.ZOOM_CLIENT_SECRET}`)}` } })
  const d: Any = await r.json(); if (!d.access_token) throw new Error('zoom_auth'); return d.access_token as string
}
async function driveToken(env: Env) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_DRIVE_CLIENT_ID, client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET, refresh_token: env.GOOGLE_DRIVE_REFRESH_TOKEN, grant_type: 'refresh_token' }) })
  const d: Any = await r.json(); if (!d.access_token) throw new Error('drive_auth'); return d.access_token as string
}
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function hmac(env: Env, msg: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64u(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))
}

// ── Recording transfer (cron) ─────────────────────────────────
async function driveFolder(token: string, studentId: string) {
  const q = async (query: string) => ((await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1`, { headers: { Authorization: `Bearer ${token}` } })).json()) as Any).files?.[0]?.id as string | undefined
  const make = async (name: string, parent?: string) => ((await (await fetch('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }) })).json()) as Any).id as string
  const f = "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  const root = (await q(`name = 'Axiom Academy' and 'root' in parents and ${f}`)) ?? (await make('Axiom Academy'))
  return (await q(`name = '${studentId}' and '${root}' in parents and ${f}`)) ?? (await make(studentId, root))
}
const uuidPath = (u: string) => encodeURIComponent(encodeURIComponent(u))

async function findRecordings(env: Env, zt: () => Promise<string>) {
  const db = sb(env)
  const now = Date.now()
  // A session is ready to look at once its scheduled end + 10 min has passed, OR a Zoom meeting of it ended 10+ min ago
  // (a meeting that finished early must not wait for the booked hour to run out).
  const rows = await db.get(`sessions?select=id,zoom_meeting_id,starts_at,duration,recording_drive_id&starts_at=gte.${new Date(now - 48 * 3600e3).toISOString()}&starts_at=lte.${new Date(now + 3 * 3600e3).toISOString()}&status=neq.cancelled&limit=40`)
  if (!rows.length) return
  const allIds0 = rows.map((s) => s.id).join(',')
  const [meetings, queued] = await Promise.all([
    db.get(`session_meetings?select=session_id,meeting_id,part,recording_drive_id,ended_at&session_id=in.(${allIds0})&order=part`),
    db.get(`recording_transfers?select=session_id,meeting_id,zoom_file_id&session_id=in.(${allIds0})`),
  ])
  const ended = rows.filter((s) => Date.parse(s.starts_at) + s.duration * 60e3 + 10 * 60e3 < now
    || meetings.some((m) => m.session_id === s.id && m.ended_at && Date.parse(m.ended_at) + 10 * 60e3 < now))
  if (!ended.length) return
  const queuedFiles = new Set(queued.map((x) => String(x.zoom_file_id)))
  const queuedMeetings = new Set(queued.filter((x) => x.meeting_id).map((x) => `${x.session_id}:${x.meeting_id}`))

  for (const s of ended) {
    // Collect EVERY meeting id for this session (original + all replacement Zoom links).
    const parts = meetings.filter((m) => m.session_id === s.id && !m.recording_drive_id).map((m) => String(m.meeting_id))
    const allIds = [...new Set([...parts, ...(s.zoom_meeting_id && !meetings.some((m) => m.session_id === s.id && String(m.meeting_id) === String(s.zoom_meeting_id)) ? [String(s.zoom_meeting_id)] : [])])]
    for (const meetingId of allIds) {
      if (queuedMeetings.has(`${s.id}:${meetingId}`)) continue
      const r = await fetch(`https://api.zoom.us/v2/meetings/${meetingId}/recordings`, { headers: { Authorization: `Bearer ${await zt()}` } })
      if (!r.ok) { console.log('no recording yet', s.id, meetingId, r.status); continue }
      const m: Any = await r.json()
      const mp4s = (m.recording_files ?? []).filter((f: Any) => f.file_type === 'MP4' && f.status === 'completed')
      const best = mp4s.find((f: Any) => f.recording_type === 'shared_screen_with_speaker_view') ?? mp4s.sort((a: Any, b: Any) => b.file_size - a.file_size)[0]
      if (best && !queuedFiles.has(String(best.id))) {
        await db.insert('recording_transfers', { session_id: s.id, meeting_id: meetingId, meeting_uuid: m.uuid, zoom_file_id: best.id, size: best.file_size, updated_at: new Date(0).toISOString() })
        queuedFiles.add(String(best.id))
        queuedMeetings.add(`${s.id}:${meetingId}`)
      }
    }
  }
}

/** After the video is safe in Drive: keep Zoom's transcript (text) for the contact-sharing check, then trash the Zoom copy.
 *  Zoom writes the transcript some minutes after the video, so the Zoom copy waits for it, up to TRANSCRIPT_WAIT_MS. */
const TRANSCRIPT_WAIT_MS = 3 * 3600e3
async function settleZoom(env: Env, zt: () => Promise<string>, x: Any) {
  const db = sb(env)
  const r = await fetch(`https://api.zoom.us/v2/meetings/${uuidPath(x.meeting_uuid)}/recordings`, { headers: { Authorization: `Bearer ${await zt()}` } })
  if (r.status === 404) { await db.patch(`recording_transfers?id=eq.${x.id}`, { trashed_at: new Date().toISOString() }); return }
  const meta: Any = await r.json()
  const tr = (meta.recording_files ?? []).find((f: Any) => f.file_type === 'TRANSCRIPT' && f.status === 'completed' && f.download_url)
  let saved = false
  if (tr) {
    const dl = await fetch(tr.download_url, { headers: { Authorization: `Bearer ${await zt()}` } })
    const text = dl.ok ? (await dl.text()).slice(0, 400_000) : ''
    if (text.trim()) {
      const h = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' }
      const put = await fetch(`${env.SUPABASE_URL}/rest/v1/session_transcripts?on_conflict=session_id,meeting_id`, { method: 'POST', headers: h, body: JSON.stringify({ session_id: x.session_id, meeting_id: String(x.meeting_id ?? x.meeting_uuid), text }) })
      saved = put.ok
    }
  }
  const waited = Date.now() - Date.parse(x.updated_at ?? x.created_at) > TRANSCRIPT_WAIT_MS
  if (!saved && !waited) return                       // try again on the next run
  await fetch(`https://api.zoom.us/v2/meetings/${uuidPath(x.meeting_uuid)}/recordings?action=trash`, { method: 'DELETE', headers: { Authorization: `Bearer ${await zt()}` } })
  await db.patch(`recording_transfers?id=eq.${x.id}`, { trashed_at: new Date().toISOString() })
}

/** Transfers already done whose Zoom copy is still waiting for its transcript. */
async function settlePending(env: Env, zt: () => Promise<string>) {
  const rows = await sb(env).get('recording_transfers?select=*&status=eq.done&trashed_at=is.null&order=updated_at&limit=5')
  for (const x of rows) await settleZoom(env, zt, x).catch((e) => console.error('settle', e))
}

async function pumpTransfers(env: Env, zt: () => Promise<string>) {
  const db = sb(env)
  const t0 = Date.now()
  const list = await db.get('recording_transfers?select=*&status=eq.pending&order=created_at&limit=3')
  if (!list.length) return
  const dt = await driveToken(env)
  for (const x of list) {
    // Lease: overlapping cron runs must not move the same file (the active run keeps updated_at fresh).
    const got = await db.patch(`recording_transfers?id=eq.${x.id}&status=eq.pending&updated_at=lt.${new Date(Date.now() - 150_000).toISOString()}`, { updated_at: new Date().toISOString() }, true)
    if (!got.length) continue
    try {
      const [s] = await db.get(`sessions?select=id,student_id,starts_at,subject_id,recording_drive_id&id=eq.${x.session_id}`)
      let upload: string | null = x.upload_url
      if (!upload) {
        const parent = await driveFolder(dt, s.student_id)
        const [sub] = s.subject_id ? await db.get(`subjects?select=title&id=eq.${s.subject_id}`) : []
        const name = `${String(sub?.title ?? 'Session').replace(/[\\/]/g, '-')} ${String(s.starts_at).slice(0, 10)}.mp4`
        const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', { method: 'POST',
          headers: { Authorization: `Bearer ${dt}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(x.size) },
          body: JSON.stringify({ name, parents: [parent], appProperties: { student: s.student_id, session: s.id }, copyRequiresWriterPermission: true }) })
        upload = r.headers.get('Location')
        if (!upload) throw new Error(`drive_start ${r.status}`)
        await db.patch(`recording_transfers?id=eq.${x.id}`, { upload_url: upload, updated_at: new Date().toISOString() })
      }
      const meta: Any = await (await fetch(`https://api.zoom.us/v2/meetings/${uuidPath(x.meeting_uuid)}/recordings`, { headers: { Authorization: `Bearer ${await zt()}` } })).json()
      const file = (meta.recording_files ?? []).find((f: Any) => f.id === x.zoom_file_id)
      if (!file?.download_url) throw new Error('zoom_file_gone')
      let offset = Number(x.offset)
      let driveId: string | null = null
      while (offset < x.size && Date.now() - t0 < BUDGET_MS) {
        const end = Math.min(offset + CHUNK, x.size) - 1
        const len = end - offset + 1
        const dl = await fetch(file.download_url, { headers: { Authorization: `Bearer ${await zt()}`, Range: `bytes=${offset}-${end}` } })
        if (dl.status !== 206 && !(dl.status === 200 && offset === 0 && len === x.size)) throw new Error(`zoom_range ${dl.status}`)
        // Stream straight through: Zoom → Cloudflare → Drive, never buffered whole.
        const { readable, writable } = new FixedLengthStream(len)
        dl.body!.pipeTo(writable)
        const put = await fetch(upload, { method: 'PUT', headers: { 'Content-Range': `bytes ${offset}-${end}/${x.size}` }, body: readable })
        if (put.status === 308) {
          const r = put.headers.get('Range')?.match(/-(\d+)$/)
          offset = r ? Number(r[1]) + 1 : offset + len
        } else if (put.ok) { driveId = ((await put.json()) as Any).id; offset = x.size }
        else throw new Error(`drive_put ${put.status}`)
        await db.patch(`recording_transfers?id=eq.${x.id}`, { offset, updated_at: new Date().toISOString() })
      }
      if (driveId) {
        await db.patch(`recording_transfers?id=eq.${x.id}`, { status: 'done', drive_id: driveId, updated_at: new Date().toISOString() })
        if (x.meeting_id) await db.patch(`session_meetings?session_id=eq.${s.id}&meeting_id=eq.${encodeURIComponent(String(x.meeting_id))}`, { recording_drive_id: driveId })
        // Keep sessions.recording_drive_id pointing to the first available part for backward compatibility.
        if (!s.recording_drive_id) await db.patch(`sessions?id=eq.${s.id}`, { recording_drive_id: driveId, recording_url: null, recording_ready_at: new Date().toISOString() })
        await settleZoom(env, zt, { ...x, status: 'done' }).catch((e) => console.error('settle', e))
      }
    } catch (e) {
      const attempts = x.attempts + 1
      await db.patch(`recording_transfers?id=eq.${x.id}`, { attempts, error: String((e as Error).message ?? e).slice(0, 500), status: attempts >= 30 ? 'failed' : 'pending', updated_at: new Date().toISOString() })
    }
    if (Date.now() - t0 >= BUDGET_MS) return
  }
}

// ── Playback ──────────────────────────────────────────────────
function cors(env: Env, extra: Record<string, string> = {}) {
  return { 'Access-Control-Allow-Origin': env.SITE_ORIGIN, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', Vary: 'Origin', ...extra }
}

/** POST /token {session_id, part?} with the student's Supabase JWT → a short-lived play URL + parts list. */
async function issueToken(req: Request, env: Env) {
  const jwt = req.headers.get('Authorization') ?? ''
  const u = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: jwt } })
  if (!u.ok) return Response.json({ error: 'unauthorized' }, { status: 401, headers: cors(env) })
  const user: Any = await u.json()
  const { session_id, part } = (await req.json().catch(() => ({}))) as Any
  if (!/^[0-9a-f-]{36}$/.test(String(session_id))) return Response.json({ error: 'bad_session' }, { status: 400, headers: cors(env) })
  const db = sb(env)
  const [[s], [p], meetings] = await Promise.all([
    db.get(`sessions?select=id,student_id,recording_drive_id&id=eq.${session_id}`),
    db.get(`profiles?select=role&id=eq.${user.id}`),
    db.get(`session_meetings?select=part,recording_drive_id&session_id=eq.${session_id}&recording_drive_id=not.is.null&order=part`),
  ])
  const parts = meetings.map((m) => Number(m.part))
  const chosenPart = Number.isInteger(Number(part)) && parts.includes(Number(part)) ? Number(part) : (parts[0] ?? null)
  const hasAny = Boolean(s?.recording_drive_id || parts.length)
  if (!s || !hasAny || (s.student_id !== user.id && p?.role !== 'admin')) return Response.json({ error: 'not_found' }, { status: 404, headers: cors(env) })
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL
  const body = chosenPart ? `${s.id}.${user.id}.${exp}.${chosenPart}` : `${s.id}.${user.id}.${exp}`
  const sig = await hmac(env, body)
  const url = chosenPart
    ? `${new URL(req.url).origin}/v/${s.id}.${user.id}.${exp}.${sig}.${chosenPart}`
    : `${new URL(req.url).origin}/v/${s.id}.${user.id}.${exp}.${sig}`
  return Response.json({ url, exp, parts, part: chosenPart }, { headers: cors(env, { 'Cache-Control': 'no-store' }) })
}

/** Course tokens: anonymous allowed ONLY for published preview lectures (IP-hashed global 30/min limit). */
async function issueCourseToken(req: Request, env: Env) {
  const { lecture_id } = (await req.json().catch(() => ({}))) as Any
  if (!/^[0-9a-f-]{36}$/.test(String(lecture_id))) return Response.json({ error: 'bad_lecture' }, { status: 400, headers: cors(env) })
  const now = Date.now()
  const db = sb(env)
  const [lecture] = await db.get(`lectures?select=id,course_id,is_preview,type,video_key&id=eq.${lecture_id}`)
  if (!lecture || lecture.type !== 'video' || !lecture.video_key) return Response.json({ error: 'not_found' }, { status: 404, headers: cors(env) })
  const [course] = await db.get(`courses?select=id,status,instructor_id&id=eq.${lecture.course_id}`)
  if (!course) return Response.json({ error: 'not_found' }, { status: 404, headers: cors(env) })

  const jwt = req.headers.get('Authorization') ?? ''
  let userId: string | null = null
  if (jwt.startsWith('Bearer ') && jwt.length > 15) {
    const auth = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: jwt } })
    if (auth.ok) {
      const user: Any = await auth.json()
      userId = user?.id ?? null
    }
  }

  const isPublicPreview = course.status === 'published' && Boolean(lecture.is_preview)
  let tokenSubject = userId ?? '00000000-0000-0000-0000-000000000000'
  if (!userId) {
    if (!isPublicPreview) return Response.json({ error: 'unauthorized' }, { status: 401, headers: cors(env) })
    const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? 'unknown'
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`preview:${ip}`))
    const ipHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    const claim = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/claim_course_preview_token`, {
      method: 'POST', headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: ipHash, p_lecture: lecture_id }),
    }).catch(() => null)
    if (!claim?.ok) return Response.json({ error: 'rate_check_unavailable' }, { status: 503, headers: cors(env) })
    if (await claim.json() !== true) return Response.json({ error: 'rate_limited' }, { status: 429, headers: cors(env) })
  } else {
    const [profile] = await db.get(`profiles?select=role&id=eq.${userId}`)
    const staff = profile?.role === 'admin' || course.instructor_id === userId
    const enrolled = staff ? true : (await db.get(`enrollments?select=id&student_id=eq.${userId}&course_id=eq.${course.id}&limit=1`)).length > 0
    if (!staff && !(isPublicPreview || (course.status === 'published' && enrolled))) return Response.json({ error: 'not_found' }, { status: 404, headers: cors(env) })
    // Fail closed if Supabase cannot enforce the shared 30/minute quota.
    const claim = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/claim_course_token`, {
      method: 'POST', headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_user: userId, p_lecture: lecture_id }),
    }).catch(() => null)
    if (!claim?.ok) return Response.json({ error: 'rate_check_unavailable' }, { status: 503, headers: cors(env) })
    if (await claim.json() !== true) return Response.json({ error: 'rate_limited' }, { status: 429, headers: cors(env) })
    tokenSubject = userId
  }
  const exp = Math.floor(now / 1000) + TOKEN_TTL
  const payload = `${lecture.id}.${tokenSubject}.${exp}`
  const sig = await hmac(env, `course:${payload}`)
  return Response.json({ url: `${new URL(req.url).origin}/course-v/${payload}.${sig}`, exp }, { headers: cors(env, { 'Cache-Control': 'no-store' }) })
}

async function streamCourse(req: Request, env: Env, token: string) {
  const parts = token.split('.')
  if (parts.length !== 4) return new Response('not allowed', { status: 403 })
  const [lectureId, userId, exp, sig] = parts
  if (!/^[0-9a-f-]{36}$/.test(lectureId) || !/^[0-9a-f-]{36}$/.test(userId) || !/^\d+$/.test(exp)) return new Response('not allowed', { status: 403 })
  if (Number(exp) < Date.now() / 1000 || !safeEq(sig, await hmac(env, `course:${lectureId}.${userId}.${exp}`))) return new Response('not allowed', { status: 403 })
  const ref = req.headers.get('Referer') ?? ''
  if (ref && !ref.startsWith(env.SITE_ORIGIN) && !ref.startsWith('capacitor://') && !ref.startsWith('https://localhost')) return new Response('not allowed', { status: 403 })
  const [lecture] = await sb(env).get(`lectures?select=video_key&id=eq.${lectureId}`)
  if (!lecture?.video_key) return new Response('not found', { status: 404 })
  return driveCourseVideo.stream(lecture.video_key, req.headers.get('Range'), await driveToken(env))
}

/** GET /v/<session>.<user>.<exp>.<sig>[.<part>] → the video, Range-aware, streamed from Drive. */
async function stream(req: Request, env: Env, tok: string) {
  const parts = tok.split('.')
  if (parts.length !== 4 && parts.length !== 5) return new Response('not allowed', { status: 403 })
  const [sid, uid, exp, sig, partStr] = parts
  const payload = partStr ? `${sid}.${uid}.${exp}.${partStr}` : `${sid}.${uid}.${exp}`
  if (Number(exp) < Date.now() / 1000 || (await hmac(env, payload)) !== sig) return new Response('not allowed', { status: 403 })
  const ref = req.headers.get('Referer') ?? ''
  if (ref && !ref.startsWith(env.SITE_ORIGIN) && !ref.startsWith('capacitor://') && !ref.startsWith('https://localhost')) return new Response('not allowed', { status: 403 })
  const db = sb(env)
  let driveId: string | null = null
  if (partStr && /^\d+$/.test(partStr)) {
    const [m] = await db.get(`session_meetings?select=recording_drive_id&session_id=eq.${sid}&part=eq.${partStr}`)
    driveId = m?.recording_drive_id ?? null
  }
  if (!driveId) {
    const [s] = await db.get(`sessions?select=recording_drive_id&id=eq.${sid}`)
    driveId = s?.recording_drive_id ?? null
  }
  if (!driveId) return new Response('not found', { status: 404 })
  const dt = await driveToken(env)
  const range = req.headers.get('Range')
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${driveId}?alt=media`, { headers: { Authorization: `Bearer ${dt}`, ...(range ? { Range: range } : {}) } })
  if (!r.ok && r.status !== 206) return new Response('unavailable', { status: 502 })
  const h = new Headers({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-site', 'Content-Disposition': 'inline' })
  for (const k of ['Content-Length', 'Content-Range']) { const v = r.headers.get(k); if (v) h.set(k, v) }
  return new Response(r.body, { status: r.status, headers: h })
}

// ── Inbox media (R2) ──────────────────────────────────────────
async function inboxSig(env: Env, key: string, exp: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.INBOX_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64u(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${key}|${exp}`)))
}
const safeEq = (a: string, b: string) => a.length === b.length && [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0
async function inbox(req: Request, env: Env, key: string, url: URL) {
  if (!env.INBOX_KEY || !/^[\w\-/.]{1,200}$/.test(key) || key.includes('..')) return new Response('bad key', { status: 400 })
  if (req.method === 'PUT') {
    if (!safeEq(req.headers.get('Authorization') ?? '', `Bearer ${env.INBOX_KEY}`)) return new Response('unauthorized', { status: 401 })
    const type = req.headers.get('Content-Type') ?? 'application/octet-stream'
    if (!/^(audio|image)\//.test(type)) return new Response('only audio and images', { status: 415 })
    await env.INBOX.put(key, req.body, { httpMetadata: { contentType: type } })
    return new Response('ok')
  }
  const exp = url.searchParams.get('e') ?? '', sig = url.searchParams.get('s') ?? ''
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000 || !safeEq(sig, await inboxSig(env, key, exp))) return new Response('link expired', { status: 403 })
  const range = req.headers.get('Range')
  const obj = await env.INBOX.get(key, range ? { range: req.headers } : undefined)
  if (!obj) return new Response('not found', { status: 404 })
  const h = new Headers({ 'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' })
  const r = (obj as R2ObjectBody & { range?: { offset: number; length: number } }).range
  if (range && r) { h.set('Content-Range', `bytes ${r.offset}-${r.offset + r.length - 1}/${obj.size}`); h.set('Content-Length', String(r.length)); return new Response(obj.body, { status: 206, headers: h }) }
  h.set('Content-Length', String(obj.size))
  return new Response(obj.body, { headers: h })
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(env) })
    if (req.method === 'POST' && url.pathname === '/token') return issueToken(req, env)
    if (req.method === 'POST' && url.pathname === '/course-token') return issueCourseToken(req, env)
    if (req.method === 'GET' && url.pathname.startsWith('/course-v/')) return streamCourse(req, env, url.pathname.slice(10))
    if (url.pathname.startsWith('/inbox/') && (req.method === 'GET' || req.method === 'PUT')) return inbox(req, env, url.pathname.slice(7), url)
    if (req.method === 'GET' && url.pathname.startsWith('/v/')) return stream(req, env, url.pathname.slice(3))
    return new Response('not found', { status: 404 })
  },
  async scheduled(_e: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    let tok: string | null = null
    const zt = async () => (tok ??= await zoomToken(env))
    ctx.waitUntil((async () => {
      try { await findRecordings(env, zt) } catch (e) { console.error('find', e) }
      try { await pumpTransfers(env, zt) } catch (e) { console.error('pump', e) }
      try { await settlePending(env, zt) } catch (e) { console.error('settle', e) }
    })())
  },
}
