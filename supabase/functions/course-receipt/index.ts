import '../_shared/ops.ts'
import { courseRequest, reply, uuid } from '../_shared/course-api.ts'
import { adminCard } from '../_shared/admin-card.ts'
import { routeAlert } from '../_shared/admin-alerts.ts'
import { notifyAdmin } from '../_shared/relay.ts'

Deno.serve(async (req) => {
  const auth = await courseRequest(req)
  if (auth instanceof Response) return auth
  const input = await req.json().catch(() => ({}))
  if (!uuid(input.order_id) || typeof input.receipt_path !== 'string' || !input.receipt_path.startsWith(`${auth.userId}/${input.order_id}/`) || input.receipt_path.length > 300 || !['vodafone_cash', 'instapay'].includes(input.payment_method)) return reply({ error: 'invalid_input' }, 400)
  const { data: order } = await auth.db.from('course_orders').select('id,course_id,student_id,status,amount_egp').eq('id', input.order_id).eq('student_id', auth.userId).maybeSingle()
  if (!order || !['pending', 'awaiting_receipt'].includes(order.status) || Number(order.amount_egp) <= 0) return reply({ error: 'order_unavailable' }, 404)
  const file = input.receipt_path.split('/').at(-1)
  const { data: objects, error: listError } = await auth.db.storage.from('course-receipts').list(`${auth.userId}/${input.order_id}`, { search: file, limit: 10 })
  if (listError || !objects?.some((o) => o.name === file)) return reply({ error: 'receipt_missing' }, 400)
  const { data: changed, error } = await auth.db.from('course_orders').update({ receipt_path: input.receipt_path, payment_method: input.payment_method, status: 'awaiting_receipt' }).eq('id', order.id).in('status', ['pending', 'awaiting_receipt']).select('id')
  if (error || !changed?.length) return reply({ error: 'receipt_failed' }, 409)
  const [{ data: course }, { data: student }] = await Promise.all([
    auth.db.from('courses').select('title').eq('id', order.course_id).single(),
    auth.db.from('profiles').select('full_name').eq('id', auth.userId).single(),
  ])
  const card = adminCard({ icon: '💳', title: 'إيصال كورس للمراجعة', rows: [['الطالب', student?.full_name], ['الكورس', course?.title], ['المبلغ', `${order.amount_egp} EGP`]], ask: 'راجع الإيصال ووافق أو ارفض من لوحة التحكم', link: `https://axiomacademyeg.com/admin/courses?order=${order.id}` })
  await auth.db.from('course_events').insert({ course_id: order.course_id, user_id: auth.userId, event_name: 'receipt_uploaded', meta: { order_id: order.id, method: input.payment_method } })
  if (routeAlert(card).level === 'send') await notifyAdmin(auth.db, card)
  return reply({ ok: true })
})
