/* eslint-disable @typescript-eslint/no-explicit-any -- Existing database row and provider payload types */
// Session payment & trial choices after a time is agreed (EGP only, Vodafone Cash first, InstaPay later).
// Every agreed session requires an explicit admin payment choice before confirmation:
//   1. Pay now       → admin sets EGP price → student transfers & uploads receipt → admin confirms → Zoom created.
//   2. Free 20m trial→ Zoom & reminders created now; profiles.trial_used flips only when the session starts;
//                      minute 15 student prompt (Continue (pay) / Stop here); minute 20 admin alert;
//                      Continue (unpaid) pauses tutor neutrally, sends payment flow on same session, 15m unpaid alert.
//   3. Pay later     → Zoom & reminders created now; owed EGP / hours recorded and shown on Admin → Payments "Owed" list.
//   4. Free          → Zoom & reminders created now; nothing owed; mandatory reason recorded.
// Tutors NEVER see price, payment state, owed amounts, or trial status.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { driveToken, driveUpload, notifyAdmin, waMedia, waNumber, windowOpen } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { askChoices } from './session-buttons.ts'
import { MENUS } from './buttons.ts'
import { logSessionAudit } from './session-sla.ts'
import { pushUser } from './push.ts'
import { enqueueMetaCapiEvent } from './meta-capi.ts'
import { hasValidPaymentChoice } from './sessions.ts'
import { sessionCard, sessionFacts, adminCard, factRows } from './admin-card.ts'

type Row = Record<string, any>
export const code = (s: Row) => `S-${s.ref}`
export const PAYMENT_HOURS = 12
export const PAYMENT_REMINDER_HOURS = 6
export const TRIAL_MINUTES = 20
export const TRIAL_PROMPT_MIN = 15
export const TRIAL_ADMIN_ALERT_MIN = 20
export const TRIAL_UNPAID_ALERT_MIN = 15
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024

export async function getPaymentSettings(db: SupabaseClient): Promise<{ vodafone_cash: string; instapay: string }> {
  const { data } = await db.from('assistant_state').select('key, value').in('key', ['payment_vodafone_cash', 'payment_instapay'])
  const map = new Map((data ?? []).map((r) => [r.key, String(r.value ?? '').trim()]))
  return {
    vodafone_cash: map.get('payment_vodafone_cash') ?? '',
    instapay: map.get('payment_instapay') ?? '',
  }
}

export async function isStudentTrialEligible(
  db: SupabaseClient,
  studentId: string,
  excludeSessionId?: string,
): Promise<{ eligible: boolean; reason?: 'trial_used' | 'active_trial_exists' }> {
  const { data: me, error } = await db.from('profiles').select('trial_used').eq('id', studentId).maybeSingle()
  if (error || !me || me.trial_used) return { eligible: false, reason: 'trial_used' }
  let q = db.from('sessions').select('id', { count: 'exact', head: true })
    .eq('student_id', studentId).neq('status', 'cancelled').or('is_trial.eq.true,status.eq.completed,finished_at.not.is.null')
  if (excludeSessionId) q = q.neq('id', excludeSessionId)
  const { count, error: queryError } = await q
  if (queryError || (count ?? 0) > 0) return { eligible: false, reason: 'active_trial_exists' }
  return { eligible: true }
}

/** Legacy signature kept for callers that check credits/trial before admin sets the price. */
export async function sessionPrice(db: SupabaseClient, s: Row): Promise<{ amount: number; currency: 'EGP'; trial: boolean; credit: boolean }> {
  const [{ count }, { data: me }] = await Promise.all([
    db.from('sessions').select('id', { count: 'exact', head: true })
      .eq('student_id', s.student_id).neq('id', s.id).eq('is_test', false).in('status', ['scheduled', 'completed']),
    db.from('profiles').select('free_session_credits, trial_used').eq('id', s.student_id).maybeSingle(),
  ])
  const trial = !me?.trial_used && (count ?? 0) === 0
  const saved = Number(s.payment_amount ?? 0)
  const credit = !trial && Number(me?.free_session_credits ?? 0) > 0
  return { amount: credit ? 0 : (saved > 0 ? saved : 0), currency: 'EGP', trial, credit }
}

async function adminId(db: SupabaseClient, by: { id?: string | null; phone?: string | null }) {
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin')
  return (admins ?? []).find((a) => (by.id ? a.id === by.id : Boolean(by.phone) && waNumber(a.phone) === waNumber(by.phone)))?.id ?? null
}

function formatTransferLines(settings: { vodafone_cash: string; instapay: string }) {
  const vfcLine = settings.vodafone_cash ? `Vodafone Cash: *${settings.vodafone_cash}*` : 'Vodafone Cash: سيتم إرسال الرقم قريبًا'
  const instaLine = settings.instapay ? `\nInstaPay: *${settings.instapay}*` : ''
  return `${vfcLine}${instaLine}`
}

/** Moves session to 'awaiting_price' once both sides agree and alerts admins with the 4 payment choices + CRM link. */
export async function askBookingChoice(db: SupabaseClient, sessionId: string, headline: string) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return ''
  if ((s.payment_state ?? 'none') === 'none') {
    await db.from('sessions').update({ payment_state: 'awaiting_price', payment_currency: 'EGP' }).eq('id', s.id).eq('payment_state', 'none')
  }
  const [facts, elig, { data: me }] = await Promise.all([sessionFacts(db, s.id), isStudentTrialEligible(db, s.student_id, s.id), db.from('profiles').select('free_session_credits').eq('id', s.student_id).maybeSingle()])
  const count = Number(s.student_count ?? 1)
  const credits = Number(me?.free_session_credits ?? 0)
  const choiceBlock = [
    adminCard({ icon: '💳', title: 'اختار طريقة الدفع', code: facts.code, rows: factRows(facts, count > 1 ? [['عدد الطلاب', count]] : []) }),
    '',
    '1️⃣ ادفع الآن — حدد السعر (EGP) + إيصال',
    `2️⃣ تجربة مجانية 20 دقيقة${elig.eligible ? ' (أول حصة)' : ' (غير متاحة)'}`,
    '3️⃣ ادفع بعدين — أكّد دلوقتي وسجّل المستحق',
    '4️⃣ مجانية — أكّد وسجّل السبب',
    ...(credits > 0 ? [`5️⃣ 🎁 الطالب عنده رصيد ${credits} حصة (من حصة اتلغت) — استخدمه وأكّد مجانًا`] : []),
    '',
    facts.link,
  ].join('\n')
  const fullBody = `${headline}\n\n${choiceBlock}`

  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin').not('phone', 'is', null)
  let sentInteractive = 0
  for (const a of admins ?? []) {
    const to = waNumber(a.phone)
    if (!to || !(await windowOpen(db, to))) continue
    const r = await askChoices(db, {
      to,
      party: 'admin',
      kind: 'session_book',
      sessionId: s.id,
      body: fullBody.slice(0, 1000),
      ...(credits > 0 ? { choices: [...MENUS.session_book.choices, { id: 'use_credit', title: `5. Use credit (${credits})` }] } : {}),
      expiresMin: 24 * 60,
    }).catch(() => ({ id: null }))
    if (r?.id) sentInteractive++
  }
  if (!sentInteractive) await notifyAdmin(db, fullBody)
  return choiceBlock
}

/** Choice 1 (Pay now) & post-trial Continue: Admin sets EGP price (> 0) → sends Vodafone Cash details + 12h deadline to student. */
export async function sendSessionPaymentLink(
  db: SupabaseClient,
  sessionId: string,
  by: { id?: string | null; phone?: string | null },
  amountOverride?: number,
) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (!['requested', 'scheduled'].includes(s.status)) return '❌ Session is not active.'
  const isTrialContinue = Boolean(s.is_trial && s.trial_student_choice === 'continue' && s.payment_state !== 'paid')
  if (s.schedule_state === 'confirmed' && !isTrialContinue && !(Number(s.owed_hours) > 0)) return `ℹ️ ${code(s)} is already confirmed.`
  if (s.payment_state === 'paid') return `ℹ️ ${code(s)} is already paid.`
  const amount = Math.round(Number(amountOverride ?? s.payment_amount ?? 0))
  if (!Number.isFinite(amount) || !(amount > 0)) {
    return `❌ Enter a valid amount (> 0 EGP) for ${code(s)}. To make a session free, choose "Free" and provide a reason.`
  }

  const settings = await getPaymentSettings(db)
  const now = new Date()
  const dueAt = new Date(now.getTime() + PAYMENT_HOURS * 3600 * 1000).toISOString()
  const { error } = await db.from('sessions').update({
    payment_state: 'link_sent',
    ...(!s.trial_started_at ? { is_trial: false, trial_minutes: 0 } : {}),
    payment_amount: amount,
    payment_currency: 'EGP',
    payment_url: null,
    payment_link_sent_at: now.toISOString(),
    payment_due_at: dueAt,
    payment_reminder_sent_at: null,
    payment_overdue_alerted_at: null,
    payment_reject_reason: null,
    free_reason: null,
  }).eq('id', s.id)
  if (error) return `❌ Could not save price for ${code(s)}.`
  await logSessionAudit(db, {
    session_id: s.id,
    event: 'payment_price_set',
    actor_id: admin,
    detail: { choice: isTrialContinue ? 'trial_continue' : 'pay_now', amount, currency: 'EGP', due_at: dueAt },
  })

  const { data: subject } = s.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
  const title = subject?.title ?? 'Session'
  const { data: student } = await db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle()
  const to = waNumber(student?.phone)
  const transferLines = formatTransferLines(settings)
  const body = isTrialContinue
    ? `💳 *${code(s)}* · استكمال حصة ${title}\nالمبلغ المطلوب لاستكمال الحصة: *${amount} EGP*\n${transferLines}\n\nحوّل المبلغ وارفع صورة الإيصال أو PDF من حسابك أو ابعتها هنا على الواتساب علشان نكمّل الحصة فورًا:\nhttps://axiomacademyeg.com/dashboard/sessions\n\nTo continue your ${title} session, transfer *${amount} EGP* and upload the receipt in your portal or send it here.`
    : `💳 *${code(s)}* · حصة ${title}\nالمبلغ المطلوب: *${amount} EGP*\n${transferLines}\n\nالمهلة: ${PAYMENT_HOURS} ساعة لتأكيد الحصة (رابط Zoom يصلك بعد تأكيد الدفع).\nبعد التحويل ارفع صورة الإيصال أو PDF من حسابك أو ابعتها هنا على الواتساب:\nhttps://axiomacademyeg.com/dashboard/sessions\n\nAmount due: *${amount} EGP* (${PAYMENT_HOURS}h deadline). Upload your receipt in the portal or send it here to confirm your session.`
  const sent = to ? await sendSessionUpdate(db, to, 'student', body, [{ name: 'session_live_update', params: [title, body] }]) : { id: null }
  await pushUser(db, s.student_id, {
    url: '/dashboard/sessions',
    en: {
      title: `💳 ${code(s)} · ${title}`,
      body: isTrialContinue
        ? `Transfer ${amount} EGP and upload your receipt to continue the session.`
        : `Transfer ${amount} EGP and upload your receipt within 12 hours to confirm.`,
    },
    ar: {
      title: `💳 ${code(s)} · ${title}`,
      body: isTrialContinue
        ? `حوّل ${amount} EGP وارفع الإيصال لاستكمال الحصة.`
        : `حوّل ${amount} EGP وارفع الإيصال خلال 12 ساعة لتأكيد الحصة.`,
    },
  })
  return sent.id
    ? `💳 ${code(s)}: saved ${amount} EGP and sent payment instructions to the student.`
    : `⚠️ ${code(s)}: saved ${amount} EGP (visible in the student portal), but WhatsApp did not deliver (chat closed or no phone).`
}

/** ✅ Records the admin's approval of the agreed time, then the scheduler confirms it (Zoom, notices). */
export async function approveAgreedSession(db: SupabaseClient, sessionId: string, admin: string, prefix = '') {
  const [{ data: c }, { data: s }] = await Promise.all([
    db.from('session_coordination').select('state, revision, proposed_at, agreed_at').eq('session_id', sessionId).maybeSingle(),
    db.from('sessions').select('*').eq('id', sessionId).single(),
  ])
  if (!s) return '❌ Session not found.'
  if (s.schedule_state === 'confirmed') return `${prefix} ✅ ${code(s)} is confirmed.`.trim()
  if (!hasValidPaymentChoice(s)) {
    return `❌ ${code(s)}: choose how the session is paid first (Pay now, Free 20-min trial, Pay later, or Free).`
  }
  if (!c || !(c.state === 'agreed' || (c.state === 'needs_admin' && c.agreed_at))) {
    return `${prefix} ⚠️ ${code(s)}: the agreed time changed or isn't final yet — check CRM → Sessions.`.trim()
  }
  const { data: r, error } = await db.rpc('coordinate_session', { p_session: sessionId, p_actor: admin, p_revision: c.revision, p_action: 'resolve', p_at: c.proposed_at })
  if (error || !r?.ok || r.action !== 'accept') {
    return `${prefix} ❌ ${code(s)} could not be confirmed (${r?.error ?? error?.message ?? 'clash'}). Check CRM → Sessions.`.trim()
  }
  await (await import('./session-coordination.ts')).coordinationMaintenance(db)
  const { data: after } = await db.from('sessions').select('schedule_state').eq('id', sessionId).single()
  return `${prefix} ${after?.schedule_state === 'confirmed' ? `✅ ${code(s)} confirmed. Zoom is ready and both sides were told.` : `⚠️ ${code(s)}: approved, but confirmation didn't finish — I alerted you with details.`}`.trim()
}

/** Choice 2: Free 20-minute trial (first session only unless override = true). trial_used flips only when the session starts. */
export async function confirmTrialSession(
  db: SupabaseClient,
  sessionId: string,
  by: { id?: string | null; phone?: string | null },
) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (!['requested', 'scheduled'].includes(s.status)) return '❌ Session is not active.'
  if (s.schedule_state === 'confirmed') return `ℹ️ ${code(s)} is already confirmed.`
  const elig = await isStudentTrialEligible(db, s.student_id, s.id)
  if (!elig.eligible) {
    return `❌ ${code(s)}: a free trial is available only for the first session.`
  }
  const { error } = await db.from('sessions').update({
    payment_state: 'trial',
    is_trial: true,
    trial_minutes: TRIAL_MINUTES,
    payment_amount: 0,
    payment_currency: 'EGP',
    owed_hours: null,
    free_reason: null,
    payment_due_at: null,
    payment_reject_reason: null,
  }).eq('id', s.id)
  if (error) return `❌ Could not set trial state for ${code(s)}.`
  await logSessionAudit(db, {
    session_id: s.id,
    event: 'payment_trial_selected',
    actor_id: admin,
    detail: { choice: 'trial', trial_minutes: TRIAL_MINUTES,  },
  })
  return approveAgreedSession(db, s.id, admin, `🆓 ${code(s)}: Free ${TRIAL_MINUTES}-minute trial selected.`)
}

/** Choice 3: Pay later — confirms session now and records owed EGP amount and/or hours on the student's session. */
export async function confirmPayLater(
  db: SupabaseClient,
  sessionId: string,
  by: { id?: string | null; phone?: string | null },
  opts?: { amount?: number; hours?: number },
) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (!['requested', 'scheduled'].includes(s.status)) return '❌ Session is not active.'
  if (s.schedule_state === 'confirmed') return `ℹ️ ${code(s)} is already confirmed.`
  const rawAmount = opts?.amount !== undefined ? Number(opts.amount) : 0
  const rawHours = opts?.hours !== undefined ? Number(opts.hours) : 0
  const cleanAmount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount) : null
  const hasExplicitHours = Number.isFinite(rawHours) && rawHours > 0
  if (!cleanAmount && !hasExplicitHours) {
    return `❌ Enter the owed EGP amount (or owed hours) for ${code(s)} before confirming Pay later.`
  }
  const cleanHours = hasExplicitHours ? Math.round(rawHours * 100) / 100 : Math.round(((s.duration ?? 60) / 60) * 100) / 100
  const { error } = await db.from('sessions').update({
    payment_state: 'pay_later',
    payment_amount: cleanAmount,
    owed_hours: cleanHours,
    is_trial: false, trial_minutes: 0,
    payment_currency: 'EGP',
    free_reason: null,
    payment_due_at: null,
    payment_reject_reason: null,
  }).eq('id', s.id)
  if (error) return `❌ Could not record Pay later for ${code(s)}.`
  await logSessionAudit(db, {
    session_id: s.id,
    event: 'payment_pay_later',
    actor_id: admin,
    detail: { choice: 'pay_later', amount: cleanAmount, owed_hours: cleanHours, currency: 'EGP' },
  })
  const label = cleanAmount ? `${cleanAmount} EGP` : `${cleanHours}h`
  if (s.is_group) {
    // The database already moved every friend seat to pay_later; tell each friend what they owe.
    const { data: seats } = await db.from('session_participants').select('student_id, pay_amount').eq('session_id', s.id).eq('pay_state', 'pay_later')
    for (const seat of seats ?? []) {
      const amt = Number(seat.pay_amount ?? 0)
      await pushUser(db, seat.student_id as string, { url: '/dashboard/sessions', en: { title: 'Class confirmed: pay later', body: amt ? `Your seat is confirmed. ${amt} EGP is owed; you can pay it any time from My sessions.` : 'Your seat is confirmed. Payment is pay later.' }, ar: { title: 'الحصة اتأكدت: ادفع بعدين', body: amt ? `مكانك اتأكد. عليك ${amt} جنيه وتقدر تدفعهم في أي وقت من جلساتي.` : 'مكانك اتأكد والدفع بعدين.' } }).catch(() => 0)
    }
  }
  return approveAgreedSession(db, s.id, admin, `📒 ${code(s)}: Pay later recorded (${label} owed).`)
}

/** Choice 4: Free — confirms session now, nothing owed, mandatory reason recorded. */
export async function confirmFreeSession(
  db: SupabaseClient,
  sessionId: string,
  by: { id?: string | null; phone?: string | null },
  reason?: string | null,
) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (!['requested', 'scheduled'].includes(s.status)) return '❌ Session is not active.'
  if (s.schedule_state === 'confirmed') return `ℹ️ ${code(s)} is already confirmed.`
  const cleanReason = String(reason ?? '').trim().slice(0, 300)
  if (!cleanReason) return `❌ Enter a reason to mark ${code(s)} free.`
  const { error } = await db.from('sessions').update({
    payment_state: 'free',
    payment_amount: 0,
    owed_hours: null,
    free_reason: cleanReason,
    is_trial: false, trial_minutes: 0,
    payment_currency: 'EGP',
    payment_due_at: null,
    payment_reject_reason: null,
  }).eq('id', s.id)
  if (error) return `❌ Could not mark ${code(s)} free.`
  await logSessionAudit(db, {
    session_id: s.id,
    event: 'payment_free',
    actor_id: admin,
    detail: { choice: 'free', reason: cleanReason },
  })
  return approveAgreedSession(db, s.id, admin, `🎁 ${code(s)}: Free session recorded (${cleanReason}).`)
}

/** Scenario 4: the admin uses the student's credit (from a cancelled class): one credit is taken and the class is confirmed free. */
export async function useSessionCredit(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('id, ref, student_id, status, schedule_state').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (!['requested', 'scheduled'].includes(s.status) || s.schedule_state === 'confirmed') return `ℹ️ ${code(s)} is not waiting for a payment choice.`
  const { data: took } = await db.rpc('consume_free_session_credit', { p_student: s.student_id, p_session: s.id })
  if (!took) return `❌ ${code(s)}: the student has no credit left.`
  const out = await confirmFreeSession(db, s.id, by, 'Credit from a cancelled class')
  if (/^❌/.test(out)) {
    const { data: p } = await db.from('profiles').select('free_session_credits').eq('id', s.student_id).maybeSingle()
    await db.from('profiles').update({ free_session_credits: Number(p?.free_session_credits ?? 0) + 1 }).eq('id', s.student_id)
    return out
  }
  await logSessionAudit(db, { session_id: s.id, event: 'credit_used', actor_id: admin, detail: { reason: 'cancelled_class_credit' } })
  return out
}

/** Flips profiles.trial_used = true ONLY when a trial session actually starts (Zoom meeting.started or participant_joined). */
export async function markTrialStarted(db: SupabaseClient, sessionId: string) {
  const { data, error } = await db.rpc('mark_trial_started', { p_session: sessionId })
  if (error) throw new Error('Could not record trial start')
  return data === true
}

// Narrow transport boundary lets trial transitions run in the lab without external traffic.
export const trialIO = { send: (...args: Parameters<typeof sendSessionUpdate>) => {
  const [db, to, party, body, templates] = args
  return sendSessionUpdate(db, to, party, body, templates.length ? templates : [{ name: 'session_live_update', params: ['session', body] }])
}, alert: notifyAdmin, push: pushUser, ask: askChoices, stop: stopTrialSession }
export type TrialIO = typeof trialIO

/** Student taps "Continue (pay)" or "Stop here" during a 20-minute free trial (via portal or WhatsApp). */
export async function recordTrialChoice(
  db: SupabaseClient,
  sessionId: string,
  studentId: string,
  choice: 'continue' | 'stop',
  nowMs = Date.now(),
  io: TrialIO = trialIO,
): Promise<{ ok: boolean; error?: string; message: string; already?: boolean }> {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).eq('student_id', studentId).maybeSingle()
  if (!s || !s.is_trial || s.status !== 'scheduled' || s.schedule_state !== 'confirmed' || !s.trial_started_at || !s.trial_prompt_sent_at || s.finished_at) {
    return { ok: false, error: 'not_trial_session', message: 'This session has no active trial prompt.' }
  }
  if (s.trial_student_choice) {
    if (s.trial_student_choice === choice) {
      return { ok: true, already: true, message: choice === 'continue' ? 'Your choice to continue was already recorded.' : 'Your choice to stop after 20 minutes was already recorded.' }
    }
    return { ok: false, error: 'choice_already_recorded', message: 'A choice was already recorded for this trial session.' }
  }

  const nowIso = new Date(nowMs).toISOString()

  if (choice === 'stop') {
    const { data: won } = await db.from('sessions')
      .update({ trial_student_choice: 'stop', trial_choice_at: nowIso })
      .eq('id', s.id).eq('payment_state', s.payment_state).is('trial_student_choice', null).select('id')
    if (!won?.length) return { ok: false, error: 'choice_already_recorded', message: 'A choice was already recorded.' }
    await logSessionAudit(db, { session_id: s.id, event: 'trial_student_choice', actor_id: studentId, detail: { choice: 'stop' } })
    await io.alert(db, await sessionCard(db, s.id, { icon: '⏹️', title: 'الطالب اختار التوقف بعد التجربة', extra: [['القرار', 'Stop here — بدون رسوم'], ['اللي هيحصل', 'الحصة هتنتهي عند الدقيقة 20']] }))
    return {
      ok: true,
      message: '✅ تم تسجيل اختيارك بالتوقف بعد الـ 20 دقيقة المجانية بدون أي رسوم.\nRecorded: stopping after the 20-minute free trial with no charge.',
    }
  }

  // choice === 'continue'
  const alreadyPaid = s.payment_state === 'paid'
  const nextPayState = alreadyPaid
    ? 'paid'
    : ['link_sent', 'proof_submitted', 'rejected'].includes(s.payment_state)
      ? s.payment_state
      : 'awaiting_price'
  const { data: won } = await db.from('sessions')
    .update({
      trial_student_choice: 'continue',
      trial_choice_at: nowIso,
      ...(alreadyPaid ? {} : { trial_continue_paused_at: nowIso }),
      payment_state: nextPayState,
      payment_currency: 'EGP',
    })
    .eq('id', s.id).eq('payment_state', s.payment_state).is('trial_student_choice', null).select('id')
  if (!won?.length) return { ok: false, error: 'choice_already_recorded', message: 'A choice was already recorded.' }
  await logSessionAudit(db, {
    session_id: s.id,
    event: 'trial_student_choice',
    actor_id: studentId,
    detail: { choice: 'continue', paid: alreadyPaid, paused: !alreadyPaid },
  })

  if (alreadyPaid) {
    await io.alert(db, await sessionCard(db, s.id, { icon: '▶️', title: 'الطالب اختار يكمّل الحصة التجريبية', extra: [['القرار', 'Continue'], ['الدفع', 'مدفوعة بالفعل']] }))
    return {
      ok: true,
      message: '✅ تم تسجيل اختيارك لاستكمال الحصة.\nRecorded: continuing your session.',
    }
  }

  // Student has NOT paid yet: session does NOT carry on automatically.
  // 1) Tutor gets a neutral pause message (NO mention of price, money, trial, or payment).
  if (s.tutor_id && !s.is_test) {
    const { data: tutor } = await db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle()
    const tutorTo = waNumber(tutor?.phone)
    if (tutorTo) {
      await io.send(
        db,
        tutorTo,
        'tutor',
        `⏸️ ${code(s)}: Please pause the session for a few minutes, we'll tell you when to continue.`,
        [],
      )
    }
  }

  // 2) Student gets payment details immediately (Vodafone Cash / InstaPay + EGP price if set, or awaiting EGP price).
  const settings = await getPaymentSettings(db)
  const transferLines = formatTransferLines(settings)
  const savedAmount = Number(s.payment_amount ?? 0)
  const studentBody = savedAmount > 0
    ? `⏸️ *${code(s)}* · تم إيقاف الحصة مؤقتًا لحين تأكيد التحويل.\nالمبلغ المطلوب: *${savedAmount} EGP*\n${transferLines}\n\nارفع صورة الإيصال أو PDF من حسابك أو ابعتها هنا على الواتساب علشان نكمّل الحصة فورًا:\nhttps://axiomacademyeg.com/dashboard/sessions\n\nPlease transfer *${savedAmount} EGP* and upload your receipt so we can resume your session.`
    : `⏸️ *${code(s)}* · تم إيقاف الحصة مؤقتًا لاستكمال الدفع.\n${transferLines}\n\nفريقنا بيحدد مبلغ الحصة بالجنيه المصري (EGP) حالًا وهيبعتهولك هنا وفي حسابك علشان تحوّل وترفع الإيصال ونكمّل الحصة فورًا:\nhttps://axiomacademyeg.com/dashboard/sessions\n\nSession paused briefly — our team is sending your EGP amount now so you can transfer via Vodafone Cash and upload the receipt to continue.`

  if (!s.is_test) {
    const { data: st } = await db.from('profiles').select('phone').eq('id', studentId).maybeSingle()
    const studentTo = waNumber(st?.phone)
    if (studentTo) await io.send(db, studentTo, 'student', studentBody, [])
  }

  // 3) Admin is alerted immediately to set the EGP price / confirm receipt.
  await io.alert(db, await sessionCard(db, s.id, { icon: '▶️', title: 'الطالب اختار يكمّل الحصة التجريبية', extra: [['القرار', 'Continue'], ['الدفع', 'لسه ما دفعش'], ['المدرّس', 'اتبلّغ يوقف مؤقتًا']], ask: 'حدد السعر بالجنيه (EGP) علشان الطالب يحوّل ونكمّل' }))
  return { ok: true, message: studentBody }
}

/** Notify tutor (neutrally, NO mention of money/payment) and student that a paused trial session can continue. */
async function resumePausedTrialIfNeeded(db: SupabaseClient, s: Row, admin: string, io: TrialIO = trialIO) {
  if (!s.is_trial || !s.trial_continue_paused_at) return
  await logSessionAudit(db, { session_id: s.id, event: 'trial_resumed_after_payment', actor_id: admin })
  if (s.is_test) return
  const [{ data: tutor }, { data: student }] = await Promise.all([
    s.tutor_id ? db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle(),
  ])
  const tutorTo = waNumber(tutor?.phone)
  if (tutorTo) {
    await io.send(db, tutorTo, 'tutor', `▶️ ${code(s)}: You can continue the session.`, [])
  }
  const studentTo = waNumber(student?.phone)
  if (studentTo) {
    await io.send(
      db,
      studentTo,
      'student',
      `✅ *${code(s)}*: تم تأكيد الدفع — تقدر تكمّل الحصة دلوقتي.\nYou can continue the session.`,
      [],
    )
  }
  await io.push(db, s.student_id, {
    url: '/dashboard/sessions',
    en: { title: `${code(s)} · Continue session`, body: 'Payment confirmed — you can continue the session.' },
    ar: { title: `${code(s)} · كمّل الحصة`, body: 'تم تأكيد الدفع — تقدر تكمّل الحصة دلوقتي.' },
  })
}

/** Sessions waiting for a receipt from this WhatsApp number, ordered oldest first. */
export async function sessionsAwaitingReceiptFor(db: SupabaseClient, number: string) {
  const d = String(number).replace(/\D/g, '')
  const { data: people } = await db.from('profiles').select('id, phone').eq('role', 'student').not('phone', 'is', null)
  const ids = (people ?? []).filter((p) => { const x = String(p.phone).replace(/\D/g, '').replace(/^0+/, ''); return x === d || (x.length >= 9 && d.endsWith(x)) }).map((p) => p.id)
  if (!ids.length) return []
  return awaitingReceipt(db, (q) => q.in('student_id', ids))
}

export async function sessionsAwaitingReceipt(db: SupabaseClient, studentId: string) {
  return awaitingReceipt(db, (q) => q.eq('student_id', studentId))
}

/** Waiting for a receipt: unpaid states, or a short receipt waiting for the rest of the amount (scenario 16). */
// deno-lint-ignore no-explicit-any
async function awaitingReceipt(db: SupabaseClient, who: (q: any) => any): Promise<Row[]> {
  const [{ data: unpaid }, { data: short }] = await Promise.all([
    who(db.from('sessions').select('*')).in('payment_state', ['link_sent', 'rejected', 'pay_later']).neq('status', 'cancelled'),
    who(db.from('sessions').select('*')).eq('payment_state', 'proof_submitted').like('payment_reject_reason', 'short_payment%').neq('status', 'cancelled'),
  ])
  return [...(unpaid ?? []), ...(short ?? [])].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
}
const isShort = (s: Row) => s.payment_state === 'proof_submitted' && String(s.payment_reject_reason ?? '').startsWith('short_payment')

/** Scenario 16: the EGP amount written on a receipt, or null when it can't be read with confidence. Replaceable in tests. */
export const receiptAI = {
  read: async (bytes: Uint8Array, mime: string, name: string): Promise<number | null> => {
    const { askJson, filePart } = await import('./ai.ts')
    const r = await askJson<{ is_receipt: boolean; amount: number | null; currency: string | null; confident: boolean }>(
      `You read Egyptian money-transfer receipts and screenshots (Vodafone Cash, InstaPay, Etisalat/Orange/WE Cash, bank apps, Fawry).
Return the amount that was transferred, exactly as shown, and its currency as written. Ignore fees, the remaining balance, reference and phone numbers.
"is_receipt": false if this is not a payment confirmation. "confident": true only if the transferred amount is clearly visible.`,
      filePart(bytes, mime, name),
      { type: 'object', required: ['is_receipt', 'confident'], properties: { is_receipt: { type: 'boolean' }, amount: { type: 'number', nullable: true }, currency: { type: 'string', nullable: true }, confident: { type: 'boolean' } } },
    ).catch(() => null)
    const amount = Number(r?.amount)
    if (!r?.is_receipt || !r.confident || !(amount > 0)) return null
    if (r.currency && !/^(egp|le|l\.?e\.?|e£|£|جنيه|جم|ج\.م\.?|جنيه مصري)$/i.test(r.currency.trim())) return null
    return Math.round(amount * 100) / 100
  },
}

type AmountCheck = { kind: 'unknown' } | { kind: 'exact' | 'short' | 'over'; total: number; required: number; diff: number }
/** Compares what the receipt(s) show with the price. A receipt for the difference adds to an earlier short one. */
async function checkReceiptAmount(s: Row, bytes: Uint8Array | null, mime: string, name: string): Promise<AmountCheck> {
  const required = Number(s.payment_amount ?? 0)
  if (!bytes || !(required > 0)) return { kind: 'unknown' }
  const read = await receiptAI.read(bytes, mime, name).catch(() => null)
  if (!read) return { kind: 'unknown' }
  const before = isShort(s) ? Number(s.payment_received_amount ?? 0) : 0
  const total = before > 0 && read < required ? Math.round((before + read) * 100) / 100 : read
  const diff = Math.round((total - required) * 100) / 100
  return { kind: Math.abs(diff) < 1 ? 'exact' : diff < 0 ? 'short' : 'over', total, required, diff: Math.abs(diff) }
}
const amountRows = (a: AmountCheck): [string, string][] => a.kind === 'unknown' ? [['المبلغ في الإيصال', 'ماتقريش تلقائي، راجعه بنفسك']]
  : [['المبلغ في الإيصال', `${a.total} EGP`], ['الفرق', a.kind === 'exact' ? 'مطابق ✅' : a.kind === 'short' ? `ناقص ${a.diff} EGP (الطالب اتقاله يحوّل الباقي)` : `زيادة ${a.diff} EGP`]]
const amountFields = (a: AmountCheck) => a.kind === 'unknown' ? { payment_reject_reason: null } : {
  payment_received_amount: a.total,
  payment_reject_reason: a.kind === 'short' ? `short_payment:${a.total}/${a.required}` : null,
}
function amountNote(s: Row, a: AmountCheck) {
  if (a.kind === 'short') return `⚠️ الإيصال${isShort(s) ? 'ات' : ''} اللي وصلتنا لحصة *${code(s)}* فيها *${a.total} جنيه*، والمطلوب *${a.required} جنيه*. فاضل *${a.diff} جنيه*: حوّلهم وابعت إيصال التحويل هنا أو ارفعه من حسابك:\nhttps://axiomacademyeg.com/dashboard/sessions\nلو الإيصال فيه المبلغ كامل، ردّ علينا وهنراجعه.\n\nYour receipt shows ${a.total} EGP and ${a.required} EGP is due. Please transfer the remaining ${a.diff} EGP and send that receipt.`
  if (a.kind === 'over') return `\nملحوظة: الإيصال فيه *${a.total} جنيه* والمطلوب *${a.required} جنيه*، يعني *${a.diff} جنيه* زيادة. الإدارة هتراجع الزيادة وتبلغك.\nNote: you sent ${a.diff} EGP more than due; the team will review it.`
  return ''
}

async function receiptHash(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The same image already used for another class (anyone's) or an assignment. A re-send for the same class is not a duplicate. */
async function duplicateReceipt(db: SupabaseClient, s: Row, hash: string): Promise<{ code: string; id: string | null } | null> {
  const [{ data: other }, { data: proof }] = await Promise.all([
    db.from('sessions').select('id, ref').eq('payment_proof_hash', hash).neq('id', s.id).limit(1),
    db.from('assignment_payment_proofs').select('id, assignment_id').eq('sha256_hash', hash).limit(1),
  ])
  if (other?.[0]) return { code: other[0].ref ? `S-${other[0].ref}` : 'S-?', id: other[0].id }
  if (proof?.[0]) return { code: 'assignment', id: null }
  return null
}

/** Scenario 15: rejected at once; the admin can still confirm by hand (one transfer for two classes). */
async function rejectDuplicate(db: SupabaseClient, s: Row, dup: { code: string; id: string | null }, source: string) {
  await db.from('sessions').update({ payment_state: 'rejected', payment_reject_reason: `duplicate_receipt:${dup.code}` }).eq('id', s.id).in('payment_state', ['link_sent', 'rejected', 'pay_later', 'proof_submitted'])
  await logSessionAudit(db, { session_id: s.id, event: 'payment_proof_duplicate', actor_id: s.student_id, detail: { source, same_as: dup.code, other_session: dup.id } })
  await notifyAdmin(db, await sessionCard(db, s.id, { icon: '⚠️', title: 'إيصال مكرر اترفض تلقائي', extra: [['نفس الصورة اتبعتت قبل كده لـ', dup.code], ['من', source === 'portal' ? 'البورتال' : 'واتساب']],
    ask: 'الطالب اتطلب منه الإيصال الصح. لو التحويل فعلاً كان لحصتين، أكّد الدفع يدوي من صفحة الحصة' })).catch(() => {})
}

/** Records a receipt uploaded through the student portal into private storage bucket `session-receipts`. */
export async function recordPortalReceipt(db: SupabaseClient, studentId: string, sessionId: string, storagePath: string) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).eq('student_id', studentId).maybeSingle()
  if (!s) return { ok: false, error: 'not_found' }
  if (!['link_sent', 'rejected', 'pay_later'].includes(s.payment_state) && !isShort(s)) return { ok: false, error: 'not_awaiting_receipt' }
  if (!storagePath.startsWith(`${studentId}/${sessionId}/`)) return { ok: false, error: 'invalid_path' }
  const { data: blob } = await db.storage.from('session-receipts').download(storagePath)
  const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : null
  const hash = bytes ? await receiptHash(bytes) : null
  if (hash && hash === s.payment_proof_hash && isShort(s)) return { ok: false, error: 'same_receipt', missing: Number(s.payment_amount ?? 0) - Number(s.payment_received_amount ?? 0) }
  const dup = hash ? await duplicateReceipt(db, s, hash) : null
  if (dup) { await rejectDuplicate(db, s, dup, 'portal'); return { ok: false, error: 'duplicate_receipt' } }
  const amount = await checkReceiptAmount(s, bytes, blob?.type || 'image/jpeg', storagePath.split('/').pop() ?? 'receipt')
  await db.from('sessions').update({
    payment_proof_hash: hash,
    payment_state: 'proof_submitted',
    payment_proof_drive_id: `sb:${storagePath}`,
    payment_proof_at: new Date().toISOString(),
    ...amountFields(amount),
  }).eq('id', s.id)
  await logSessionAudit(db, { session_id: s.id, event: 'payment_proof_received', actor_id: studentId, detail: { source: 'portal', path: storagePath, amount: amount.kind === 'unknown' ? null : amount } })
  await notifyAdmin(db, await sessionCard(db, s.id, { icon: '🧾', title: amount.kind === 'short' ? 'الطالب رفع إيصال بمبلغ ناقص' : 'الطالب رفع إيصال الدفع', extra: [['المطلوب', `${s.payment_amount ?? 0} EGP`], ...amountRows(amount), ['من', 'البورتال']], ask: amount.kind === 'short' ? 'مستنيين الباقي. لو القراءة غلط، أكّد الدفع من صفحة الحصة' : 'افتح الحصة وأكّد أو ارفض' }))
  return amount.kind === 'short' || amount.kind === 'over' ? { ok: true, [amount.kind]: { total: amount.total, required: amount.required, diff: amount.diff } } : { ok: true }
}

/** A receipt screenshot arriving on WhatsApp: stored privately, shown to admins with Confirm / Reject. */
export async function receiveSessionReceipt(db: SupabaseClient, s: Row, file: { bytes: Uint8Array; mime: string; name: string }) {
  const hash = await receiptHash(file.bytes)
  if (s.payment_proof_hash && s.payment_proof_hash === hash && isShort(s))
    return `ℹ️ الإيصال ده وصلنا قبل كده لحصة *${code(s)}*. فاضل *${Number(s.payment_amount ?? 0) - Number(s.payment_received_amount ?? 0)} جنيه*: ابعت إيصال تحويل الباقي.`
  if (s.payment_proof_hash && s.payment_proof_hash === hash && s.payment_state === 'proof_submitted')
    return `✅ الإيصال ده وصلنا قبل كده لحصة *${code(s)}* وبنراجعه. مش محتاج تبعته تاني.`
  const dup = await duplicateReceipt(db, s, hash)
  if (dup) { await rejectDuplicate(db, s, dup, 'whatsapp'); return `⚠️ الإيصال ده اتبعت قبل كده لحصة تانية (${dup.code}). ابعت صورة إيصال التحويل الخاص بحصة *${code(s)}*.\nThis receipt was already used for another session. Please send the receipt for *${code(s)}*.` }
  const [driveId, amount] = await Promise.all([
    driveUpload(await driveToken(), file.bytes, `${code(s)}_Receipt.${file.name.split('.').pop() || 'png'}`, file.mime),
    checkReceiptAmount(s, file.bytes, file.mime, file.name),
  ])
  await db.from('sessions').update({
    payment_proof_hash: hash,
    payment_state: 'proof_submitted',
    payment_proof_drive_id: driveId,
    payment_proof_at: new Date().toISOString(),
    ...amountFields(amount),
  }).eq('id', s.id)
  await logSessionAudit(db, { session_id: s.id, event: 'payment_proof_received', actor_id: s.student_id, detail: { source: 'whatsapp', drive_id: driveId, amount: amount.kind === 'unknown' ? null : amount } })
  const read = amountRows(amount).map(([k, v]) => `${k}: ${v}`).join(' · ')
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin').not('phone', 'is', null)
  let asked = 0
  for (const a of admins ?? []) {
    const to = waNumber(a.phone)
    if (!to || !(await windowOpen(db, to))) continue
    await waMedia(to, file.bytes, file.mime, file.name, `🧾 ${code(s)} receipt`).catch(() => {})
    const r = await askChoices(db, { to, party: 'admin', kind: 'session_verify', sessionId: s.id, ref: { actor_id: a.id }, expiresMin: 7 * 24 * 60,
      body: `🧾 *${code(s)}*: إيصال دفع، المطلوب *${s.payment_amount ?? 0} EGP*.\n${read}\nراجع التحويل، ثم:` })
    if (r?.id) asked++
  }
  if (!asked) await notifyAdmin(db, await sessionCard(db, s.id, { icon: '🧾', title: amount.kind === 'short' ? 'الطالب بعت إيصال بمبلغ ناقص' : 'الطالب بعت إيصال دفع', extra: [['المطلوب', `${s.payment_amount ?? 0} EGP`], ...amountRows(amount), ['من', 'واتساب']], ask: amount.kind === 'short' ? 'مستنيين الباقي. لو القراءة غلط، أكّد الدفع من صفحة الحصة' : 'افتح الحصة وأكّد أو ارفض' }))
  if (amount.kind === 'short') return amountNote(s, amount)
  return `✅ وصلنا الإيصال لحصة *${code(s)}*. هنراجعه ونأكدلك في أقرب وقت.${amountNote(s, amount)}\nWe received your receipt for *${code(s)}* and will review it shortly.`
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

/** Admin confirms payment → paid → session is confirmed (or resumed if paused trial). */
export async function verifySessionPayment(db: SupabaseClient, sessionId: string, by: { id?: string | null; phone?: string | null }, io: TrialIO = trialIO) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s || s.status === 'cancelled') return '❌ Session not found or cancelled.'
  if (!['awaiting_price', 'link_sent', 'proof_submitted', 'rejected', 'pay_later'].includes(s.payment_state)) {
    return `ℹ️ ${code(s)}: no payment is waiting (${s.payment_state}).`
  }
  const amount = Number(s.payment_amount ?? 0)
  const currency = 'EGP'
  if (!Number.isFinite(amount) || amount <= 0 || s.payment_state !== 'proof_submitted' || !s.payment_proof_drive_id) return '❌ A positive EGP price and receipt are required.'
  const { data: paid, error: paymentError } = await db.from('sessions').update({
    payment_state: 'paid',
    owed_hours: null,
    trial_continue_paused_at: null,
    payment_amount: amount,
    payment_currency: currency,
    paid_at: new Date().toISOString(),
    payment_verified_by: admin,
    payment_reject_reason: null,
  }).eq('id', s.id).eq('payment_state', s.payment_state).eq('payment_proof_drive_id', s.payment_proof_drive_id).select('id')
  if (paymentError || !paid?.length) return `❌ ${code(s)}: payment could not be confirmed. Refresh and retry.`
  await logSessionAudit(db, { session_id: s.id, event: 'payment_verified', actor_id: admin, detail: { amount, currency } })
  await afterSessionPaid(db, s, amount, currency)
  await resumePausedTrialIfNeeded(db, s, admin, io)
  if (s.schedule_state === 'confirmed') return `💰 ${code(s)}: payment confirmed (${amount} EGP).`
  return approveAgreedSession(db, s.id, admin, `💰 ${code(s)}: payment confirmed (${amount} EGP).`)
}

/** Direct "mark session paid" admin action (for offline transfers or settling an Owed / Pay-later session). */
export async function markSessionPaid(
  db: SupabaseClient,
  sessionId: string,
  by: { id?: string | null; phone?: string | null },
  amountOverride?: number,
  currencyOverride?: string,
) {
  const admin = await adminId(db, by)
  if (!admin) return '❌ Admin identity could not be verified.'
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).single()
  if (!s) return '❌ Session not found.'
  if (s.payment_state === 'paid') return `ℹ️ ${code(s)} is already marked paid.`
  const amount = amountOverride && amountOverride > 0 ? Math.round(amountOverride) : Number(s.payment_amount ?? 0)
  const currency = currencyOverride?.trim().toUpperCase() || 'EGP'
  if (!Number.isFinite(amount) || amount <= 0 || currency !== 'EGP' || s.status === 'cancelled') return '❌ Enter a positive EGP amount for an active session.'
  const { data: paid, error: paymentError } = await db.from('sessions').update({
    payment_state: 'paid',
    owed_hours: null,
    trial_continue_paused_at: null,
    payment_amount: amount,
    payment_currency: currency,
    paid_at: new Date().toISOString(),
    payment_verified_by: admin,
    payment_reject_reason: null,
  }).eq('id', s.id).eq('payment_state', s.payment_state).select('id')
  if (paymentError || !paid?.length) return `❌ ${code(s)}: could not mark session paid.`
  await logSessionAudit(db, { session_id: s.id, event: 'payment_verified', actor_id: admin, detail: { amount, currency, direct: true } })
  await afterSessionPaid(db, s, amount, currency)
  await resumePausedTrialIfNeeded(db, s, admin)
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
  const rejMsg = `⚠️ مقدرناش نأكد الإيصال لحصة *${code(s)}*${cleanReason ? `: ${cleanReason}` : ''}.\nمن فضلك ارفع إيصال أوضح من حسابك أو ابعته هنا:\nhttps://axiomacademyeg.com/dashboard/sessions`
  if (to) await sendSessionUpdate(db, to, 'student', rejMsg, [{ name: 'session_live_update', params: [code(s), rejMsg] }])
  await pushUser(db, s.student_id, {
    url: '/dashboard/sessions',
    en: { title: code(s), body: `Receipt rejected${cleanReason ? `: ${cleanReason}` : ''}. Please upload a clearer one.` },
    ar: { title: code(s), body: `مقدرناش نأكد الإيصال${cleanReason ? `: ${cleanReason}` : ''}. ارفع إيصال أوضح.` },
  })
  return `↩️ ${code(s)}: receipt rejected and student asked to upload again.`
}

/** Opens a 30-minute typed follow-up prompt when an admin taps Pay now / Pay later / Free on WhatsApp. */
export async function openAdminPaymentInput(
  db: SupabaseClient,
  sessionId: string,
  adminPhone: string,
  mode: 'pay_now' | 'pay_later' | 'free',
) {
  const { data: s } = await db.from('sessions').select('id, ref').eq('id', sessionId).maybeSingle()
  if (!s) return '❌ Session not found.'
  const expIso = new Date(Date.now() - 1000).toISOString()
  await db.from('wa_questions').update({ expires_at: expIso })
    .eq('kind', 'admin_pay_input').eq('to_number', adminPhone).is('answered_at', null)
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  await db.from('wa_questions').insert({
    id,
    kind: 'admin_pay_input',
    session_id: s.id,
    party: 'admin',
    to_number: adminPhone,
    ref: { mode },
    expires_at: new Date(Date.now() + 30 * 60000).toISOString(),
  })
  const crmUrl = `https://axiomacademyeg.com/admin/sessions?open=${s.id}`
  if (mode === 'pay_now') return `💳 *${code(s)}* (Pay now): reply with the EGP amount (e.g. *400*), or set it in CRM:\n${crmUrl}`
  if (mode === 'pay_later') return `📒 *${code(s)}* (Pay later): reply with the owed EGP amount (e.g. *400*), or set it in CRM:\n${crmUrl}`
  return `🎁 *${code(s)}* (Free): reply with the reason this session is free, or set it in CRM:\n${crmUrl}`
}

/** Consumes an admin's typed EGP amount or free reason after tapping a WhatsApp session_book choice. */
export async function pendingAdminPaymentInput(db: SupabaseClient, from: string, rawText: string): Promise<string | null> {
  const text = rawText.trim()
  if (!text) return null
  const { data: q } = await db.from('wa_questions')
    .select('id, session_id, ref')
    .eq('kind', 'admin_pay_input')
    .eq('to_number', from)
    .is('answered_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!q || !q.session_id) return null
  const mode = String((q.ref as Record<string, unknown> | null)?.mode ?? '')
  if (mode === 'pay_now' || mode === 'pay_later') {
    const m = text.match(/^(\d+(?:\.\d+)?)\s*(?:egp|جنيه|ج\.?م\.?)?$/i)
    if (!m) return null
    const amount = Number(m[1])
    if (!Number.isFinite(amount) || !(amount > 0)) return null
    const { data: claimed } = await db.from('wa_questions')
      .update({ answered_at: new Date().toISOString(), answer: text.slice(0, 120) })
      .eq('id', q.id).is('answered_at', null).select('id')
    if (!claimed?.length) return null
    return mode === 'pay_now'
      ? sendSessionPaymentLink(db, q.session_id, { phone: from }, amount)
      : confirmPayLater(db, q.session_id, { phone: from }, { amount })
  }
  if (mode === 'free') {
    if (/^(cancel|no|الغاء|إلغاء)$/i.test(text)) {
      await db.from('wa_questions').update({ answered_at: new Date().toISOString(), answer: 'cancelled' }).eq('id', q.id)
      return 'OK — cancelled.'
    }
    const { data: claimed } = await db.from('wa_questions')
      .update({ answered_at: new Date().toISOString(), answer: text.slice(0, 300) })
      .eq('id', q.id).is('answered_at', null).select('id')
    if (!claimed?.length) return null
    return confirmFreeSession(db, q.session_id, { phone: from }, text)
  }
  return null
}

/** End a stopped trial at 20 minutes. Keep retrying if Zoom cannot confirm the end. */
export async function stopTrialSession(db: SupabaseClient, s: Row, now = Date.now()) {
  if (s.trial_student_choice !== 'stop') return false
  if (!s.is_test) {
    const { endMeeting } = await import('./zoom-links.ts')
    const { zoomToken } = await import('./sessions.ts')
    const { data: meetings, error } = await db.from('session_meetings').select('meeting_id, ended_at').eq('session_id', s.id)
    if (error) return false
    try {
      const token = await zoomToken()
      for (const m of meetings ?? []) {
        if (m.ended_at) continue
        const result = await fetch(`https://api.zoom.us/v2/meetings/${encodeURIComponent(m.meeting_id)}`, { headers: { Authorization: `Bearer ${token}` } })
        if (!result.ok) return false
        const info = await result.json()
        if (info.status === 'started' && !await endMeeting(token, m.meeting_id)) return false
      }
    } catch { return false }
  }
  const { data: done, error } = await db.from('sessions').update({
    status: 'completed', lifecycle_state: 'COMPLETED', finished_at: new Date(now).toISOString(),
    payment_state: 'free', payment_amount: 0, owed_hours: null, free_reason: 'Student stopped after the 20-minute trial',
  }).eq('id', s.id).eq('status', 'scheduled').eq('trial_student_choice', 'stop').select('id')
  if (error || !done?.length) return false
  await logSessionAudit(db, { session_id: s.id, event: 'trial_stopped' })
  return true
}

/** Minute-cron for 20-minute free trials: T+15m student prompt, T+20m admin choice alert, and +15m unpaid-continue admin alert. */
export async function checkTrialSessions(db: SupabaseClient, now = Date.now(), io: TrialIO = trialIO) {
  const { data: rows } = await db.from('sessions')
    .select('id, ref, student_id, subject_id, starts_at, duration, status, schedule_state, payment_state, is_trial, is_test, trial_started_at, trial_minutes, trial_prompt_sent_at, trial_student_choice, trial_admin_alerted_at, trial_continue_paused_at, trial_unpaid_alerted_at')
    .eq('is_trial', true)
    .eq('status', 'scheduled')
    .eq('schedule_state', 'confirmed')
    .limit(100)

  let prompted = 0, adminAlerted = 0, unpaidAlerted = 0
  const MIN = 60000

  for (const s of rows ?? []) {
    const startMs = Date.parse(s.trial_started_at ?? '')
    if (!Number.isFinite(startMs)) continue
    const durationMin = Number(s.duration ?? 60)
    const nowIso = new Date(now).toISOString()

    // 1) Minute 15: prompt student "Continue (pay) / Stop here" (WhatsApp + portal).
    if (!s.trial_prompt_sent_at && !s.trial_student_choice && now >= startMs + TRIAL_PROMPT_MIN * MIN && now < startMs + (durationMin + 30) * MIN) {
      const { data: claimed } = await db.from('sessions')
        .update({ trial_prompt_sent_at: nowIso })
        .eq('id', s.id).is('trial_prompt_sent_at', null).select('id')
      if (claimed?.length) {
        const [{ data: st }, { data: sub }] = await Promise.all([
          db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle(),
          s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
        ])
        const title = sub?.title ?? 'Session'
        const promptBody = `⏱️ *${code(s)}* · مرّت 15 دقيقة من الفترة التجريبية المجانية (20 دقيقة) لحصة ${title}.\nتحب تكمل الحصة (بدفع قيمة الحصة بالجنيه المصري) ولا تقف عند الدقيقة 20 بدون أي رسوم؟\n\n15 minutes of your 20-minute free trial have passed. Choose below or in your portal:\nhttps://axiomacademyeg.com/dashboard/sessions`
        if (!s.is_test) {
          const to = waNumber(st?.phone)
          if (to) {
            const asked = await io.ask(db, {
              to,
              party: 'student',
              kind: 'trial_choice',
              sessionId: s.id,
              body: promptBody,
              expiresMin: 60,
            }).catch(() => ({ id: null }))
            if (!asked?.id) await io.send(db, to, 'student', promptBody, [])
          }
          await io.push(db, s.student_id, {
            url: '/dashboard/sessions',
            en: { title: `⏱️ ${code(s)} · 5 min left in free trial`, body: 'Choose Continue (pay) or Stop here.' },
            ar: { title: `⏱️ ${code(s)} · باقي 5 دقائق في التجربة المجانية`, body: 'اختار استكمال الحصة (دفع) أو التوقف عند 20 دقيقة.' },
          })
        }
        await logSessionAudit(db, { session_id: s.id, event: 'trial_prompt_sent', detail: { at_min: TRIAL_PROMPT_MIN } })
        prompted++
      }
    }

    // 2) Minute 20: alert admin with what the student chose (continue, stop, or no answer).
    if (!s.trial_admin_alerted_at && now >= startMs + TRIAL_ADMIN_ALERT_MIN * MIN && now < startMs + (durationMin + 60) * MIN) {
      const { data: claimed } = await db.from('sessions')
        .update({ trial_admin_alerted_at: nowIso })
        .eq('id', s.id).is('trial_admin_alerted_at', null).select('id')
      if (claimed?.length) {
        const choiceLabel = s.trial_student_choice === 'continue'
          ? `استكمال الحصة — Continue (حالة الدفع: ${s.payment_state})`
          : s.trial_student_choice === 'stop'
            ? 'التوقف عند 20 دقيقة — Stop here (بدون رسوم)'
            : 'لم يرد — No answer (القرار عندك ومفيش رسوم تلقائية)'
        await io.alert(db, await sessionCard(db, s.id, { icon: '⏱️', title: 'الدقيقة 20 — الحصة التجريبية', extra: [['اختيار الطالب', choiceLabel]], ask: 'القرار عندك' }))
        await logSessionAudit(db, {
          session_id: s.id,
          event: 'trial_admin_alerted',
          detail: { student_choice: s.trial_student_choice ?? 'no_answer', payment_state: s.payment_state },
        })
        adminAlerted++
      }
    }

    if (s.trial_student_choice === 'stop' && now >= startMs + Number(s.trial_minutes || 20) * MIN) {
      await io.stop(db, s, now)
    }

    // 3) 15 minutes after Continue (pay) if payment is still not confirmed: alert admin (never cancel automatically).
    if (
      s.trial_student_choice === 'continue' &&
      s.payment_state !== 'paid' &&
      s.trial_continue_paused_at &&
      !s.trial_unpaid_alerted_at &&
      now >= Date.parse(s.trial_continue_paused_at) + TRIAL_UNPAID_ALERT_MIN * MIN
    ) {
      const { data: claimed } = await db.from('sessions')
        .update({ trial_unpaid_alerted_at: nowIso })
        .eq('id', s.id).is('trial_unpaid_alerted_at', null).select('id')
      if (claimed?.length) {
        await io.alert(db, await sessionCard(db, s.id, { icon: '⏰', title: 'مرّت 15 دقيقة والدفع لسه ما اتأكدش', extra: [['اختيار الطالب', 'Continue'], ['حالة الدفع', s.payment_state], ['الحصة', 'موقوفة مؤقتًا ولم تُلغَ']], ask: 'أكّد الدفع أو تابع مع الطالب' }))
        await logSessionAudit(db, {
          session_id: s.id,
          event: 'trial_unpaid_15m_alerted',
          detail: { payment_state: s.payment_state },
        })
        unpaidAlerted++
      }
    }
  }

  return { prompted, adminAlerted, unpaidAlerted }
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
        const remMsg = `⏰ تذكير بدفع حصة *${code(s)}* (${s.payment_amount ?? 0} EGP).\nباقي أقل من 6 ساعات على المهلة. ارفع الإيصال من حسابك أو ابعته هنا:\nhttps://axiomacademyeg.com/dashboard/sessions`
        if (to) await sendSessionUpdate(db, to, 'student', remMsg, [{ name: 'session_live_update', params: [code(s), remMsg] }])
        reminded++
      }
    }
    if (!s.payment_overdue_alerted_at && now >= dueMs) {
      const { data: claimed } = await db.from('sessions')
        .update({ payment_overdue_alerted_at: new Date(now).toISOString() })
        .eq('id', s.id).is('payment_overdue_alerted_at', null).select('id')
      if (claimed?.length) {
        await notifyAdmin(db, await sessionCard(db, s.id, { icon: '⏰', title: 'عدّت مهلة الدفع (12 ساعة)', extra: [['المبلغ', `${s.payment_amount ?? 0} EGP`], ['الحالة', 'ما وصلش تأكيد دفع'], ['الحصة', 'ما اتلغتش تلقائي']], ask: 'تابع مع الطالب أو الغي الحصة' }))
        alerted++
      }
    }
  }
  return { reminded, alerted }
}
