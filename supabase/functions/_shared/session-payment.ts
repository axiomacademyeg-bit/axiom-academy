/* eslint-disable @typescript-eslint/no-explicit-any -- Existing database row and provider payload types */
// Session payment stage between "time agreed" and "confirmed" (EGP, Vodafone Cash first, InstaPay later).
// Agreed → awaiting_price → admin sets EGP price → student gets Vodafone Cash details & 12h deadline →
// student uploads receipt (portal or WhatsApp) → admin confirms or rejects (reason) →
// on confirm: session is confirmed (Zoom + reminders + tutor details with NO price).
// At 6h: one reminder to student. At 12h: alert admins (never auto-cancel).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { driveToken, driveUpload, notifyAdmin, waMedia, waNumber, windowOpen } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { askChoices } from './session-buttons.ts'
import { logSessionAudit } from './session-sla.ts'
import { pushUser } from './push.ts'
import { enqueueMetaCapiEvent } from './meta-capi.ts'

type Row = Record<string, any>
export const code = (s: Row) => `S-${s.ref}`
export const PAYMENT_HOURS = 12
export const PAYMENT_REMINDER_HOURS = 6
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024

export async function getPaymentSettings(db: SupabaseClient): Promise<{ vodafone_cash: string; instapay: string }> {
  const { data } = await db.from('assistant_state').select('key, value').in('key', ['payment_vodafone_cash', 'payment_instapay'])
  const map = new Map((data ?? []).map((r) => [r.key, String(r.value ?? '').trim()]))
  return {
    vodafone_cash: map.get('payment_vodafone_cash') ?? '',
    instapay: map.get('payment_instapay') ?? '',
  }
}

/** Legacy signature kept for callers that check credits/trial before admin sets the price. */
export async function sessionPrice(db: SupabaseClient, s: Row): Promise<{ amount: number; currency: 'EGP'; trial: boolean; credit: boolean }> {
  const [{ count }, { data: me }] = await Promise.all([
    db.from('sessions').select('id', { count: 'exact', head: true })
      .eq('student_id', s.student_id).neq('id', s.id).eq('is_test', false).in('status', ['scheduled', 'completed']),
    db.from('profiles').select('free_session_credits').eq('id', s.student_id).maybeSingle(),
  ])
  const trial = (count ?? 0) === 0
  const saved = Number(s.payment_amount ?? 0)
  const credit = !trial && Number(me?.free_session_credits ?? 0) > 0
  return { amount: credit ? 0 : (saved > 0 ? saved : 0), currency: 'EGP', trial, credit }
}

async function adminId(db: SupabaseClient, by: { id?: string | null; phone?: string | null }) {
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin')
  return (admins ?? []).find((a) => (by.id ? a.id === by.id : Boolean(by.phone) && waNumber(a.phone) === waNumber(by.phone)))?.id ?? null
}

/** Moves session to 'awaiting_price' once both sides agree and alerts admins to set the EGP price. */
export async function askBookingChoice(db: SupabaseClient, sessionId: string, headline: string) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return ''
  if ((s.payment_state ?? 'none') === 'none') {
    await db.from('sessions').update({ payment_state: 'awaiting_price', payment_currency: 'EGP' }).eq('id', s.id).eq('payment_state', 'none')
  }
  const { data: subject } = s.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
  const count = Number(s.student_count ?? 1)
  const priceLine = `💰 Set price for ${code(s)} (${subject?.title ?? 'Session'}, ${s.duration ?? 60} min, ${count} student${count === 1 ? '' : 's'}).`
  await notifyAdmin(db, `${headline}\n${priceLine}\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`)
  return priceLine
}

/** Admin sets the EGP price → sends Vodafone Cash (and InstaPay if set) details + 12h deadline to the student. */
export async function sendSessionPaymentLink(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }, amountOverride?: number) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (s.schedule_state === 'confirmed') return `ℹ️ ${code(s)} is already confirmed.`
  if (s.payment_state === 'paid') return `ℹ️ ${code(s)} is already paid.`
  const amount = Math.round(Number(amountOverride ?? s.payment_amount ?? 0))
  if (amount <= 0) {
    if (amountOverride === 0) {
      await db.from('sessions').update({ payment_state: 'free', payment_amount: 0, payment_currency: 'EGP' }).eq('id', s.id)
      await logSessionAudit(db, { session_id: s.id, event: 'payment_free', actor_id: admin, detail: { amount: 0, currency: 'EGP' } })
      return approveAgreedSession(db, s.id, admin, `🎁 ${code(s)} is free.`)
    }
    return `❌ Enter a valid amount in EGP for ${code(s)}.`
  }

  const settings = await getPaymentSettings(db)
  const now = new Date()
  const dueAt = new Date(now.getTime() + PAYMENT_HOURS * 3600 * 1000).toISOString()
  const { error } = await db.from('sessions').update({
    payment_state: 'link_sent',
    payment_amount: amount,
    payment_currency: 'EGP',
    payment_url: null,
    payment_link_sent_at: now.toISOString(),
    payment_due_at: dueAt,
    payment_reminder_sent_at: null,
    payment_overdue_alerted_at: null,
    payment_reject_reason: null,
  }).eq('id', s.id)
  if (error) return `❌ Could not save price for ${code(s)}.`
  await logSessionAudit(db, {
    session_id: s.id,
    event: 'payment_price_set',
    actor_id: admin,
    detail: { amount, currency: 'EGP', due_at: dueAt },
  })

  const { data: subject } = s.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
  const title = subject?.title ?? 'Session'
  const { data: student } = await db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle()
  const to = waNumber(student?.phone)
  const vfcLine = settings.vodafone_cash ? `Vodafone Cash: *${settings.vodafone_cash}*` : 'Vodafone Cash: سيتم إرسال الرقم قريبًا'
  const instaLine = settings.instapay ? `\nInstaPay: *${settings.instapay}*` : ''
  const body = `💳 *${code(s)}* · حصة ${title}\nالمبلغ المطلوب: *${amount} EGP*\n${vfcLine}${instaLine}\n\nالمهلة: ${PAYMENT_HOURS} ساعة لتأكيد الحصة.\nبعد التحويل ارفع صورة الإيصال أو PDF من حسابك أو ابعتها هنا على الواتساب:\nhttps://axiomacademyeg.com/dashboard/sessions`
  const sent = to ? await sendSessionUpdate(db, to, 'student', body, []) : { id: null }
  await pushUser(db, s.student_id, {
    url: '/dashboard/sessions',
    en: { title: `💳 ${code(s)} · ${title}`, body: `Transfer ${amount} EGP and upload your receipt within 12 hours to confirm.` },
    ar: { title: `💳 ${code(s)} · ${title}`, body: `حوّل ${amount} EGP وارفع الإيصال خلال 12 ساعة لتأكيد الحصة.` },
  })
  return sent.id
    ? `💳 ${code(s)}: saved ${amount} EGP and sent payment instructions to the student.`
    : `⚠️ ${code(s)}: saved ${amount} EGP (visible in the student portal), but WhatsApp did not deliver (chat closed or no phone).`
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

/** ✅ Confirm now, the student pays later. */
export async function confirmPayLater(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  await db.from('sessions').update({ payment_state: 'pay_later' }).eq('id', sessionId).in('payment_state', ['none', 'awaiting_price', 'link_sent', 'rejected'])
  await logSessionAudit(db, { session_id: sessionId, event: 'payment_pay_later', actor_id: admin })
  return approveAgreedSession(db, sessionId, admin)
}

/** Sessions waiting for a receipt from this WhatsApp number, ordered oldest first. */
export async function sessionsAwaitingReceiptFor(db: SupabaseClient, number: string) {
  const d = String(number).replace(/\D/g, '')
  const { data: people } = await db.from('profiles').select('id, phone').eq('role', 'student').not('phone', 'is', null)
  const ids = (people ?? []).filter((p) => { const x = String(p.phone).replace(/\D/g, '').replace(/^0+/, ''); return x === d || (x.length >= 9 && d.endsWith(x)) }).map((p) => p.id)
  if (!ids.length) return []
  const { data } = await db.from('sessions').select('*').in('student_id', ids).in('payment_state', ['link_sent', 'rejected']).neq('status', 'cancelled').order('payment_link_sent_at', { ascending: true })
  return data ?? []
}

export async function sessionsAwaitingReceipt(db: SupabaseClient, studentId: string) {
  const { data } = await db.from('sessions').select('*').eq('student_id', studentId).in('payment_state', ['link_sent', 'rejected']).neq('status', 'cancelled').order('payment_link_sent_at', { ascending: true })
  return data ?? []
}

/** Records a receipt uploaded through the student portal into private storage bucket `session-receipts`. */
export async function recordPortalReceipt(db: SupabaseClient, studentId: string, sessionId: string, storagePath: string) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).eq('student_id', studentId).maybeSingle()
  if (!s) return { ok: false, error: 'not_found' }
  if (!['link_sent', 'rejected'].includes(s.payment_state)) return { ok: false, error: 'not_awaiting_receipt' }
  if (!storagePath.startsWith(`${studentId}/${sessionId}/`)) return { ok: false, error: 'invalid_path' }
  await db.from('sessions').update({
    payment_state: 'proof_submitted',
    payment_proof_drive_id: `sb:${storagePath}`,
    payment_proof_at: new Date().toISOString(),
    payment_reject_reason: null,
  }).eq('id', s.id)
  await logSessionAudit(db, { session_id: s.id, event: 'payment_proof_received', actor_id: studentId, detail: { source: 'portal', path: storagePath } })
  await notifyAdmin(db, `🧾 *${code(s)}*: الطالب رفع إيصال الدفع (${s.payment_amount ?? 0} EGP) من البورتال.\nافتح الحصة للتأكيد أو الرفض:\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`)
  return { ok: true }
}

/** A receipt screenshot arriving on WhatsApp: stored privately, shown to admins with Confirm / Reject. */
export async function receiveSessionReceipt(db: SupabaseClient, s: Row, file: { bytes: Uint8Array; mime: string; name: string }) {
  const driveId = await driveUpload(await driveToken(), file.bytes, `${code(s)}_Receipt.${file.name.split('.').pop() || 'png'}`, file.mime)
  await db.from('sessions').update({
    payment_state: 'proof_submitted',
    payment_proof_drive_id: driveId,
    payment_proof_at: new Date().toISOString(),
    payment_reject_reason: null,
  }).eq('id', s.id)
  await logSessionAudit(db, { session_id: s.id, event: 'payment_proof_received', actor_id: s.student_id, detail: { source: 'whatsapp', drive_id: driveId } })
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin').not('phone', 'is', null)
  let asked = 0
  for (const a of admins ?? []) {
    const to = waNumber(a.phone)
    if (!to || !(await windowOpen(db, to))) continue
    await waMedia(to, file.bytes, file.mime, file.name, `🧾 ${code(s)} receipt`).catch(() => {})
    const r = await askChoices(db, { to, party: 'admin', kind: 'session_verify', sessionId: s.id, ref: { actor_id: a.id }, expiresMin: 7 * 24 * 60,
      body: `🧾 *${code(s)}*: إيصال دفع لمبلغ *${s.payment_amount ?? 0} EGP*. راجع التحويل، ثم:` })
    if (r?.id) asked++
  }
  if (!asked) await notifyAdmin(db, `🧾 ${code(s)}: الطالب بعت إيصال دفع (${s.payment_amount ?? 0} EGP). افتح الحصة للتأكيد أو الرفض:\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`)
  return `✅ وصلنا الإيصال لحصة *${code(s)}*. هنراجعه ونثبتلك الحصة في أقرب وقت.\nWe received your receipt for *${code(s)}* and will confirm your session shortly.`
}

async function afterSessionPaid(db: SupabaseClient, s: Row, amount: number, currency: string) {
  if (s.is_test) return
  try {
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
}

/** Admin confirms payment → paid → session is confirmed (Zoom + student confirmation + tutor details with NO price). */
export async function verifySessionPayment(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (!['awaiting_price', 'link_sent', 'proof_submitted', 'rejected'].includes(s.payment_state)) return `ℹ️ ${code(s)}: no payment is waiting (${s.payment_state}).`
  const amount = Number(s.payment_amount ?? 0)
  const currency = 'EGP'
  const { data: paid, error: paymentError } = await db.from('sessions').update({
    payment_state: 'paid',
    payment_amount: amount,
    payment_currency: currency,
    paid_at: new Date().toISOString(),
    payment_verified_by: admin,
    payment_reject_reason: null,
  }).eq('id', s.id).in('payment_state', ['awaiting_price', 'link_sent', 'proof_submitted', 'rejected']).select('id')
  if (paymentError || !paid?.length) return `❌ ${code(s)}: payment could not be confirmed. Refresh and retry.`
  await logSessionAudit(db, { session_id: s.id, event: 'payment_verified', actor_id: admin, detail: { amount, currency } })
  await afterSessionPaid(db, s, amount, currency)
  return approveAgreedSession(db, s.id, admin, `💰 ${code(s)}: payment confirmed (${amount} EGP).`)
}

/** Direct "mark session paid" admin action for offline transfers. */
export async function markSessionPaid(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }, amountOverride?: number, currencyOverride?: string) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (s.payment_state === 'paid') return `ℹ️ ${code(s)} is already marked paid.`
  const amount = amountOverride && amountOverride > 0 ? amountOverride : Number(s.payment_amount ?? 0)
  const currency = currencyOverride?.trim().toUpperCase() || s.payment_currency || 'EGP'
  const { data: paid, error: paymentError } = await db.from('sessions').update({
    payment_state: 'paid',
    payment_amount: amount,
    payment_currency: currency,
    paid_at: new Date().toISOString(),
    payment_verified_by: admin,
    payment_reject_reason: null,
  }).eq('id', s.id).neq('payment_state', 'paid').select('id')
  if (paymentError || !paid?.length) return `❌ ${code(s)}: could not mark session paid.`
  await logSessionAudit(db, { session_id: s.id, event: 'payment_verified', actor_id: admin, detail: { amount, currency, direct: true } })
  await afterSessionPaid(db, s, amount, currency)
  if (s.schedule_state === 'confirmed') return `💰 ${code(s)} marked paid (${amount} ${currency}).`
  return approveAgreedSession(db, s.id, admin, `💰 ${code(s)} marked paid (${amount} ${currency}).`)
}

/** Admin rejects the receipt with a reason → student is told why and can upload again. */
export async function rejectSessionPayment(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }, reason?: string | null) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s || s.payment_state !== 'proof_submitted') return `ℹ️ ${s ? code(s) : 'Session'}: no receipt is waiting.`
  const cleanReason = String(reason ?? '').trim().slice(0, 300) || null
  await db.from('sessions').update({ payment_state: 'rejected', payment_reject_reason: cleanReason }).eq('id', s.id)
  await logSessionAudit(db, { session_id: s.id, event: 'payment_rejected', actor_id: admin, detail: { reason: cleanReason } })
  const { data: student } = await db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle()
  const to = waNumber(student?.phone)
  if (to) await sendSessionUpdate(db, to, 'student', `⚠️ مقدرناش نأكد الإيصال لحصة *${code(s)}*${cleanReason ? `: ${cleanReason}` : ''}.\nمن فضلك ارفع إيصال أوضح من حسابك أو ابعته هنا:\nhttps://axiomacademyeg.com/dashboard/sessions`, [])
  await pushUser(db, s.student_id, {
    url: '/dashboard/sessions',
    en: { title: code(s), body: `Receipt rejected${cleanReason ? `: ${cleanReason}` : ''}. Please upload a clearer one.` },
    ar: { title: code(s), body: `مقدرناش نأكد الإيصال${cleanReason ? `: ${cleanReason}` : ''}. ارفع إيصال أوضح.` },
  })
  return `↩️ ${code(s)}: receipt rejected and student asked to upload again.`
}

/** Runs every minute from session-reminders: 6h student reminder + 12h admin alert (NEVER auto-cancels). */
export async function checkSessionPayments(db: SupabaseClient, now = Date.now()) {
  const { data: rows } = await db.from('sessions')
    .select('id, ref, student_id, payment_amount, payment_currency, payment_due_at, payment_reminder_sent_at, payment_overdue_alerted_at')
    .in('payment_state', ['link_sent', 'rejected'])
    .neq('status', 'cancelled')
    .not('payment_due_at', 'is', null)
    .limit(100)

  let reminded = 0, alerted = 0
  for (const s of rows ?? []) {
    const dueMs = Date.parse(s.payment_due_at)
    if (!Number.isFinite(dueMs)) continue
    const remindAt = dueMs - PAYMENT_REMINDER_HOURS * 3600 * 1000
    if (!s.payment_reminder_sent_at && now >= remindAt && now < dueMs) {
      const { data: claimed } = await db.from('sessions')
        .update({ payment_reminder_sent_at: new Date(now).toISOString() })
        .eq('id', s.id).is('payment_reminder_sent_at', null).select('id')
      if (claimed?.length) {
        const { data: st } = await db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle()
        const to = waNumber(st?.phone)
        if (to) await sendSessionUpdate(db, to, 'student', `⏰ تذكير بدفع حصة *${code(s)}* (${s.payment_amount ?? 0} EGP).\nباقي أقل من 6 ساعات على المهلة. ارفع الإيصال من حسابك أو ابعته هنا:\nhttps://axiomacademyeg.com/dashboard/sessions`, [])
        reminded++
      }
    }
    if (!s.payment_overdue_alerted_at && now >= dueMs) {
      const { data: claimed } = await db.from('sessions')
        .update({ payment_overdue_alerted_at: new Date(now).toISOString() })
        .eq('id', s.id).is('payment_overdue_alerted_at', null).select('id')
      if (claimed?.length) {
        await notifyAdmin(db, `⏰ *${code(s)}*: عدّت مهلة الـ 12 ساعة للدفع (${s.payment_amount ?? 0} EGP) وما وصلش تأكيد. الحصة ما اتلغتش تلقائي:\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`)
        alerted++
      }
    }
  }
  return { reminded, alerted }
}
