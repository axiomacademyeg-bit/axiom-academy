// Zoom cloud recording → Google Drive, in resumable chunks across cron runs (each run has a time budget).
// Finds recordings by polling Zoom for ended sessions, so it does not depend on a webhook.
// deno-lint-ignore-file no-explicit-any
import { zoomToken } from './sessions.ts'
import { driveToken } from './relay.ts'

type Db = any
const CHUNK = 32 * 1024 * 1024 // multiple of 256 KiB, as Drive requires
const BUDGET_MS = 100_000

async function folder(token: string, studentId: string) {
  const q = async (query: string) => {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1`, { headers: { Authorization: `Bearer ${token}` } })
    return (await r.json()).files?.[0]?.id as string | undefined
  }
  const make = async (name: string, parent?: string) => {
    const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }),
    })
    return (await r.json()).id as string
  }
  const f = "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  const root = (await q(`name = 'Axiom Academy' and 'root' in parents and ${f}`)) ?? (await make('Axiom Academy'))
  return (await q(`name = '${studentId}' and '${root}' in parents and ${f}`)) ?? (await make(studentId, root))
}

/** Queue the main MP4 of every ended session (last 2 days) whose recording is on Zoom and not queued yet. */
export async function findRecordings(db: Db, nowMs = Date.now()) {
  const { data: rows } = await db.from('sessions').select('id, zoom_meeting_id, starts_at, duration')
    .not('zoom_meeting_id', 'is', null).is('recording_drive_id', null)
    .gte('starts_at', new Date(nowMs - 48 * 3600e3).toISOString()).lte('starts_at', new Date(nowMs).toISOString()).limit(20)
  const ended = (rows ?? []).filter((s: any) => Date.parse(s.starts_at) + s.duration * 60e3 + 10 * 60e3 < nowMs)
  if (!ended.length) return
  const { data: queued } = await db.from('recording_transfers').select('session_id').in('session_id', ended.map((s: any) => s.id))
  const have = new Set((queued ?? []).map((x: any) => x.session_id))
  const todo = ended.filter((s: any) => !have.has(s.id))
  if (!todo.length) return
  const token = await zoomToken()
  for (const s of todo) {
    const r = await fetch(`https://api.zoom.us/v2/meetings/${s.zoom_meeting_id}/recordings`, { headers: { Authorization: `Bearer ${token}` } })
    if (!r.ok) continue
    const m = await r.json()
    const mp4s = (m.recording_files ?? []).filter((f: any) => f.file_type === 'MP4' && f.status === 'completed')
    const best = mp4s.find((f: any) => f.recording_type === 'shared_screen_with_speaker_view') ?? mp4s.sort((a: any, b: any) => b.file_size - a.file_size)[0]
    if (!best) continue
    await db.from('recording_transfers').upsert({ session_id: s.id, meeting_uuid: m.uuid, zoom_file_id: best.id, size: best.file_size }, { onConflict: 'zoom_file_id', ignoreDuplicates: true })
  }
}

/** Move bytes for pending transfers until the time budget runs out; resumes next run from the saved offset. */
export async function pumpTransfers(db: Db, budgetMs = BUDGET_MS) {
  const t0 = Date.now()
  const { data: list } = await db.from('recording_transfers').select('*').eq('status', 'pending').order('created_at').limit(3)
  if (!list?.length) return
  const [zt, dt] = await Promise.all([zoomToken(), driveToken()])
  for (const x of list) {
    // Lease: runs overlap every minute; only one may move a given file (the active run keeps updated_at fresh).
    const { data: got } = await db.from('recording_transfers').update({ updated_at: new Date().toISOString() })
      .eq('id', x.id).eq('status', 'pending').lt('updated_at', new Date(Date.now() - 150_000).toISOString()).select('id')
    if (!got?.length) continue
    try {
      const { data: s } = await db.from('sessions').select('id, student_id, starts_at, subject_id').eq('id', x.session_id).single()
      let upload = x.upload_url as string | null
      if (!upload) {
        const parent = await folder(dt, s.student_id)
        const { data: sub } = s.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
        const name = `${(sub?.title ?? 'Session').replace(/[\\/]/g, '-')} ${s.starts_at.slice(0, 10)}.mp4`
        const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
          method: 'POST',
          headers: { Authorization: `Bearer ${dt}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(x.size) },
          body: JSON.stringify({ name, parents: [parent], appProperties: { student: s.student_id, session: s.id }, copyRequiresWriterPermission: true }),
        })
        upload = r.headers.get('Location')
        if (!upload) throw new Error(`drive_start ${r.status}`)
        await db.from('recording_transfers').update({ upload_url: upload, updated_at: new Date().toISOString() }).eq('id', x.id)
      }
      // The download URL comes fresh from Zoom each run (it redirects to a signed CDN link).
      const meta = await (await fetch(`https://api.zoom.us/v2/meetings/${encodeURIComponent(encodeURIComponent(x.meeting_uuid))}/recordings`, { headers: { Authorization: `Bearer ${zt}` } })).json()
      const file = (meta.recording_files ?? []).find((f: any) => f.id === x.zoom_file_id)
      if (!file?.download_url) throw new Error('zoom_file_gone')
      let offset = Number(x.offset)
      let driveId: string | null = null
      while (offset < x.size && Date.now() - t0 < budgetMs) {
        const end = Math.min(offset + CHUNK, x.size) - 1
        const dl = await fetch(file.download_url, { headers: { Authorization: `Bearer ${zt}`, Range: `bytes=${offset}-${end}` } })
        if (dl.status !== 206 && !(dl.status === 200 && offset === 0 && end === x.size - 1)) throw new Error(`zoom_range ${dl.status}`)
        const bytes = new Uint8Array(await dl.arrayBuffer())
        const put = await fetch(upload, { method: 'PUT', headers: { 'Content-Length': String(bytes.length), 'Content-Range': `bytes ${offset}-${offset + bytes.length - 1}/${x.size}` }, body: bytes })
        if (put.status === 308) {
          const got = put.headers.get('Range')?.match(/-(\d+)$/)
          offset = got ? Number(got[1]) + 1 : offset + bytes.length
        } else if (put.ok) {
          driveId = (await put.json()).id; offset = x.size
        } else throw new Error(`drive_put ${put.status}`)
        await db.from('recording_transfers').update({ offset, updated_at: new Date().toISOString() }).eq('id', x.id)
      }
      if (driveId) {
        await db.from('recording_transfers').update({ status: 'done', drive_id: driveId, updated_at: new Date().toISOString() }).eq('id', x.id)
        await db.from('sessions').update({ recording_drive_id: driveId, recording_url: null, recording_ready_at: new Date().toISOString() }).eq('id', s.id)
        // Copy is safe on Drive: move the Zoom recording to Zoom's trash (recoverable for 30 days).
        await fetch(`https://api.zoom.us/v2/meetings/${encodeURIComponent(encodeURIComponent(x.meeting_uuid))}/recordings?action=trash`, { method: 'DELETE', headers: { Authorization: `Bearer ${zt}` } })
      }
    } catch (e) {
      const attempts = x.attempts + 1
      await db.from('recording_transfers').update({ attempts, error: String((e as Error).message ?? e).slice(0, 500), status: attempts >= 30 ? 'failed' : 'pending', updated_at: new Date().toISOString() }).eq('id', x.id)
    }
    if (Date.now() - t0 >= budgetMs) return
  }
}
