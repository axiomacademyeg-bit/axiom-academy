import '../_shared/ops.ts'
import { courseRequest, reply, uuid } from '../_shared/course-api.ts'
import { nextCourseProgress } from '../_shared/course-rules.ts'

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  const input = await req.json().catch(() => ({}))
  if (!uuid(input.lecture_id) || !Number.isFinite(input.position_seconds) || input.position_seconds < 0) return reply({ error: 'invalid_input' }, 400)
  const { data: lecture } = await auth.db.from('lectures').select('id,course_id,type,duration_seconds').eq('id', input.lecture_id).maybeSingle()
  if (!lecture) return reply({ error: 'not_found' }, 404)
  const { data: enrollment } = await auth.db.from('enrollments').select('id').eq('course_id', lecture.course_id).eq('student_id', auth.userId).maybeSingle()
  if (!enrollment) return reply({ error: 'not_enrolled' }, 403)
  const { data: prev } = await auth.db.from('lecture_progress').select('seconds_watched,position_seconds,completed_at,updated_at').eq('lecture_id', lecture.id).eq('student_id', auth.userId).maybeSingle()
  const elapsed = prev ? (Date.now() - Date.parse(prev.updated_at)) / 1000 : 15
  if (prev && elapsed < 5) return reply({ error: 'rate_limited' }, 429)
  const next = nextCourseProgress({ type: lecture.type, duration: lecture.duration_seconds, position: input.position_seconds,
    complete: input.complete === true, previousPosition: Number(prev?.position_seconds ?? 0), previousWatched: Number(prev?.seconds_watched ?? 0),
    elapsedSeconds: elapsed, alreadyCompleted: Boolean(prev?.completed_at) })
  const { error } = await auth.db.from('lecture_progress').upsert({ student_id: auth.userId, lecture_id: lecture.id, seconds_watched: next.watched,
    position_seconds: next.position, completed_at: next.completed ? (prev?.completed_at ?? new Date().toISOString()) : null, updated_at: new Date().toISOString() })
  if (error) return reply({ error: 'save_failed' }, 500)
  return reply({ position_seconds: next.position, seconds_watched: next.watched, completed: next.completed })
})
