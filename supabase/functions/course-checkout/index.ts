import '../_shared/ops.ts'
import { courseRequest, reply, uuid } from '../_shared/course-api.ts'

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  if (auth.role !== 'student') return reply({ error: 'student_only' }, 403)
  const input = await req.json().catch(() => ({}))
  if (input.action === 'cancel') {
    if (!uuid(input.order_id)) return reply({ error: 'invalid_input' }, 400)
    const { data, error } = await auth.db.rpc('cancel_course_order', { p_student: auth.userId, p_order: input.order_id })
    return reply(error || !data ? { error: 'cancel_failed' } : { ok: true }, error || !data ? 409 : 200)
  }
  if (!uuid(input.course_id) || (input.coupon_code != null && (typeof input.coupon_code !== 'string' || input.coupon_code.length > 32))) return reply({ error: 'invalid_input' }, 400)
  const refCode = typeof input.ref_code === 'string' && input.ref_code.trim() ? input.ref_code.trim().slice(0, 32) : null
  const { data, error } = await auth.db.rpc('create_course_order', {
    p_student: auth.userId,
    p_course: input.course_id,
    p_code: input.coupon_code?.trim() || null,
    p_ref: refCode,
  })
  if (error) return reply({ error: error.message.includes('invalid_coupon') ? 'invalid_coupon' : error.message.includes('already_enrolled') ? 'already_enrolled' : 'checkout_failed' }, 400)
  const order = data?.[0]
  if (!order) return reply({ error: 'checkout_failed' }, 500)
  // Record funnel analytics server-side (never client-forged).
  await auth.db.from('course_events').insert([
    { course_id: input.course_id, user_id: auth.userId, event_name: 'checkout_start', meta: { order_id: order.order_id, amount_egp: order.amount_egp, ref: refCode } },
    ...(order.order_status === 'paid'
      ? [{ course_id: input.course_id, user_id: auth.userId, event_name: 'purchase_paid', meta: { order_id: order.order_id, amount_egp: order.amount_egp } }]
      : []),
  ])
  const { data: settings } = await auth.db.from('assistant_state').select('key,value').in('key', ['payment_vodafone_cash', 'payment_instapay'])
  const get = (key: string) => String(settings?.find((s) => s.key === key)?.value ?? '').trim()
  return reply({ order_id: order.order_id, amount_egp: order.amount_egp, status: order.order_status,
    payment: order.order_status === 'paid' ? null : { vodafone_cash: get('payment_vodafone_cash'), instapay: get('payment_instapay') } })
})
