// Axiom media worker: Zoom cloud recordings → Google Drive (cron), and protected playback for students.
// Inbox: WhatsApp voice notes and photos live in R2 (bucket axiom-inbox); /inbox/* is written by Supabase (INBOX_KEY) and read with signed links.
// Video bytes pass through Cloudflare only; Supabase is used for small reads/writes (sessions, recording_transfers).
export interface Env {
  SUPABASE_URL: string; SITE_ORIGIN: string; SUPABASE_SERVICE_KEY: string; SIGNING_KEY: string
  ZOOM_ACCOUNT_ID: string; ZOOM_CLIENT_ID: string; ZOOM_CLIENT_SECRET: string
  GOOGLE_DRIVE_CLIENT_ID: string; GOOGLE_DRIVE_CLIENT_SECRET: string; GOOGLE_DRIVE_REFRESH_TOKEN: string
  INBOX: R2Bucket; INBOX_KEY: string
}
// deno-lint-ignore no-explicit-any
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
  const rows = await db.get(`sessions?select=id,zoom_meeting_id,starts_at,duration&zoom_meeting_id=not.is.null&recording_drive_id=is.null&starts_at=gte.${new Date(now - 48 * 3600e3).toISOString()}&starts_at=lte.${new Date(now).toISOString()}&limit=20`)
  const ended = rows.filter((s) => Date.parse(s.starts_at) + s.duration * 60e3 + 10 * 60e3 < now)
  if (!ended.length) return
  const queued = await db.get(`recording_transfers?select=session_id&session_id=in.(${ended.map((s) => s.id).join(',')})`)
  const have = new Set(queued.map((x) => x.session_id))
  for (const s of ended.filter((x) => !have.has(x.id))) {
    const r = await fetch(`https://api.zoom.us/v2/meetings/${s.zoom_meeting_id}/recordings`, { headers: { Authorization: `Bearer ${await zt()}` } })
    if (!r.ok) continue
    const m: Any = await r.json()
    const mp4s = (m.recording_files ?? []).filter((f: Any) => f.file_type === 'MP4' && f.status === 'completed')
    const best = mp4s.find((f: Any) => f.recording_type === 'shared_screen_with_speaker_view') ?? mp4s.sort((a: Any, b: Any) => b.file_size - a.file_size)[0]
    if (best) await db.insert('recording_transfers', { session_id: s.id, meeting_uuid: m.uuid, zoom_file_id: best.id, size: best.file_size, updated_at: new Date(0).toISOString() })
  }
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
      const [s] = await db.get(`sessions?select=id,student_id,starts_at,subject_id&id=eq.${x.session_id}`)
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
        await db.patch(`sessions?id=eq.${s.id}`, { recording_drive_id: driveId, recording_url: null, recording_ready_at: new Date().toISOString() })
        await fetch(`https://api.zoom.us/v2/meetings/${uuidPath(x.meeting_uuid)}/recordings?action=trash`, { method: 'DELETE', headers: { Authorization: `Bearer ${await zt()}` } })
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

/** POST /token {session_id} with the student's Supabase JWT → a short-lived play URL for that session only. */
async function issueToken(req: Request, env: Env) {
  const jwt = req.headers.get('Authorization') ?? ''
  const u = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: jwt } })
  if (!u.ok) return Response.json({ error: 'unauthorized' }, { status: 401, headers: cors(env) })
  const user: Any = await u.json()
  const { session_id } = (await req.json().catch(() => ({}))) as Any
  if (!/^[0-9a-f-]{36}$/.test(String(session_id))) return Response.json({ error: 'bad_session' }, { status: 400, headers: cors(env) })
  const db = sb(env)
  const [s] = await db.get(`sessions?select=id,student_id,recording_drive_id&id=eq.${session_id}`)
  const [p] = await db.get(`profiles?select=role&id=eq.${user.id}`)
  if (!s?.recording_drive_id || (s.student_id !== user.id && p?.role !== 'admin')) return Response.json({ error: 'not_found' }, { status: 404, headers: cors(env) })
  const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL
  const body = `${s.id}.${user.id}.${exp}`
  const url = `${new URL(req.url).origin}/v/${body}.${await hmac(env, body)}`
  return Response.json({ url, exp }, { headers: cors(env, { 'Cache-Control': 'no-store' }) })
}

/** GET /v/<session>.<user>.<exp>.<sig> → the video, Range-aware, streamed from Drive. No download headers, no caching. */
async function stream(req: Request, env: Env, tok: string) {
  const parts = tok.split('.')
  if (parts.length !== 4) return new Response('not allowed', { status: 403 })
  const [sid, uid, exp, sig] = parts
  if (Number(exp) < Date.now() / 1000 || (await hmac(env, `${sid}.${uid}.${exp}`)) !== sig) return new Response('not allowed', { status: 403 })
  const ref = req.headers.get('Referer') ?? ''
  if (ref && !ref.startsWith(env.SITE_ORIGIN) && !ref.startsWith('capacitor://') && !ref.startsWith('https://localhost')) return new Response('not allowed', { status: 403 })
  const [s] = await sb(env).get(`sessions?select=recording_drive_id&id=eq.${sid}`)
  if (!s?.recording_drive_id) return new Response('not found', { status: 404 })
  const dt = await driveToken(env)
  const range = req.headers.get('Range')
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${s.recording_drive_id}?alt=media`, { headers: { Authorization: `Bearer ${dt}`, ...(range ? { Range: range } : {}) } })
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
    })())
  },
}
