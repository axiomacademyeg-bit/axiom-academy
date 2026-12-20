/* eslint-disable @typescript-eslint/no-explicit-any -- Existing database row and provider payload types */
// Session payment between "time agreed" and "confirmed" (owner's rule, 2026-11-08).
// Agreed → the admin picks: 💳 send the payment link, or ✅ confirm now (pay later).
// Link sent → the student sends the receipt on WhatsApp → the admin verifies → the session is confirmed (Zoom + notices).
// Nothing here confirms a session without an admin: verification is the admin's approval.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { driveToken, driveUpload, notifyAdmin, waMedia, waNumber, windowOpen } from './relay.ts'
import { resolveZiinaPaymentLink } from './assignment-state.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { askChoices } from './session-buttons.ts'
import { logSessionAudit } from './session-sla.ts'
import { pushUser } from './push.ts'
import { enqueueMetaCapiEvent } from './meta-capi.ts'

type Row = Record<string, any>
/** AED per hour for one student (STUDENT_SESSION_TERMS). The first session's first 30 minutes are a free trial. */
const RATE_AED = 150
export const code = (s: Row) => `S-${s.ref}`

/** The price of a session: proportional to its length, with the free trial taken off a student's first session. */
export async function sessionPrice(db: SupabaseClient, s: Row): Promise<{ amount: number; currency: 'AED'; trial: boolean; credit: boolean }> {
  const [{ count }, { data: me }] = await Promise.all([
    db.from('sessions').select('id', { count: 'exact', head: true })
      .eq('student_id', s.student_id).neq('id', s.id).eq('is_test', false).in('status', ['scheduled', 'completed']),
    db.from('profiles').select('free_session_credits').eq('id', s.student_id).maybeSingle(),
  ])
  const trial = (count ?? 0) === 0
  const billable = Math.max(0, Number(s.duration ?? 60) - (trial ? 30 : 0))
  const amount = Math.round((RATE_AED * billable) / 60)
  // A referral credit makes one whole (non-trial) session free.
  const credit = !trial && amount > 0 && Number(me?.free_session_credits ?? 0) > 0
  return { amount: credit ? 0 : amount, currency: 'AED', trial, credit }
}

async function adminId(db: SupabaseClient, by: { id?: string | null; phone?: string | null }) {
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin')
  return (admins ?? []).find((a) => (by.id ? a.id === by.id : Boolean(by.phone) && waNumber(a.phone) === waNumber(by.phone)))?.id ?? null
}

/** The admin's choice once both sides agree. Buttons when the chat is open; the text alert says how to answer by typing. */
export async function askBookingChoice(db: SupabaseClient, sessionId: string, headline: string) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  const p = await sessionPrice(db, s)
  const priceLine = p.credit ? '🎁 Free session (referral credit): no payment needed.' : p.amount === 0 ? '🎁 First session, free trial: no payment needed.' : `💳 Price: *${p.amount} AED*${p.trial ? ' (first session, 30 min free)' : ''}.`
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin').not('phone', 'is', null)
  for (const a of admins ?? []) {
    const to = waNumber(a.phone)
    if (to && await windowOpen(db, to)) {
      await askChoices(db, { to, party: 'admin', kind: 'session_book', sessionId, ref: { actor_id: a.id }, expiresMin: 3 * 24 * 60,
        body: `${headline}\n${priceLine}\nWhat next?` }).catch((e) => console.error('[session-payment] ask', e))
    }
  }
  return priceLine
}

/** 💳 Sends the student the Ziina link for this session. A free session goes straight to approval instead. */
export async function sendSessionPaymentLink(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }, amountOverride?: number) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (s.schedule_state === 'confirmed') return `ℹ️ ${code(s)} is already confirmed.`
  if (s.payment_state === 'paid') return `ℹ️ ${code(s)} is already paid.`
  const price = await sessionPrice(db, s)
  const amount = amountOverride ?? price.amount
  if (amount <= 0) {
    const useCredit = price.credit && amountOverride === undefined
    if (useCredit) {
      const { data: ok } = await db.rpc('consume_free_session_credit', { p_student: s.student_id, p_session: s.id })
      if (!ok) return `❌ ${code(s)}: the student's free credit is no longer available. Ask me again to send the payment link.`
    }
    await db.from('sessions').update({ payment_state: 'free', payment_amount: 0, payment_currency: 'AED' }).eq('id', s.id)
    await logSessionAudit(db, { sessionId: s.id, eventType: 'payment_free', actorRole: 'admin', metadata: { by: admin, referral_credit: useCredit } })
    return approveAgreedSession(db, s.id, admin, useCredit ? `🎁 ${code(s)} is free (1 referral credit used).` : `🎁 ${code(s)} is a free trial.`)
  }
  const url = await resolveZiinaPaymentLink(db, { amount, currency: 'AED' })
  if (!url) return `❌ No Ziina link for exactly ${amount} AED. Add one in CRM → Payments, or tell me another amount.`
  const now = new Date().toISOString()
  await db.from('sessions').update({ payment_state: 'link_sent', payment_amount: amount, payment_currency: 'AED', payment_url: url, payment_link_sent_at: now }).eq('id', s.id)
  await logSessionAudit(db, { sessionId: s.id, eventType: 'payment_link_sent', actorRole: 'admin', metadata: { by: admin, amount, currency: 'AED', url } })

  const { data: subject } = s.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
  const title = subject?.title ?? 'Tutoring'
  const { data: student } = await db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle()
  const to = waNumber(student?.phone)
  const body = `💳 *${code(s)}* · حصة ${title}\nالمبلغ: *${amount} AED*${price.trial && amountOverride === undefined ? ' (أول 30 دقيقة مجانًا)' : ''}\n${url}\n\nبعد الدفع ابعت صورة الإيصال هنا، وهنثبتلك الحصة على طول.\nAfter paying, send the receipt screenshot here and we'll confirm your session.`
  const sent = to ? await sendSessionUpdate(db, to, 'student', body, []) : { id: null }
  await pushUser(db, s.student_id, { url: '/dashboard/sessions', open: url,
    en: { title: `💳 ${code(s)} · ${title}`, body: `Pay ${amount} AED to confirm your session. Tap to pay — the link is also on WhatsApp.` },
    ar: { title: `💳 ${code(s)} · ${title}`, body: `ادفع ${amount} AED عشان نثبت الحصة. اضغط للدفع — واللينك كمان على الواتساب.` } })
  return sent.id
    ? `💳 Sent ${code(s)} the payment link (${amount} AED). I'll show you the receipt when it arrives.`
    : `⚠️ ${code(s)}: the link is saved and shows in the student's app, but WhatsApp didn't deliver it (chat closed or no number). Send it yourself:\n${url}`
}

/** ✅ Records the admin's approval of the agreed time, then the scheduler confirms it (Zoom, notices). */
export async function approveAgreedSession(db: SupabaseClient, sessionId: string, admin: string, prefix = '') {
  const { data: c } = await db.from('session_coordination').select('state, revision, proposed_at, agreed_at').eq('session_id', sessionId).maybeSingle()
  const { data: s } = await db.from('sessions').select('ref, schedule_state').eq('id', sessionId).single()
  if (s?.schedule_state === 'confirmed') return `${prefix} ✅ ${code(s)} is confirmed.`.trim()
  if (!c || !(c.state === 'agreed' || (c.state === 'needs_admin' && c.agreed_at))) return `${prefix} ⚠️ ${code(s ?? {})}: the agreed time changed or isn't final yet — check CRM → Sessions.`.trim()
  const { data: r, error } = await db.rpc('coordinate_session', { p_session: sessionId, p_actor: admin, p_revision: c.revision, p_action: 'resolve', p_at: c.proposed_at })
  if (error || !r?.ok || r.action !== 'accept') return `${prefix} ❌ ${code(s ?? {})} could not be confirmed (${r?.error ?? error?.message ?? 'clash'}). Check CRM → Sessions.`.trim()
  await (await import('./session-coordination.ts')).coordinationMaintenance(db)
  const { data: after } = await db.from('sessions').select('schedule_state').eq('id', sessionId).single()
  return `${prefix} ${after?.schedule_state === 'confirmed' ? `✅ ${code(s ?? {})} confirmed. Zoom is ready and both sides were told.` : `⚠️ ${code(s ?? {})}: approved, but confirmation didn't finish — I alerted you with details.`}`.trim()
}

/** ✅ Confirm now, the student pays later (e.g. monthly billing). */
export async function confirmPayLater(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  await db.from('sessions').update({ payment_state: 'pay_later' }).eq('id', sessionId).in('payment_state', ['none', 'link_sent', 'rejected'])
  await logSessionAudit(db, { sessionId, eventType: 'payment_pay_later', actorRole: 'admin', metadata: { by: admin } })
  return approveAgreedSession(db, sessionId, admin)
}

/** Sessions waiting for a receipt from this WhatsApp number, across every student account on it. */
export async function sessionsAwaitingReceiptFor(db: SupabaseClient, number: string) {
  const d = String(number).replace(/\D/g, '')
  const { data: people } = await db.from('profiles').select('id, phone').eq('role', 'student').not('phone', 'is', null)
  const ids = (people ?? []).filter((p) => { const x = String(p.phone).replace(/\D/g, '').replace(/^0+/, ''); return x === d || (x.length >= 9 && d.endsWith(x)) }).map((p) => p.id)
  if (!ids.length) return []
  const { data } = await db.from('sessions').select('*').in('student_id', ids).in('payment_state', ['link_sent', 'rejected']).neq('status', 'cancelled')
  return data ?? []
}

/** Sessions of this student waiting for a receipt. */
export async function sessionsAwaitingReceipt(db: SupabaseClient, studentId: string) {
  const { data } = await db.from('sessions').select('*').eq('student_id', studentId).in('payment_state', ['link_sent', 'rejected']).neq('status', 'cancelled')
  return data ?? []
}

/** A receipt screenshot for a session: stored privately, shown to the admin with Verify / Reject. Returns the student's reply. */
export async function receiveSessionReceipt(db: SupabaseClient, s: Row, file: { bytes: Uint8Array; mime: string; name: string }) {
  const driveId = await driveUpload(await driveToken(), file.bytes, `${code(s)}_Receipt.${file.name.split('.').pop() || 'png'}`, file.mime)
  await db.from('sessions').update({ payment_state: 'proof_submitted', payment_proof_drive_id: driveId, payment_proof_at: new Date().toISOString() }).eq('id', s.id)
  await logSessionAudit(db, { sessionId: s.id, eventType: 'payment_proof_received', actorRole: 'student', metadata: { drive_id: driveId } })
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin').not('phone', 'is', null)
  let asked = 0
  for (const a of admins ?? []) {
    const to = waNumber(a.phone)
    if (!to || !(await windowOpen(db, to))) continue
    await waMedia(to, file.bytes, file.mime, file.name, `🧾 ${code(s)} receipt`).catch(() => {})
    const r = await askChoices(db, { to, party: 'admin', kind: 'session_verify', sessionId: s.id, ref: { actor_id: a.id }, expiresMin: 7 * 24 * 60,
      body: `🧾 *${code(s)}*: receipt for *${s.payment_amount} ${s.payment_currency ?? 'AED'}*. Check Ziina, then:` })
    if (r?.id) asked++
  }
  if (!asked) await notifyAdmin(db, `🧾 ${code(s)}: the student sent a payment receipt (${s.payment_amount} ${s.payment_currency ?? 'AED'}). Check Ziina, then open the session in CRM → Sessions and press Verify payment, or tell me "verify ${code(s)}".`)
  return `✅ وصلنا الإيصال لحصة *${code(s)}*. هنراجعه ونثبتلك الحصة في أقرب وقت.\nWe received your receipt for *${code(s)}* and will confirm your session shortly.`
}

async function afterSessionPaid(db: SupabaseClient, s: Row, amount: number, currency: string) {
  if (s.is_test) return
  try {
    // One Purchase per student (first paid session), and none when the WhatsApp ad outbox
    // (migration 71) already reports this session: two event ids would double-count in Meta.
    const [{ count: earlier }, { count: viaAd }] = await Promise.all([
      db.from('sessions').select('id', { count: 'exact', head: true }).eq('student_id', s.student_id).neq('id', s.id).eq('is_test', false).eq('payment_state', 'paid'),
      db.from('whatsapp_purchase_outbox').select('event_id', { count: 'exact', head: true }).eq('session_id', s.id),
    ])
    if (!earlier && !viaAd) await enqueueMetaCapiEvent(db, {
      eventId: `session_paid_${s.id}`,
      eventName: 'Purchase',
      actionSource: 'system_generated',
      studentId: s.student_id,
      sessionId: s.id,
      value: amount,
      currency,
    })
  } catch (e) { console.error('[session-payment] capi purchase', e) }

  try {
    const { data: ref } = await db.rpc('award_referral_credit', { p_referee: s.student_id, p_session: s.id })
    if (ref?.awarded && ref.referrer_id) {
      await pushUser(db, ref.referrer_id, {
        url: '/dashboard/profile',
        en: { title: '🎁 You earned 1 free session credit!', body: 'Your friend completed their first paid session. Your credit is ready in Profile.' },
        ar: { title: '🎁 كسبت رصيد حصة مجانية!', body: 'صديقك أكمل أول حصة مدفوعة. رصيدك جاهز في الملف الشخصي.' },
      }).catch(() => {})
      await pushUser(db, s.student_id, {
        url: '/dashboard/profile',
        en: { title: '🎁 Referral reward unlocked!', body: 'You earned 1 free session credit for completing your first paid session.' },
        ar: { title: '🎁 مبروك رصيد الحصة المجانية!', body: 'كسبت رصيد حصة مجانية بعد تأكيد أول حصة مدفوعة.' },
      }).catch(() => {})
    }
  } catch (e) { console.error('[session-payment] referral credit', e) }
}

/** The admin checked Ziina: paid → the session is confirmed. */
export async function verifySessionPayment(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (!['link_sent', 'proof_submitted', 'rejected'].includes(s.payment_state)) return `ℹ️ ${code(s)}: no payment is waiting (${s.payment_state}).`
  const amount = Number(s.payment_amount ?? (await sessionPrice(db, s)).amount)
  const currency = String(s.payment_currency ?? 'AED')
  const { data: paid, error: paymentError } = await db.from('sessions').update({ payment_state: 'paid', payment_amount: amount, payment_currency: currency, paid_at: new Date().toISOString(), payment_verified_by: admin })
    .eq('id', s.id).in('payment_state', ['link_sent', 'proof_submitted', 'rejected']).select('id')
  if (paymentError) return `❌ ${code(s)}: payment could not be saved. Please retry.`
  if (!paid?.length) return `ℹ️ ${code(s)}: payment state already changed. Refresh the session.`
  await logSessionAudit(db, { sessionId: s.id, eventType: 'payment_verified', actorRole: 'admin', metadata: { by: admin, amount } })
  await afterSessionPaid(db, s, amount, currency)
  return approveAgreedSession(db, s.id, admin, `💰 ${code(s)}: payment verified.`)
}

/** Direct "mark session paid" admin action for offline WhatsApp payments (with optional custom amount/currency). */
export async function markSessionPaid(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }, amountOverride?: number, currencyOverride?: string) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (s.payment_state === 'paid') return `ℹ️ ${code(s)} is already marked paid.`
  const fallbackPrice = await sessionPrice(db, s)
  const amount = amountOverride && amountOverride > 0 ? amountOverride : Number(s.payment_amount ?? fallbackPrice.amount)
  const currency = (currencyOverride?.trim().toUpperCase() || s.payment_currency || 'AED')
  const { data: paid, error: paymentError } = await db.from('sessions').update({
    payment_state: 'paid',
    payment_amount: amount,
    payment_currency: currency,
    paid_at: new Date().toISOString(),
    payment_verified_by: admin,
  }).eq('id', s.id).neq('payment_state', 'paid').select('id')
  if (paymentError || !paid?.length) return `❌ ${code(s)}: could not mark session paid.`
  await logSessionAudit(db, { sessionId: s.id, eventType: 'payment_verified', actorRole: 'admin', metadata: { by: admin, amount, currency, direct: true } })
  await afterSessionPaid(db, s, amount, currency)
  if (s.schedule_state === 'confirmed') return `💰 ${code(s)} marked paid (${amount} ${currency}).`
  return approveAgreedSession(db, s.id, admin, `💰 ${code(s)} marked paid (${amount} ${currency}).`)
}

/** The receipt isn't valid: ask the student for a clearer one. */
export async function rejectSessionPayment(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }, reason?: string | null) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s || s.payment_state !== 'proof_submitted') return `ℹ️ ${s ? code(s) : 'Session'}: no receipt is waiting.`
  await db.from('sessions').update({ payment_state: 'rejected' }).eq('id', s.id)
  await logSessionAudit(db, { sessionId: s.id, eventType: 'payment_rejected', actorRole: 'admin', metadata: { by: admin, reason: reason ?? null } })
  const { data: student } = await db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle()
  const to = waNumber(student?.phone)
  if (to) await sendSessionUpdate(db, to, 'student', `⚠️ مقدرناش نأكد الإيصال لحصة *${code(s)}*${reason ? `: ${reason}` : ''}.\n${s.payment_url ?? ''}\nمن فضلك ابعت إيصال أوضح.\nWe couldn't confirm your receipt. Please send a clearer one.`, [])
  await pushUser(db, s.student_id, { url: '/dashboard/sessions',
    en: { title: code(s), body: 'We could not confirm your receipt. Please send a clearer one.' },
    ar: { title: code(s), body: 'مقدرناش نأكد الإيصال. ابعت إيصال أوضح.' } })
  return `↩️ ${code(s)}: asked the student for a clearer receipt.`
}
