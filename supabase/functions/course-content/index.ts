import { courseRequest, reply, uuid } from '../_shared/course-api.ts'

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  const input = await req.json().catch(() => ({}))
  if (!uuid(input.lecture_id)) return reply({ error: 'invalid_input' }, 400)
  const { data: lecture } = await auth.db.from('lectures').select('id,course_id,type,file_path,body,is_preview').eq('id', input.lecture_id).maybeSingle()
  if (!lecture || lecture.type === 'video') return reply({ error: 'not_found' }, 404)
  const [{ data: course }, { data: enrollment }] = await Promise.all([
    auth.db.from('courses').select('id,status,instructor_id').eq('id', lecture.course_id).maybeSingle(),
    auth.db.from('enrollments').select('id').eq('course_id', lecture.course_id).eq('student_id', auth.userId).maybeSingle(),
  ])
  const allowed = auth.role === 'admin' || course?.instructor_id === auth.userId || Boolean(enrollment) || (course?.status === 'published' && lecture.is_preview)
  if (!allowed) return reply({ error: 'forbidden' }, 403)
  if (lecture.type === 'text') return reply({ type: 'text', body: lecture.body ?? '' })
  if (!lecture.file_path) return reply({ error: 'file_missing' }, 404)
  const { data, error } = await auth.db.storage.from('course-files').createSignedUrl(lecture.file_path, 600)
  if (error || !data) return reply({ error: 'file_missing' }, 404)
  return reply({ type: 'pdf', url: data.signedUrl, expires_in: 600 })
})
