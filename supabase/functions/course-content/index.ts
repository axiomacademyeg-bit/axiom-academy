import '../_shared/ops.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { CORS, reply, uuid } from '../_shared/course-api.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const input = await req.json().catch(() => ({}))
  if (!uuid(input.lecture_id)) return reply({ error: 'invalid_input' }, 400)

  const url = Deno.env.get('SUPABASE_URL')!
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: lecture } = await db.from('lectures').select('id,course_id,type,file_path,body,is_preview').eq('id', input.lecture_id).maybeSingle()
  if (!lecture || lecture.type === 'video') return reply({ error: 'not_found' }, 404)

  const { data: course } = await db.from('courses').select('id,status,instructor_id').eq('id', lecture.course_id).maybeSingle()
  if (!course) return reply({ error: 'not_found' }, 404)

  let allowed = course.status === 'published' && Boolean(lecture.is_preview)
  if (!allowed) {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return reply({ error: 'unauthorized' }, 401)
    const client = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!)
    const { data: { user }, error } = await client.auth.getUser(token)
    if (error || !user) return reply({ error: 'unauthorized' }, 401)
    const [{ data: profile }, { data: enrollment }] = await Promise.all([
      db.from('profiles').select('role').eq('id', user.id).maybeSingle(),
      db.from('enrollments').select('id').eq('course_id', lecture.course_id).eq('student_id', user.id).maybeSingle(),
    ])
    allowed = profile?.role === 'admin' || course.instructor_id === user.id || Boolean(enrollment)
  }
  if (!allowed) return reply({ error: 'forbidden' }, 403)
  if (lecture.type === 'text') return reply({ type: 'text', body: lecture.body ?? '' })
  if (!lecture.file_path) return reply({ error: 'file_missing' }, 404)
  const { data, error } = await db.storage.from('course-files').createSignedUrl(lecture.file_path, 600)
  if (error || !data) return reply({ error: 'file_missing' }, 404)
  return reply({ type: 'pdf', url: data.signedUrl, expires_in: 600 })
})
