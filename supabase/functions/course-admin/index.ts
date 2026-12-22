import '../_shared/ops.ts'
import { courseRequest, reply, uuid } from '../_shared/course-api.ts'
import { adminCard } from '../_shared/admin-card.ts'
import { routeAlert } from '../_shared/admin-alerts.ts'
import { notifyAdmin } from '../_shared/relay.ts'
import { courseVisibilityTransition, orderTransition } from '../_shared/course-rules.ts'

async function sendAdminCard(db: Parameters<typeof notifyAdmin>[0], card: string) {
  if (routeAlert(card).level === 'send') await notifyAdmin(db, card)
}

const csvCell = (value: unknown) => {
  const s = String(value ?? '').replace(/\r?\n/g, ' ')
  return `"${s.replace(/"/g, '""')}"`
}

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
    await sendAdminCard(auth.db, adminCard({ icon: '📚', title: 'كورس جديد للمراجعة', rows: [['الكورس', course.title]], ask: 'راجع المحتوى وانشره أو اكتب سبب الرفض', link: `https://axiomacademyeg.com/admin/courses?course=${course.id}` }))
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

  if (action === 'update_course_pricing') {
    if (!uuid(input.course_id)) return reply({ error: 'invalid_input' }, 400)
    const price = Number(input.price_egp)
    if (!Number.isFinite(price) || price < 0) return reply({ error: 'invalid_price' }, 400)
    const patch: Record<string, unknown> = { price_egp: price, updated_at: new Date().toISOString() }
    if ('compare_at_price_egp' in input) {
      const cmp = input.compare_at_price_egp === null || input.compare_at_price_egp === '' ? null : Number(input.compare_at_price_egp)
      if (cmp !== null && (!Number.isFinite(cmp) || cmp < price)) return reply({ error: 'invalid_compare_price' }, 400)
      patch.compare_at_price_egp = cmp
    }
    if ('launch_price_egp' in input) {
      const lp = input.launch_price_egp === null || input.launch_price_egp === '' ? null : Number(input.launch_price_egp)
      if (lp !== null && (!Number.isFinite(lp) || lp < 0 || lp > price)) return reply({ error: 'invalid_launch_price' }, 400)
      patch.launch_price_egp = lp
    }
    if ('launch_price_starts_at' in input) patch.launch_price_starts_at = input.launch_price_starts_at || null
    if ('launch_price_ends_at' in input) patch.launch_price_ends_at = input.launch_price_ends_at || null
    if ('instructor_share_percent' in input) {
      const share = input.instructor_share_percent === null || input.instructor_share_percent === '' ? null : Number(input.instructor_share_percent)
      if (share !== null && (!Number.isFinite(share) || share < 0 || share > 100)) return reply({ error: 'invalid_share' }, 400)
      patch.instructor_share_percent = share
    }
    const { data: changed, error } = await auth.db.from('courses').update(patch).eq('id', input.course_id).select('id')
    if (error || !changed?.length) return reply({ error: 'update_failed' }, 409)
    await auth.db.from('course_audit_logs').insert({ course_id: input.course_id, actor_id: auth.userId, event: 'pricing_updated', detail: patch })
    return reply({ ok: true })
  }

  if (action === 'create_coupon') {
    const code = String(input.code ?? '').trim().toUpperCase()
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return reply({ error: 'invalid_code' }, 400)
    const percentOff = input.percent_off != null && input.percent_off !== '' ? Number(input.percent_off) : null
    const amountOff = input.amount_off != null && input.amount_off !== '' ? Number(input.amount_off) : null
    if ((percentOff === null) === (amountOff === null)) return reply({ error: 'invalid_discount' }, 400)
    if (percentOff !== null && (!Number.isFinite(percentOff) || percentOff <= 0 || percentOff > 100)) return reply({ error: 'invalid_discount' }, 400)
    if (amountOff !== null && (!Number.isFinite(amountOff) || amountOff <= 0)) return reply({ error: 'invalid_discount' }, 400)
    const maxUses = input.max_uses != null && input.max_uses !== '' ? Math.floor(Number(input.max_uses)) : null
    if (maxUses !== null && (!Number.isFinite(maxUses) || maxUses < 1)) return reply({ error: 'invalid_max_uses' }, 400)
    const courseId = input.course_id && uuid(input.course_id) ? input.course_id : null
    const expiresAt = typeof input.expires_at === 'string' && input.expires_at.trim() ? new Date(input.expires_at).toISOString() : null
    const { data, error } = await auth.db.from('coupons').insert({
      code,
      percent_off: percentOff,
      amount_off: amountOff,
      max_uses: maxUses,
      course_id: courseId,
      expires_at: expiresAt,
      active: true,
    }).select('id,code').single()
    if (error || !data) return reply({ error: error?.code === '23505' ? 'code_exists' : 'create_failed' }, 409)
    await auth.db.from('course_audit_logs').insert({ course_id: courseId, actor_id: auth.userId, event: 'coupon_created', detail: { code } })
    return reply({ ok: true, coupon: data })
  }

  if (action === 'toggle_coupon') {
    if (!uuid(input.coupon_id) || typeof input.active !== 'boolean') return reply({ error: 'invalid_input' }, 400)
    const { error } = await auth.db.from('coupons').update({ active: input.active }).eq('id', input.coupon_id)
    if (error) return reply({ error: 'update_failed' }, 409)
    return reply({ ok: true })
  }

  if (action === 'set_banner') {
    const active = Boolean(input.active)
    const textEn = String(input.text_en ?? '').trim().slice(0, 200)
    const textAr = String(input.text_ar ?? '').trim().slice(0, 200)
    const href = typeof input.href === 'string' && input.href.startsWith('/') ? input.href.slice(0, 200) : '/courses'
    const value = JSON.stringify({ active, text_en: textEn, text_ar: textAr, href })
    const { error } = await auth.db.from('assistant_state').upsert({ key: 'course_site_banner', value, updated_at: new Date().toISOString() })
    return reply(error ? { error: 'save_failed' } : { ok: true }, error ? 500 : 200)
  }

  if (action === 'set_recap_course_link') {
    const enabled = input.enabled === true ? 'true' : 'false'
    const rawUrl = typeof input.url === 'string' && /^https:\/\/axiomacademyeg\.com\/courses(\/[\w-]+)?$/.test(input.url.trim())
      ? input.url.trim()
      : 'https://axiomacademyeg.com/courses'
    const now = new Date().toISOString()
    const { error } = await auth.db.from('assistant_state').upsert([
      { key: 'course_recap_link_enabled', value: enabled, updated_at: now },
      { key: 'course_recap_url', value: rawUrl, updated_at: now },
    ])
    return reply(error ? { error: 'save_failed' } : { ok: true }, error ? 500 : 200)
  }

  if (action === 'get_marketing_settings') {
    const { data } = await auth.db.from('assistant_state').select('key,value').in('key', ['course_site_banner', 'course_recap_link_enabled', 'course_recap_url', 'course_refund_policy'])
    const get = (k: string, fb: string) => data?.find((r) => r.key === k)?.value ?? fb
    let banner = { active: false, text_en: '', text_ar: '', href: '/courses' }
    try { banner = { ...banner, ...JSON.parse(get('course_site_banner', '{}')) } } catch { /* ignore */ }
    let refundPolicy = { en: '', ar: '' }
    try { refundPolicy = { ...refundPolicy, ...JSON.parse(get('course_refund_policy', '{}')) } } catch { /* ignore */ }
    return reply({
      banner,
      recap_enabled: get('course_recap_link_enabled', 'false') === 'true',
      recap_url: get('course_recap_url', 'https://axiomacademyeg.com/courses'),
      refund_policy: refundPolicy,
    })
  }

  if (action === 'prepare_broadcast') {
    if (!uuid(input.course_id)) return reply({ error: 'invalid_input' }, 400)
    const { data: course } = await auth.db.from('courses').select('id,slug,title,price_egp,instructor_display_name').eq('id', input.course_id).maybeSingle()
    if (!course) return reply({ error: 'not_found' }, 404)
    const [{ data: students }, { data: enrolled }, { data: suppressed }] = await Promise.all([
      auth.db.from('profiles').select('id,full_name,phone').eq('role', 'student').not('phone', 'is', null),
      auth.db.from('enrollments').select('student_id').eq('course_id', course.id),
      auth.db.from('whatsapp_conversion_suppressions').select('phone_digits'),
    ])
    const enrolledIds = new Set((enrolled ?? []).map((e) => e.student_id))
    const optOutDigits = new Set((suppressed ?? []).map((s) => String(s.phone_digits ?? '').replace(/\D/g, '')))
    const recipients = (students ?? []).filter((s) => {
      const digits = String(s.phone ?? '').replace(/\D/g, '')
      return digits.length >= 10 && !enrolledIds.has(s.id) && !optOutDigits.has(digits)
    })
    const url = `https://axiomacademyeg.com/courses/${course.slug}`
    const priceLabel = Number(course.price_egp) > 0 ? `${course.price_egp} EGP` : 'Free'
    const messageAr = `أهلاً، نزل كورس جديد على أكسيوم أكاديمي: ${course.title} (${course.instructor_display_name}). السعر: ${priceLabel}. شاهد المعاينة المجانية: ${url}`
    const messageEn = `Hi, a new course is live on Axiom Academy: ${course.title} by ${course.instructor_display_name} (${priceLabel}). Watch the free preview: ${url}`
    const lines = ['first_name,phone,course_url', ...recipients.map((r) => [csvCell((r.full_name ?? '').split(' ')[0] || 'Student'), csvCell(r.phone), csvCell(url)].join(','))]
    return reply({ count: recipients.length, csv: lines.join('\n'), message_ar: messageAr, message_en: messageEn })
  }

  if (action === 'abandoned_checkouts') {
    const { data: orders } = await auth.db.from('course_orders')
      .select('id,course_id,student_id,amount_egp,status,created_at,referral_code')
      .eq('status', 'pending')
      .is('receipt_path', null)
      .order('created_at', { ascending: false })
      .limit(100)
    const sids = [...new Set((orders ?? []).map((o) => o.student_id))]
    const cids = [...new Set((orders ?? []).map((o) => o.course_id))]
    const [{ data: profiles }, { data: courses }] = await Promise.all([
      sids.length ? auth.db.from('profiles').select('id,full_name,phone').in('id', sids) : Promise.resolve({ data: [] }),
      cids.length ? auth.db.from('courses').select('id,title,slug').in('id', cids) : Promise.resolve({ data: [] }),
    ])
    const rows = (orders ?? []).map((o) => {
      const p = (profiles ?? []).find((x) => x.id === o.student_id)
      const c = (courses ?? []).find((x) => x.id === o.course_id)
      const digits = String(p?.phone ?? '').replace(/\D/g, '').replace(/^00/, '')
      const phoneWa = digits.startsWith('0') ? `20${digits.slice(1)}` : digits
      const text = `أهلاً ${(p?.full_name ?? '').split(' ')[0] || ''}، لاحظنا إنك بدأت حجز كورس ${c?.title ?? ''}. محتاج مساعدة في إتمام الدفع؟ https://axiomacademyeg.com/courses/${c?.slug ?? ''}`
      return {
        order_id: o.id,
        course_title: c?.title ?? o.course_id,
        student_name: p?.full_name ?? o.student_id,
        phone: p?.phone ?? null,
        amount_egp: o.amount_egp,
        created_at: o.created_at,
        referral_code: o.referral_code ?? null,
        wa_link: phoneWa.length >= 10 ? `https://wa.me/${phoneWa}?text=${encodeURIComponent(text)}` : null,
      }
    })
    return reply({ rows })
  }

  if (action === 'course_funnel') {
    const { data: events } = await auth.db.from('course_events').select('course_id,event_name').limit(20000)
    const map: Record<string, Record<string, number>> = {}
    for (const ev of events ?? []) {
      map[ev.course_id] ??= { course_view: 0, preview_play: 0, checkout_start: 0, receipt_uploaded: 0, purchase_paid: 0 }
      map[ev.course_id][ev.event_name] = (map[ev.course_id][ev.event_name] ?? 0) + 1
    }
    return reply({ funnels: map })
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
    if (target === 'paid') {
      await auth.db.from('course_events').insert({ course_id: order.course_id, user_id: order.student_id, event_name: 'purchase_paid', meta: { order_id: order.id, amount_egp: order.amount_egp } })
    }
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

  if (action === 'toggle_review_hidden') {
    if (!uuid(input.review_id) || typeof input.hidden !== 'boolean') return reply({ error: 'invalid_input' }, 400)
    const { data: rev, error } = await auth.db
      .from('course_reviews')
      .update({ hidden: input.hidden, reported: false, updated_at: new Date().toISOString() })
      .eq('id', input.review_id)
      .select('id,course_id')
      .maybeSingle()
    if (error || !rev) return reply({ error: 'update_failed' }, 404)
    await auth.db.from('course_audit_logs').insert({
      course_id: rev.course_id,
      actor_id: auth.userId,
      event: input.hidden ? 'review_hidden' : 'review_unhidden',
      detail: { review_id: rev.id },
    })
    return reply({ ok: true })
  }

  if (action === 'record_payout') {
    if (!uuid(input.instructor_id)) return reply({ error: 'invalid_instructor_id' }, 400)
    const reference = typeof input.reference === 'string' ? input.reference.trim().slice(0, 120) : null
    const notes = typeof input.notes === 'string' ? input.notes.trim().slice(0, 500) : null
    let query = auth.db
      .from('course_earnings')
      .select('id,net_egp')
      .eq('instructor_id', input.instructor_id)
      .eq('status', 'pending')
    if (Array.isArray(input.earning_ids) && input.earning_ids.length > 0 && input.earning_ids.every(uuid)) {
      query = query.in('id', input.earning_ids)
    }
    const { data: pending, error: fetchErr } = await query
    if (fetchErr || !pending?.length) return reply({ error: 'no_pending_earnings' }, 400)
    const total = Number(pending.reduce((sum, row) => sum + Number(row.net_egp), 0).toFixed(2))
    if (total <= 0) return reply({ error: 'zero_amount' }, 400)
    const { data: payout, error: payErr } = await auth.db
      .from('course_payouts')
      .insert({
        instructor_id: input.instructor_id,
        amount_egp: total,
        reference: reference || null,
        notes: notes || null,
        recorded_by: auth.userId,
        paid_at: new Date().toISOString(),
      })
      .select('id,instructor_id,amount_egp,reference,paid_at')
      .single()
    if (payErr || !payout) return reply({ error: 'payout_failed' }, 500)
    const ids = pending.map((r) => r.id)
    const { error: updErr } = await auth.db
      .from('course_earnings')
      .update({ status: 'paid', payout_id: payout.id, updated_at: new Date().toISOString() })
      .in('id', ids)
      .eq('status', 'pending')
    if (updErr) return reply({ error: 'earnings_update_failed' }, 500)
    await auth.db.from('course_audit_logs').insert({
      actor_id: auth.userId,
      event: 'payout_recorded',
      detail: { payout_id: payout.id, instructor_id: input.instructor_id, amount_egp: total, reference, count: ids.length },
    })
    return reply({ ok: true, payout })
  }

  if (action === 'set_refund_policy') {
    const en = typeof input.en === 'string' ? input.en.trim().slice(0, 2000) : ''
    const ar = typeof input.ar === 'string' ? input.ar.trim().slice(0, 2000) : ''
    const value = JSON.stringify({ en, ar })
    const { error } = await auth.db
      .from('assistant_state')
      .upsert({ key: 'course_refund_policy', value, updated_at: new Date().toISOString() })
    return reply(error ? { error: 'save_failed' } : { ok: true }, error ? 500 : 200)
  }

  return reply({ error: 'unknown_action' }, 400)
})
