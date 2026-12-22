import '../_shared/ops.ts'
import { courseRequest, reply, uuid } from '../_shared/course-api.ts'
import { adminCard } from '../_shared/admin-card.ts'
import { routeAlert } from '../_shared/admin-alerts.ts'
import { notifyAdmin } from '../_shared/relay.ts'
import { scanCourseText } from '../_shared/course-qa-filter.ts'

async function sendAdminCard(db: Parameters<typeof notifyAdmin>[0], card: string) {
  if (routeAlert(card).level === 'send') await notifyAdmin(db, card)
}

function firstNameOf(fullName: string | null | undefined, fallback = 'Student'): string {
  const clean = (fullName ?? '').trim()
  if (!clean) return fallback
  return clean.split(/\s+/)[0].slice(0, 40)
}

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  const input = await req.json().catch(() => ({}))
  const action = input.action

  if (action === 'upsert_review') {
    if (!uuid(input.course_id)) return reply({ error: 'invalid_course_id' }, 400)
    const rating = Number(input.rating)
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return reply({ error: 'invalid_rating' }, 400)
    const comment = typeof input.comment === 'string' ? input.comment.trim().slice(0, 1500) : ''
    if (comment) {
      const violation = scanCourseText(comment)
      if (violation) return reply({ error: 'contact_or_price_blocked', reason: violation }, 422)
    }

    const { data: enrollment } = await auth.db
      .from('enrollments')
      .select('id')
      .eq('course_id', input.course_id)
      .eq('student_id', auth.userId)
      .maybeSingle()
    if (!enrollment) return reply({ error: 'not_enrolled' }, 403)

    const [{ data: lectures }, { data: progress }, { data: profile }] = await Promise.all([
      auth.db.from('lectures').select('id').eq('course_id', input.course_id),
      auth.db.from('lecture_progress').select('lecture_id,completed_at').eq('student_id', auth.userId).not('completed_at', 'is', null),
      auth.db.from('profiles').select('full_name').eq('id', auth.userId).maybeSingle(),
    ])
    const total = (lectures ?? []).length
    const ids = new Set((lectures ?? []).map((l) => l.id))
    const completed = (progress ?? []).filter((p) => ids.has(p.lecture_id)).length
    if (total === 0 || completed / total < 0.2) {
      return reply({ error: 'progress_below_20', completed, total }, 403)
    }

    const { data: review, error } = await auth.db
      .from('course_reviews')
      .upsert(
        {
          course_id: input.course_id,
          student_id: auth.userId,
          student_first_name: firstNameOf(profile?.full_name, 'Student'),
          rating,
          comment: comment || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'course_id,student_id' },
      )
      .select('id,course_id,student_first_name,rating,comment,created_at,updated_at')
      .single()
    if (error || !review) return reply({ error: 'review_save_failed' }, 500)
    return reply({ ok: true, review })
  }

  if (action === 'report_review') {
    if (!uuid(input.review_id)) return reply({ error: 'invalid_review_id' }, 400)
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : 'Reported by user'
    const { data: rev, error } = await auth.db
      .from('course_reviews')
      .update({ reported: true, report_reason: reason, updated_at: new Date().toISOString() })
      .eq('id', input.review_id)
      .select('id,course_id,rating,comment')
      .maybeSingle()
    if (error || !rev) return reply({ error: 'review_not_found' }, 404)
    const { data: course } = await auth.db.from('courses').select('title').eq('id', rev.course_id).maybeSingle()
    await auth.db.from('course_audit_logs').insert({
      course_id: rev.course_id,
      actor_id: auth.userId,
      event: 'review_reported',
      detail: { review_id: rev.id, reason },
    })
    await sendAdminCard(
      auth.db,
      adminCard({
        icon: '🚩',
        title: 'بلاغ على تقييم كورس',
        rows: [
          ['الكورس', course?.title],
          ['التقييم', `${rev.rating}/5`],
          ['السبب', reason],
        ],
        ask: 'راجع التقييم واخفيه لو مخالف',
        link: 'https://axiomacademyeg.com/admin/courses',
      }),
    )
    return reply({ ok: true })
  }

  if (action === 'ask_question') {
    if (!uuid(input.course_id)) return reply({ error: 'invalid_course_id' }, 400)
    const body = typeof input.body === 'string' ? input.body.trim().slice(0, 2000) : ''
    if (body.length < 5) return reply({ error: 'question_too_short' }, 400)
    const violation = scanCourseText(body)
    if (violation) return reply({ error: 'contact_or_price_blocked', reason: violation }, 422)

    const [{ data: course }, { data: enrollment }, { data: profile }] = await Promise.all([
      auth.db.from('courses').select('id,instructor_id,instructor_display_name').eq('id', input.course_id).maybeSingle(),
      auth.db.from('enrollments').select('id').eq('course_id', input.course_id).eq('student_id', auth.userId).maybeSingle(),
      auth.db.from('profiles').select('full_name').eq('id', auth.userId).maybeSingle(),
    ])
    if (!course) return reply({ error: 'course_not_found' }, 404)
    const isInstructor = course.instructor_id === auth.userId
    if (!enrollment && !isInstructor && auth.role !== 'admin') return reply({ error: 'forbidden' }, 403)

    const lectureId = uuid(input.lecture_id) ? input.lecture_id : null
    if (lectureId) {
      const { data: lec } = await auth.db.from('lectures').select('id').eq('id', lectureId).eq('course_id', input.course_id).maybeSingle()
      if (!lec) return reply({ error: 'invalid_lecture_id' }, 400)
    }

    const authorName = isInstructor
      ? firstNameOf(course.instructor_display_name || profile?.full_name, 'Instructor')
      : auth.role === 'admin'
        ? 'Axiom Team'
        : firstNameOf(profile?.full_name, 'Student')

    const { data: question, error } = await auth.db
      .from('course_questions')
      .insert({
        course_id: input.course_id,
        lecture_id: lectureId,
        author_id: auth.userId,
        author_name: authorName,
        body,
      })
      .select('id,course_id,lecture_id,author_name,body,created_at')
      .single()
    if (error || !question) return reply({ error: 'question_save_failed' }, 500)
    return reply({ ok: true, question })
  }

  if (action === 'post_answer') {
    if (!uuid(input.question_id)) return reply({ error: 'invalid_question_id' }, 400)
    const body = typeof input.body === 'string' ? input.body.trim().slice(0, 2000) : ''
    if (body.length < 2) return reply({ error: 'answer_too_short' }, 400)
    const violation = scanCourseText(body)
    if (violation) return reply({ error: 'contact_or_price_blocked', reason: violation }, 422)

    const { data: question } = await auth.db
      .from('course_questions')
      .select('id,course_id,hidden')
      .eq('id', input.question_id)
      .maybeSingle()
    if (!question || question.hidden) return reply({ error: 'question_not_found' }, 404)

    const [{ data: course }, { data: enrollment }, { data: profile }] = await Promise.all([
      auth.db.from('courses').select('id,instructor_id,instructor_display_name').eq('id', question.course_id).maybeSingle(),
      auth.db.from('enrollments').select('id').eq('course_id', question.course_id).eq('student_id', auth.userId).maybeSingle(),
      auth.db.from('profiles').select('full_name').eq('id', auth.userId).maybeSingle(),
    ])
    if (!course) return reply({ error: 'course_not_found' }, 404)
    const isInstructor = course.instructor_id === auth.userId
    if (!enrollment && !isInstructor && auth.role !== 'admin') return reply({ error: 'forbidden' }, 403)

    const authorRole = auth.role === 'admin' ? 'admin' : isInstructor ? 'tutor' : 'student'
    const authorName = authorRole === 'admin'
      ? 'Axiom Team'
      : authorRole === 'tutor'
        ? firstNameOf(course.instructor_display_name || profile?.full_name, 'Instructor')
        : firstNameOf(profile?.full_name, 'Student')

    const { data: answer, error } = await auth.db
      .from('course_answers')
      .insert({
        question_id: question.id,
        author_id: auth.userId,
        author_role: authorRole,
        author_name: authorName,
        body,
      })
      .select('id,question_id,author_role,author_name,body,created_at')
      .single()
    if (error || !answer) return reply({ error: 'answer_save_failed' }, 500)
    return reply({ ok: true, answer })
  }

  if (action === 'request_refund') {
    if (!uuid(input.course_id)) return reply({ error: 'invalid_course_id' }, 400)
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 1000) : ''
    let query = auth.db
      .from('course_orders')
      .select('id,course_id,amount_egp,status')
      .eq('student_id', auth.userId)
      .eq('course_id', input.course_id)
      .eq('status', 'paid')
    if (uuid(input.order_id)) query = query.eq('id', input.order_id)
    const { data: order } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (!order || Number(order.amount_egp) <= 0) return reply({ error: 'paid_order_not_found' }, 404)

    const [{ data: course }, { data: student }] = await Promise.all([
      auth.db.from('courses').select('title').eq('id', order.course_id).maybeSingle(),
      auth.db.from('profiles').select('full_name').eq('id', auth.userId).maybeSingle(),
    ])
    await auth.db.from('course_audit_logs').insert({
      course_id: order.course_id,
      actor_id: auth.userId,
      event: 'refund_requested',
      detail: { order_id: order.id, amount_egp: order.amount_egp, reason: reason || null },
    })
    await sendAdminCard(
      auth.db,
      adminCard({
        icon: '💸',
        title: 'طلب استرداد لكورس',
        rows: [
          ['الطالب', student?.full_name],
          ['الكورس', course?.title],
          ['المبلغ', `${order.amount_egp} EGP`],
          ['السبب', reason || null],
        ],
        ask: 'راجع الطلب وقرر من لوحة التحكم',
        link: `https://axiomacademyeg.com/admin/courses?order=${order.id}`,
      }),
    )
    return reply({ ok: true })
  }

  return reply({ error: 'unknown_action' }, 400)
})
