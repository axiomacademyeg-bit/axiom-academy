import { courseRequest, reply, uuid } from '../_shared/course-api.ts'

async function driveToken() {
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({
    client_id: Deno.env.get('GOOGLE_DRIVE_CLIENT_ID') ?? '', client_secret: Deno.env.get('GOOGLE_DRIVE_CLIENT_SECRET') ?? '', refresh_token: Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN') ?? '', grant_type: 'refresh_token',
  }) })
  const data = await response.json() as { access_token?: string }
  if (!data.access_token) throw new Error('drive_auth')
  return data.access_token
}
async function courseFolder(token: string) {
  const headers = { Authorization: `Bearer ${token}` }
  const q = "name = 'Axiom Courses' and mimeType = 'application/vnd.google-apps.folder' and trashed = false and 'root' in parents"
  const found = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`, { headers })
  const data = await found.json() as { files?: { id: string }[] }
  if (data.files?.[0]?.id) return data.files[0].id
  const made = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Axiom Courses', mimeType: 'application/vnd.google-apps.folder' }) })
  return ((await made.json()) as { id: string }).id
}

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  if (auth.role !== 'tutor' && auth.role !== 'admin') return reply({ error: 'forbidden' }, 403)
  const input = await req.json().catch(() => ({}))
  if (!uuid(input.course_id) || !uuid(input.lecture_id)) return reply({ error: 'invalid_input' }, 400)
  const [{ data: course }, { data: lecture }] = await Promise.all([
    auth.db.from('courses').select('id,instructor_id,status').eq('id', input.course_id).maybeSingle(),
    auth.db.from('lectures').select('id,course_id,type').eq('id', input.lecture_id).maybeSingle(),
  ])
  if (!course || !lecture || lecture.course_id !== course.id || course.status !== 'draft' || (auth.role !== 'admin' && course.instructor_id !== auth.userId)) return reply({ error: 'forbidden' }, 403)
  try {
    if (input.action === 'attach_pdf' && lecture.type === 'pdf') {
      const path = String(input.path ?? '')
      if (!path.startsWith(`${course.id}/${lecture.id}/`) || path.length > 300) return reply({ error: 'invalid_path' }, 400)
      const name = path.split('/').at(-1)!
      const { data: files } = await auth.db.storage.from('course-files').list(`${course.id}/${lecture.id}`, { search: name, limit: 10 })
      if (!files?.some((f) => f.name === name)) return reply({ error: 'file_missing' }, 404)
      const { error } = await auth.db.from('lectures').update({ file_path: path }).eq('id', lecture.id)
      return reply(error ? { error: 'save_failed' } : { ok: true }, error ? 500 : 200)
    }
    if (lecture.type !== 'video') return reply({ error: 'wrong_type' }, 400)
    if (input.action === 'start_video') {
      const name = String(input.name ?? '').slice(0, 200)
      const size = Number(input.size)
      if (!/\.mp4$/i.test(name) || !Number.isFinite(size) || size <= 0 || size > 5 * 1024 ** 3) return reply({ error: 'invalid_video' }, 400)
      const token = await driveToken(); const parent = await courseFolder(token)
      const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', { method: 'POST', headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'video/mp4', 'X-Upload-Content-Length': String(size),
        ...(req.headers.get('Origin') ? { Origin: req.headers.get('Origin')! } : {}),
      }, body: JSON.stringify({ name, parents: [parent], appProperties: { course: course.id, lecture: lecture.id, instructor: auth.userId }, copyRequiresWriterPermission: true }) })
      const uploadUrl = response.headers.get('Location')
      if (!uploadUrl) return reply({ error: 'drive_start_failed' }, 502)
      return reply({ uploadUrl, chunk_bytes: 8 * 1024 * 1024 })
    }
    if (input.action === 'finish_video') {
      const id = String(input.drive_id ?? '')
      if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return reply({ error: 'invalid_id' }, 400)
      const token = await driveToken()
      const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,size,mimeType,appProperties`, { headers: { Authorization: `Bearer ${token}` } })
      if (!response.ok) return reply({ error: 'file_missing' }, 404)
      const meta = await response.json() as { id?: string; size?: string; mimeType?: string; appProperties?: Record<string,string> }
      if (meta.appProperties?.course !== course.id || meta.appProperties?.lecture !== lecture.id || meta.appProperties?.instructor !== auth.userId || meta.mimeType !== 'video/mp4' || !Number(meta.size)) return reply({ error: 'not_your_upload' }, 403)
      const { error } = await auth.db.from('lectures').update({ video_key: id }).eq('id', lecture.id)
      return reply(error ? { error: 'save_failed' } : { ok: true }, error ? 500 : 200)
    }
    return reply({ error: 'unknown_action' }, 400)
  } catch { return reply({ error: 'upload_failed' }, 502) }
})
