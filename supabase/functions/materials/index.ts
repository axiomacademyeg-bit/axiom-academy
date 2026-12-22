import '../_shared/ops.ts'
// Student materials on Google Drive (neutral account), so they use no Supabase storage.
//   start    → checks the subject/booking belong to the caller, opens a Drive resumable upload; the browser
//              sends the file straight to Google (nothing passes through Supabase).
//   finish   → verifies the uploaded Drive file is the caller's, then records it in public.files.
//   download → streams a file the caller may see (RLS on public.files decides).
//   delete   → removes Drive files the caller may delete (owner student or admin), before the rows go.
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'content-disposition',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''
const MAX = 50 * 1024 * 1024
const TYPES: Record<string, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', zip: 'application/zip',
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const url = env('SUPABASE_URL')
  const asUser = createClient(url, env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const db = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'))
  const body = await req.json().catch(() => ({}))

  try {
    if (body.action === 'start') {
      const name = String(body.name ?? '').slice(0, 255)
      const size = Number(body.size)
      const ext = name.split('.').pop()?.toLowerCase() ?? ''
      const mime = TYPES[ext]
      if (!name || !mime) return json({ error: 'unsupported_type' }, 400)
      if (!(size > 0 && size <= MAX)) return json({ error: 'too_large' }, 400)
      // Staff (admin, or a tutor of this student) may add files to a student's subject: they show as "From Axiom".
      const target = body.student_id && body.student_id !== user.id ? String(body.student_id) : null
      if (target) {
        const { data: isAdmin } = await asUser.rpc('is_admin')
        const { data: isTutor } = await asUser.rpc('is_tutor_of', { p_student: target })
        if (isAdmin !== true && isTutor !== true) return json({ error: 'not_staff' }, 403)
        const { data: sub } = await db.from('subjects').select('id').eq('id', body.subject_id ?? '').eq('student_id', target).maybeSingle()
        if (!sub) return json({ error: 'not_their_subject' }, 403)
        const token = await driveToken()
        const parent = await studentFolder(token, target)
        const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size),
            ...(req.headers.get('Origin') ? { Origin: req.headers.get('Origin')! } : {}),
          },
          body: JSON.stringify({ name, parents: [parent], appProperties: { student: target, subject: sub.id, by: user.id } }),
        })
        const uploadUrl = r.headers.get('Location')
        if (!uploadUrl) return json({ error: 'drive_start_failed' }, 502)
        return json({ uploadUrl, mime })
      }
      // RLS: the caller only sees their own subject/booking.
      // A file belongs to a subject, or to an assignment (whose subject is optional).
      const { data: assignment } = body.assignment_id ? await asUser.from('assignments').select('id, subject_id').eq('id', body.assignment_id).eq('student_id', user.id).maybeSingle() : { data: null }
      if (body.assignment_id && !assignment) return json({ error: 'not_your_assignment' }, 403)
      const { data: subject } = body.subject_id ? await asUser.from('subjects').select('id').eq('id', body.subject_id).eq('student_id', user.id).maybeSingle() : { data: null }
      if (!subject && !assignment) return json({ error: 'not_your_subject' }, 403)
      if (body.session_id) {
        const { data: s } = await asUser.from('sessions').select('id').eq('id', body.session_id).eq('student_id', user.id).maybeSingle()
        if (!s) return json({ error: 'not_your_session' }, 403)
      }
      const token = await driveToken()
      const parent = await studentFolder(token, user.id)
      const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size),
          // Lets the student's browser PUT the bytes directly to this upload URL (CORS is bound to this origin).
          ...(req.headers.get('Origin') ? { Origin: req.headers.get('Origin')! } : {}),
        },
        body: JSON.stringify({ name, parents: [parent], appProperties: { student: user.id, ...(subject ? { subject: subject.id } : {}), ...(assignment ? { assignment: assignment.id } : {}), ...(body.folder_id ? { folder: body.folder_id } : {}) } }),
      })
      const uploadUrl = r.headers.get('Location')
      if (!uploadUrl) return json({ error: 'drive_start_failed' }, 502)
      return json({ uploadUrl, mime })
    }

    if (body.action === 'finish') {
      const id = String(body.drive_id ?? '')
      if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return json({ error: 'bad_id' }, 400)
      const token = await driveToken()
      const meta = await (await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=id,name,size,mimeType,appProperties`, { headers: { Authorization: `Bearer ${token}` } })).json()
      if (meta.appProperties?.by) {
        if (meta.appProperties.by !== user.id || meta.appProperties.subject !== body.subject_id) return json({ error: 'not_your_upload' }, 403)
        const ext = String(meta.name).split('.').pop()?.toLowerCase() ?? ''
        const { data: row, error } = await db.from('files').insert({
          subject_id: body.subject_id, student_id: meta.appProperties.student, from_tutor: true,
          original_name: meta.name, storage_path: `drive:${id}`, mime_type: TYPES[ext] ?? meta.mimeType, size: Number(meta.size),
        }).select().single()
        if (error) return json({ error: error.message }, 400)
        return json({ ok: true, file: row })
      }
      if (meta.appProperties?.student !== user.id || (meta.appProperties?.subject ?? '') !== (body.subject_id ?? '') || (meta.appProperties?.assignment ?? '') !== (body.assignment_id ?? '') || (meta.appProperties?.folder ?? '') !== (body.folder_id ?? '')) return json({ error: 'not_your_upload' }, 403)
      const ext = String(meta.name).split('.').pop()?.toLowerCase() ?? ''
      const { data: row, error } = await db.from('files').insert({
        subject_id: body.subject_id || null, student_id: user.id, session_id: body.session_id || null, assignment_id: body.assignment_id || null, folder_id: body.folder_id || null,
        original_name: meta.name, storage_path: `drive:${id}`, mime_type: TYPES[ext] ?? meta.mimeType, size: Number(meta.size),
      }).select().single()
      if (error) return json({ error: error.message }, 400)
      return json({ ok: true, file: row })
    }

    if (body.action === 'download') {
      const { data: f } = await asUser.from('files').select('storage_path, original_name, mime_type').eq('id', body.file_id).maybeSingle()
      if (!f?.storage_path?.startsWith('drive:')) return json({ error: 'not_found' }, 404)
      const token = await driveToken()
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${f.storage_path.slice(6)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } })
      if (!r.ok || !r.body) return json({ error: 'drive_download_failed' }, 502)
      return new Response(r.body, { headers: { ...CORS, 'Content-Type': f.mime_type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.original_name)}` } })
    }

    if (body.action === 'delete') {
      const ids: string[] = Array.isArray(body.file_ids) ? body.file_ids.slice(0, 500) : []
      if (!ids.length) return json({ ok: true, deleted: 0 })
      const { data: isAdmin } = await asUser.rpc('is_admin')
      const { data: rows } = await asUser.from('files').select('id, student_id, storage_path, from_tutor').in('id', ids)
      const mine = (rows ?? []).filter((x) => x.storage_path.startsWith('drive:') && ((x.student_id === user.id && !x.from_tutor) || isAdmin === true))
      if (!mine.length) return json({ ok: true, deleted: 0 })
      const token = await driveToken()
      for (const x of mine) await fetch(`https://www.googleapis.com/drive/v3/files/${x.storage_path.slice(6)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
      return json({ ok: true, deleted: mine.length })
    }

    return json({ error: 'unknown_action' }, 400)
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500)
  }
})
