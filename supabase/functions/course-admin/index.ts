import { courseRequest, reply, uuid } from '../_shared/course-api.ts'
import { adminCard } from '../_shared/admin-card.ts'
import { notifyAdmin } from '../_shared/relay.ts'
import { courseVisibilityTransition, orderTransition } from '../_shared/course-rules.ts'

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  const input = await req.json().catch(() => ({}))
  const action = input.action
  if (action === 'submit_course') {
    if (auth.role !== 'tutor' || !uuid(input.course_id)) return reply({ error: 'forbidden' }, 403)
    const { data: draft } = await auth.db.from('courses').select('id,title,description,learning_points,cover_path').eq('id', input.course_id).eq('instructor_id', auth.userId).eq('status', 'draft').maybeSingle()
    if (!draft || !draft.description?.trim() || !draft.learning_points?.length || !draft.cover_path) return reply({ error: 'course_incomplete' }, 400)
    const { data: lessons } = await auth.db.from('lectures').select('id,type,video_key,file_path,body').eq('course_id', input.course_id)
    if (!lessons?.length || lessons.some((l) => l.type === 'video' && !l.video_key || l.type === 'pdf' && !l.file_path || l.type === 'text' && !l.body?.trim())) return reply({ error: 'lessons_incomplete' }, 400)
    const { data: course, error } = await auth.db.from('courses').update({ status: 'in_review', rejection_note: null, updated_at: new Date().toISOString() }).eq('id', input.course_id).eq('instructor_id', auth.userId).eq('status', 'draft').select('id,title').maybeSingle()
    if (error || !course) return reply({ error: 'submit_failed' }, 409)
    await auth.db.from('course_audit_logs').insert({ course_id: course.id, actor_id: auth.userId, event: 'submitted' })
    await notifyAdmin(auth.db, adminCard({ icon: '📚', title: 'كورس جديد للمراجعة', rows: [['الكورس', course.title]], ask: 'راجع المحتوى وانشره أو اكتب سبب الرفض', link: `https://axiomacademyeg.com/admin/courses?course=${course.id}` }))
    return reply({ ok: true })
  }
  if (auth.role !== 'admin') return reply({ error: 'forbidden' }, 403)
  if (action === 'set_featured') {
    if (!uuid(input.course_id) || typeof input.featured !== 'boolean') return reply({ error: 'invalid_input' }, 400)
    const { data: changed, error } = await auth.db.from('courses').update({ featured: input.featured, updated_at: new Date().toISOString() })
      .eq('id', input.course_id).select('id')
    if (error || !changed?.length) return reply({ error: 'update_failed' }, 409)
    await auth.db.from('course_audit_logs').insert({ course_id: input.course_id, actor_id: auth.userId, event: input.featured ? 'featured' : 'unfeatured' })
    return reply({ ok: true })
  }
  if (['archive_course', 'unarchive_course'].includes(action)) {
    if (!uuid(input.course_id)) return reply({ error: 'invalid_input' }, 400)
    const { data: course } = await auth.db.from('courses').select('id,status').eq('id', input.course_id).maybeSingle()
    const target = courseVisibilityTransition(action, course?.status ?? '')
    if (!target) return reply({ error: 'invalid_state' }, 409)
    const { data: changed, error } = await auth.db.from('courses').update({ status: target, updated_at: new Date().toISOString() })
      .eq('id', input.course_id).eq('status', course!.status).select('id')
    if (error || !changed?.length) return reply({ error: 'update_failed' }, 409)
    await auth.db.from('course_audit_logs').insert({ course_id: input.course_id, actor_id: auth.userId, event: target })
    return reply({ ok: true })
  }
  if (['approve_order', 'reject_order', 'refund_order'].includes(action)) {
    if (!uuid(input.order_id)) return reply({ error: 'invalid_input' }, 400)
    const { data: order } = await auth.db.from('course_orders').select('id,course_id,student_id,status,receipt_path,amount_egp').eq('id', input.order_id).maybeSingle()
    if (!order) return reply({ error: 'not_found' }, 404)
    const target = orderTransition(action, order.status, Boolean(order.receipt_path))
    if (!target) return reply({ error: 'invalid_state' }, 409)
    const { data: changed, error } = await auth.db.from('course_orders').update({ status: target, reviewed_by: auth.userId,
      paid_at: target === 'paid' ? new Date().toISOString() : undefined, admin_note: typeof input.note === 'string' ? input.note.slice(0, 1000) : null })
      .eq('id', order.id).eq('status', order.status).select('id')
    if (error || !changed?.length) return reply({ error: 'update_failed' }, 409)
    if (target === 'refunded') {
      await auth.db.from('enrollments').delete().eq('order_id', order.id)
      await auth.db.from('payments').update({ status: 'refunded' }).eq('student_id', order.student_id).eq('package', `COURSE-${order.id}`)
    }
    await auth.db.from('course_audit_logs').insert({ course_id: order.course_id, order_id: order.id, actor_id: auth.userId, event: target, detail: { note: input.note ?? null } })
    return reply({ ok: true })
  }
  if (['approve_course', 'reject_course'].includes(action)) {
    if (!uuid(input.course_id) || (action === 'reject_course' && (!input.note || typeof input.note !== 'string'))) return reply({ error: 'invalid_input' }, 400)
    const approved = action === 'approve_course'
    const { data: changed, error } = await auth.db.from('courses').update({ status: approved ? 'published' : 'draft', rejection_note: approved ? null : input.note.slice(0, 1000),
      published_at: approved ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq('id', input.course_id).eq('status', 'in_review').select('id')
    if (error || !changed?.length) return reply({ error: 'update_failed' }, 409)
    await auth.db.from('course_audit_logs').insert({ course_id: input.course_id, actor_id: auth.userId, event: approved ? 'published' : 'rejected', detail: { note: input.note ?? null } })
    return reply({ ok: true })
  }
  if (['grant_access', 'revoke_access'].includes(action)) {
    if (!uuid(input.course_id) || !uuid(input.student_id)) return reply({ error: 'invalid_input' }, 400)
    const result = action === 'grant_access'
      ? await auth.db.from('enrollments').upsert({ course_id: input.course_id, student_id: input.student_id, source: 'admin' }, { onConflict: 'student_id,course_id', ignoreDuplicates: true })
      : await auth.db.from('enrollments').delete().eq('course_id', input.course_id).eq('student_id', input.student_id)
    if (result.error) return reply({ error: 'update_failed' }, 500)
    const { count } = await auth.db.from('enrollments').select('id', { count: 'exact', head: true }).eq('course_id', input.course_id)
    await auth.db.from('courses').update({ students_count: count ?? 0 }).eq('id', input.course_id)
    await auth.db.from('course_audit_logs').insert({ course_id: input.course_id, actor_id: auth.userId, event: action, detail: { student_id: input.student_id } })
    return reply({ ok: true })
  }
  return reply({ error: 'unknown_action' }, 400)
})
