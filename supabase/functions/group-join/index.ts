import '../_shared/ops.ts'
// Group sessions: invites, seats and each friend's own payment.
//   Friends (signed-in students):
//     info / join      → what an invite is for; take a seat (join_group_session locks the row, so nobody gets the last seat twice).
//     pay_info         → my payment state, amount and where to transfer.
//     upload_receipt   → I uploaded a receipt to session-receipts/<me>/<session>/…; moves my seat to "proof_submitted".
//     add_friends      → the organizer puts friends they picked straight into the class (each must be an accepted friend); they see it in My sessions at once.
//     leave            → a friend gives up an unpaid seat (paid / receipt-pending seats need the academy).
//   Admins:
//     set_price        → amount for one friend (0 = no charge); sends the friend the transfer details.
//     receipt_url      → a short-lived link to a friend's receipt.
//     verify / reject  → confirm or refuse a friend's receipt.
//     prices_get / prices_save → the per-student price for 2, 3, 4 and 5 friends (empty until the owner decides).
// The organizer pays through the normal session payment; their seat row here is ignored for money.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { pushUser } from '../_shared/push.ts'
import { notifyAdmin, waNumber } from '../_shared/relay.ts'
import { sendSessionUpdate } from '../_shared/session-messaging.ts'
import { getPaymentSettings } from '../_shared/session-payment.ts'
import { canMove, parsePrices, priceFor, receiptPathOk, type PayState } from '../_shared/group-pay.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const env = (k: string) => Deno.env.get(k) ?? ''
const first = (n: string | null | undefined) => String(n ?? '').trim().split(/\s+/)[0] || ''
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

async function loadPrices(db: SupabaseClient) {
  const { data } = await db.from('assistant_state').select('key, value').like('key', 'group_price_%')
  return parsePrices(data ?? [])
}

/** Tell a friend what to pay and where. Push always; WhatsApp when the chat is open (plain text, no template needed). */
async function askToPay(db: SupabaseClient, sessionId: string, studentId: string, amount: number) {
  const [{ data: s }, { data: p }, settings] = await Promise.all([
    db.from('sessions').select('ref, subject_id, starts_at').eq('id', sessionId).maybeSingle(),
    db.from('profiles').select('phone').eq('id', studentId).maybeSingle(),
    getPaymentSettings(db),
  ])
  const { data: subject } = s?.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
  const title = subject?.title ?? 'Group class'
  const lines = [settings.vodafone_cash && `Vodafone Cash: *${settings.vodafone_cash}*`, settings.instapay && `InstaPay: *${settings.instapay}*`].filter(Boolean).join('\n')
  const body = `💳 *حصة جروب ${title}*\nالمبلغ المطلوب لمكانك: *${amount} EGP*\n${lines}\n\nحوّل المبلغ وارفع صورة الإيصال من حسابك في «جلساتي».`
  await pushUser(db, studentId, { url: '/dashboard/sessions', en: { title: `💳 ${title}`, body: `Transfer ${amount} EGP for your seat and upload the receipt.` }, ar: { title: `💳 ${title}`, body: `حوّل ${amount} EGP لمكانك وارفع الإيصال.` } }).catch(() => 0)
  const to = waNumber(p?.phone)
  if (to) await sendSessionUpdate(db, to, 'student', body, []).catch(() => ({ id: null }))
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const url = env('SUPABASE_URL')
  const asUser = createClient(url, env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const db = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'))
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const action = String(body.action ?? 'info')
  const { data: me } = await db.from('profiles').select('role, full_name').eq('id', user.id).maybeSingle()

  // ───────── Admin actions ─────────
  if (['set_price', 'receipt_url', 'verify', 'reject', 'remove', 'prices_get', 'prices_save'].includes(action)) {
    if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403)
    if (action === 'prices_get') return json({ ok: true, prices: await loadPrices(db) })
    if (action === 'prices_save') {
      const now = new Date().toISOString()
      const rows = [2, 3, 4, 5].map((n) => {
        const raw = String((body.prices as Record<string, unknown> | undefined)?.[String(n)] ?? '').trim()
        const v = raw === '' ? '' : String(Math.round(Number(raw)))
        return { key: `group_price_${n}`, value: v === 'NaN' || Number(v) < 0 || Number(v) > 100000 ? '' : v, updated_at: now }
      })
      const { error } = await db.from('assistant_state').upsert(rows)
      return error ? json({ error: 'save_failed' }, 500) : json({ ok: true, prices: await loadPrices(db) })
    }
    const sid = String(body.session_id ?? ''), stu = String(body.student_id ?? '')
    if (!UUID.test(sid) || !UUID.test(stu)) return json({ error: 'invalid_request' }, 400)
    const { data: s } = await db.from('sessions').select('id, student_id, is_group').eq('id', sid).maybeSingle()
    const { data: row } = await db.from('session_participants').select('*').eq('session_id', sid).eq('student_id', stu).maybeSingle()
    if (!s?.is_group || !row || stu === s.student_id) return json({ error: 'not_found' }, 404)
    const state = row.pay_state as PayState

    if (action === 'receipt_url') {
      if (!row.pay_proof_path) return json({ error: 'not_found' }, 404)
      const { data: signed } = await db.storage.from('session-receipts').createSignedUrl(row.pay_proof_path, 300)
      return signed?.signedUrl ? json({ ok: true, url: signed.signedUrl }) : json({ error: 'unavailable' }, 500)
    }
    if (action === 'set_price') {
      const amount = Math.round(Number(body.amount))
      if (!Number.isFinite(amount) || amount < 0 || amount > 100000) return json({ error: 'invalid_amount' }, 400)
      const to: PayState = amount === 0 ? 'waived' : 'awaiting'
      if (!canMove(state, to)) return json({ error: 'bad_state', state }, 409)
      const { error } = await db.from('session_participants').update({ pay_state: to, pay_amount: amount, pay_price_at: new Date().toISOString(), pay_reject_reason: null }).eq('session_id', sid).eq('student_id', stu).eq('pay_state', state)
      if (error) return json({ error: 'save_failed' }, 500)
      if (amount > 0) await askToPay(db, sid, stu, amount)
      return json({ ok: true, state: to, amount })
    }
    if (action === 'verify') {
      if (!canMove(state, 'paid') || state === 'none') return json({ error: 'bad_state', state }, 409)
      const { data: done } = await db.from('session_participants').update({ pay_state: 'paid', paid_at: new Date().toISOString(), pay_verified_by: user.id, pay_reject_reason: null }).eq('session_id', sid).eq('student_id', stu).eq('pay_state', state).select('student_id')
      if (!done?.length) return json({ error: 'bad_state' }, 409)
      await pushUser(db, stu, { url: '/dashboard/sessions', en: { title: 'Payment confirmed', body: 'Your seat in the group class is paid.' }, ar: { title: 'تم تأكيد الدفع', body: 'مكانك في حصة الجروب اتدفع.' } }).catch(() => 0)
      return json({ ok: true, state: 'paid' })
    }
    if (action === 'remove') {
      // Release an unpaid seat. A paid seat needs a refund first, which is done by hand, so it is refused here.
      if (['paid', 'proof_submitted'].includes(state)) return json({ error: 'paid_or_pending', state }, 409)
      const { error } = await db.from('session_participants').delete().eq('session_id', sid).eq('student_id', stu).eq('pay_state', state)
      if (error) return json({ error: 'save_failed' }, 500)
      const { count } = await db.from('session_participants').select('student_id', { count: 'exact', head: true }).eq('session_id', sid)
      await db.from('sessions').update({ student_count: Math.max(1, count ?? 1) }).eq('id', sid)
      await pushUser(db, stu, { url: '/dashboard/sessions', en: { title: 'Seat released', body: 'Your seat in the group class was released. Contact us if this is a mistake.' }, ar: { title: 'تم إلغاء مكانك', body: 'مكانك في حصة الجروب اتلغى. كلمنا لو ده بالغلط.' } }).catch(() => 0)
      return json({ ok: true })
    }
    // reject
    if (!canMove(state, 'rejected')) return json({ error: 'bad_state', state }, 409)
    const reason = String(body.reason ?? '').trim().slice(0, 300) || null
    const { data: done } = await db.from('session_participants').update({ pay_state: 'rejected', pay_reject_reason: reason }).eq('session_id', sid).eq('student_id', stu).eq('pay_state', state).select('student_id')
    if (!done?.length) return json({ error: 'bad_state' }, 409)
    await pushUser(db, stu, { url: '/dashboard/sessions', en: { title: 'Receipt not accepted', body: reason ?? 'Please upload a clearer receipt.' }, ar: { title: 'الإيصال غير مقبول', body: reason ?? 'ارفع إيصال أوضح من فضلك.' } }).catch(() => 0)
    return json({ ok: true, state: 'rejected' })
  }

  // ───────── Organizer adds picked friends; a friend can leave an unpaid seat ─────────
  if (action === 'add_friends' || action === 'leave') {
    if (me?.role !== 'student') return json({ error: 'students_only' }, 403)
    const sid = String(body.session_id ?? '')
    if (!UUID.test(sid)) return json({ error: 'invalid_request' }, 400)
    const { data: g } = await db.from('sessions').select('id, student_id, subject_id, starts_at, status, group_size, is_group, invite_code').eq('id', sid).maybeSingle()
    if (!g?.is_group || !g.invite_code) return json({ error: 'not_found' }, 404)
    const { data: subj } = g.subject_id ? await db.from('subjects').select('title').eq('id', g.subject_id).maybeSingle() : { data: null }
    const label = subj?.title ?? 'Group class'
    const recount = async () => {
      const { count } = await db.from('session_participants').select('student_id', { count: 'exact', head: true }).eq('session_id', sid)
      await db.from('sessions').update({ student_count: Math.max(1, count ?? 1) }).eq('id', sid)
    }

    if (action === 'leave') {
      const { data: row } = await db.from('session_participants').select('pay_state').eq('session_id', sid).eq('student_id', user.id).maybeSingle()
      if (!row || g.student_id === user.id) return json({ error: 'not_found' }, 404)
      if (['paid', 'proof_submitted'].includes(row.pay_state)) return json({ error: 'paid_or_pending', state: row.pay_state }, 409)
      const { error } = await db.from('session_participants').delete().eq('session_id', sid).eq('student_id', user.id).eq('pay_state', row.pay_state)
      if (error) return json({ error: 'save_failed' }, 500)
      await recount()
      await pushUser(db, g.student_id, { url: '/dashboard/sessions', en: { title: 'A friend left the group', body: `${first(me.full_name) || 'A friend'} left ${label}.` }, ar: { title: 'صاحبك سيب الجروب', body: `${first(me.full_name) || 'صاحبك'} سيب حصة ${label}.` } })
      await notifyAdmin(db, `👥 Group session: ${first(me.full_name) || 'a student'} left their seat in ${label}.`).catch(() => {})
      return json({ ok: true })
    }

    if (g.student_id !== user.id) return json({ error: 'forbidden' }, 403)
    const ids = (Array.isArray(body.friend_ids) ? body.friend_ids : []).map(String).filter((x) => UUID.test(x) && x !== user.id).slice(0, 4)
    if (!ids.length) return json({ error: 'invalid_request' }, 400)
    const list = ids.join(',')
    const { data: rows } = await db.from('student_friendships').select('requester_id, addressee_id').eq('status', 'accepted')
      .or(`and(requester_id.eq.${user.id},addressee_id.in.(${list})),and(addressee_id.eq.${user.id},requester_id.in.(${list}))`)
    const friends = new Set((rows ?? []).map((r) => (r.requester_id === user.id ? r.addressee_id : r.requester_id)))
    const price = priceFor(await loadPrices(db), g.group_size)
    const added: string[] = [], skipped: string[] = []
    let reason = ''
    for (const id of ids) {
      if (!friends.has(id)) { skipped.push(id); continue }
      const r = await db.rpc('join_group_session', { p_code: g.invite_code, p_student: id, p_by_organizer: true })
      const res = (r.data ?? {}) as { ok?: boolean; error?: string; already?: boolean; joined?: number; size?: number }
      if (r.error || !res.ok) { skipped.push(id); reason = res.error ?? 'failed'; continue }
      added.push(id)
      if (res.already) continue
      if (price) {
        const { data: up } = await db.from('session_participants').update({ pay_state: 'awaiting', pay_amount: price, pay_price_at: new Date().toISOString() }).eq('session_id', sid).eq('student_id', id).eq('pay_state', 'none').select('student_id')
        if (up?.length) await askToPay(db, sid, id, price)
      }
      await pushUser(db, id, { url: '/dashboard/sessions', en: { title: 'You were added to a group class', body: `${first(me.full_name) || 'A friend'} added you to ${label}. Open My sessions to follow it.` }, ar: { title: 'اتضفت لحصة جروب', body: `${first(me.full_name) || 'صاحبك'} ضافك لحصة ${label}. افتح «جلساتي» وتابعها.` } })
      await notifyAdmin(db, `👥 Group session: ${first(me.full_name)} added a friend to ${label} (${res.joined}/${res.size}).${price ? ` Asked to pay ${price} EGP.` : " No group price is set, so set this friend's price in the admin."}`).catch(() => {})
    }
    await db.from('session_audit_logs').insert({ session_id: sid, event: 'friends_added', actor_id: user.id, detail: { added, skipped, reason } }).then(() => {}, () => {})
    return json({ ok: true, added, skipped, reason })
  }

  // ───────── Friend payment actions ─────────
  if (action === 'pay_info' || action === 'upload_receipt') {
    const sid = String(body.session_id ?? '')
    if (!UUID.test(sid)) return json({ error: 'invalid_request' }, 400)
    const { data: s } = await db.from('sessions').select('id, student_id, is_group, status').eq('id', sid).maybeSingle()
    const { data: row } = await db.from('session_participants').select('pay_state, pay_amount, pay_reject_reason').eq('session_id', sid).eq('student_id', user.id).maybeSingle()
    if (!s?.is_group || !row || s.student_id === user.id) return json({ error: 'not_found' }, 404)
    if (action === 'pay_info') {
      const settings = await getPaymentSettings(db)
      const { data: org } = await db.from('profiles').select('full_name').eq('id', s.student_id).maybeSingle()
      return json({ ok: true, state: row.pay_state, amount: row.pay_amount, reason: row.pay_reject_reason, vodafone_cash: settings.vodafone_cash, instapay: settings.instapay, organizer: first(org?.full_name) })
    }
    const path = String(body.path ?? '')
    if (!receiptPathOk(path, user.id, sid)) return json({ error: 'invalid_path' }, 400)
    const state = row.pay_state as PayState
    if (!['awaiting', 'rejected', 'proof_submitted', 'pay_later'].includes(state) || !canMove(state, 'proof_submitted')) return json({ error: 'not_awaiting_receipt', state }, 409)
    const { data: done } = await db.from('session_participants').update({ pay_state: 'proof_submitted', pay_proof_path: path, pay_proof_at: new Date().toISOString(), pay_reject_reason: null }).eq('session_id', sid).eq('student_id', user.id).eq('pay_state', state).select('student_id')
    if (!done?.length) return json({ error: 'bad_state' }, 409)
    await notifyAdmin(db, `🧾 Group class: ${first(me?.full_name) || 'a friend'} uploaded a receipt for ${row.pay_amount ?? 0} EGP. Open the session in the admin and confirm or reject it.\nhttps://axiomacademyeg.com/admin/sessions?open=${sid}`).catch(() => {})
    return json({ ok: true, state: 'proof_submitted' })
  }

  // ───────── Invite: info / join ─────────
  const code = String(body.code ?? '').trim()
  if (!/^[a-z0-9]{10,16}$/.test(code)) return json({ error: 'not_found' }, 404)
  const { data: s } = await db.from('sessions').select('id, student_id, subject_id, starts_at, duration, status, group_size, is_group').eq('invite_code', code).eq('is_group', true).maybeSingle()
  if (!s) return json({ error: 'not_found' }, 404)
  const [{ data: subject }, { data: organizer }, { count }, { data: mine }] = await Promise.all([
    s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('profiles').select('full_name').eq('id', s.student_id).maybeSingle(),
    db.from('session_participants').select('student_id', { count: 'exact', head: true }).eq('session_id', s.id),
    db.from('session_participants').select('student_id').eq('session_id', s.id).eq('student_id', user.id).maybeSingle(),
  ])
  const taken = count ?? 1
  const closed = !['requested', 'scheduled'].includes(String(s.status)) || Date.parse(s.starts_at) - 12 * 3600e3 < Date.now()
  const price = priceFor(await loadPrices(db), s.group_size)
  const info = {
    subject: subject?.title ?? null, starts_at: s.starts_at, duration: s.duration, organizer: first(organizer?.full_name),
    seats: s.group_size, taken, left: Math.max(0, (s.group_size ?? 0) - taken), closed, joined: Boolean(mine), is_organizer: s.student_id === user.id, price,
  }
  if (action !== 'join') return json({ ok: true, info })

  if (me?.role !== 'student') return json({ error: 'students_only', info }, 403)
  const r = await db.rpc('join_group_session', { p_code: code, p_student: user.id })
  const res = (r.data ?? {}) as { ok?: boolean; error?: string; already?: boolean; joined?: number; size?: number }
  if (r.error || !res.ok) return json({ error: res.error ?? 'failed', info }, res.error === 'full' || res.error === 'closed' ? 409 : 500)
  if (!res.already) {
    const label = `${info.subject ?? 'your session'}`
    // The owner's price for this class size, if set: the friend is asked to pay right away. Otherwise the admin sets it.
    if (price) {
      const { data: up } = await db.from('session_participants').update({ pay_state: 'awaiting', pay_amount: price, pay_price_at: new Date().toISOString() }).eq('session_id', s.id).eq('student_id', user.id).eq('pay_state', 'none').select('student_id')
      if (up?.length) await askToPay(db, s.id, user.id, price)
    }
    await pushUser(db, s.student_id, { url: '/dashboard/sessions', en: { title: 'A friend joined your group', body: `${first(me.full_name) || 'A friend'} took a seat (${res.joined}/${res.size}) in ${label}.` }, ar: { title: 'صاحبك انضم للجروب', body: `${first(me.full_name) || 'صديق'} حجز مكان (${res.joined}/${res.size}) في ${label}.` } }).catch(() => 0)
    await notifyAdmin(db, `👥 Group session: ${first(me.full_name) || 'a student'} joined ${first(organizer?.full_name)}'s ${label} (${res.joined}/${res.size}).${price ? ` Asked to pay ${price} EGP.` : ' No group price is set, so set this friend\'s price in the session.'}\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`).catch(() => {})
  }
  return json({ ok: true, already: Boolean(res.already), info: { ...info, taken: res.joined ?? taken, joined: true } })
})
