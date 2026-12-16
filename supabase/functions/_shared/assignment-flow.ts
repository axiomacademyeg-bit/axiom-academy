// What each party hears after an assignment step. Used by the CRM, the buttons and the WhatsApp webhook,
// so a step sounds the same however it was triggered. Messages use the approved relay template when the
// 24-hour window is closed, because free-form text and buttons are refused by WhatsApp there.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { driveDownload, driveToken, notifyAdmin, oneLine, refLabel, waMedia, waNumber, waTemplate, waText, windowOpen } from './relay.ts'
import { askChoices } from './session-buttons.ts'
import { pushUser } from './push.ts'

type Row = Record<string, any>
const YES = /^(ok(ay)?|yes|yep|sure|accept(ed)?|confirm(ed)?|i can|can do|تمام|ماشي|موافق|موافقة|اوك|أوك|اوكي|نعم|ايوه|أيوه|ايوا|تبعي|أقدر|اقدر|اكيد|أكيد|حاضر|خلاص|مقبول)(?=[\s.,!؟]|$)/iu
const NO = /(^(no|nope|reject(ed)?|decline(d)?|can'?t|cannot)\b)|(^|\s)(لا|لأ|لاء|مش هقدر|مش قادر|مقدرش|ماقدرش|مش موافق|غير موافق|رفض|صعب|غالي|كتير)(\s|$)/iu

/** yes / no / unclear. A "no" wins, so "ok but I can't" is never taken as acceptance. */
export function readAnswer(text: string | null | undefined): 'yes' | 'no' | null {
  const t = (text ?? '').trim()
  if (!t) return null
  if (NO.test(t)) return 'no'
  return YES.test(t) ? 'yes' : null
}

async function phoneOf(db: SupabaseClient, id: string | null | undefined) {
  if (!id) return null
  const { data } = await db.from('profiles').select('phone').eq('id', id).maybeSingle()
  return waNumber(data?.phone)
}

/** Free-form inside the window, otherwise the approved template. Reports failures to the admin. */
export async function tell(db: SupabaseClient, a: Row, to: string | null, body: string) {
  if (!to) {
    await notifyAdmin(db, `⚠️ ${a.a_code}: no WhatsApp number on file, this was not sent:\n${body}`)
    return false
  }
  const sent = await windowOpen(db, to)
    ? await waText(to, body)
    : await waTemplate(to, 'assignment_relay', [a.title, refLabel(a.ref), 'team', oneLine(body, 900)])
  if (!sent.id) {
    console.error('[assignment-flow] send failed', a.a_code, sent.error)
    const who = sent.error?.startsWith('Held by the reviewer') ? 'Not sent' : 'WhatsApp refused this message'
    await notifyAdmin(db, `⚠️ ${a.a_code}: ${who} (${sent.error ?? 'unknown'}):\n${body}`)
    return false
  }
  return true
}

/** Buttons when the window is open; otherwise the template, and the typed reply is understood too. */
async function askOrTell(db: SupabaseClient, a: Row, opts: { to: string | null; party: 'student' | 'tutor'; kind: any; body: string; ref: Row; hint: string }) {
  if (opts.to && await windowOpen(db, opts.to)) {
    const r = await askChoices(db, { to: opts.to, party: opts.party, kind: opts.kind, sessionId: a.id, body: opts.body, ref: opts.ref })
    if (r?.id) return true
  }
  return tell(db, a, opts.to, `${opts.body} ${opts.hint}`)
}

/** Everything that follows a successful step. A failed notification never undoes the step. */
export async function afterTransition(db: SupabaseClient, action: string, assignmentId: string, extra: Row = {}) {
  const { data: a } = await db.from('assignments').select('*').eq('id', assignmentId).maybeSingle()
  if (!a) return
  const { data: fin } = await db.from('assignment_financials').select('tutor_price_proposed, tutor_cost_agreed').eq('assignment_id', a.id).maybeSingle()
  const [student, tutor] = await Promise.all([phoneOf(db, a.student_id), phoneOf(db, a.tutor_id)])
  const code = a.a_code, cur = a.currency ?? 'AED', price = `${a.student_price_final ?? ''} ${cur}`

  const push = (en: string, ar: string, url = '/dashboard/assignments') =>
    pushUser(db, a.student_id, { url, en: { title: `${code} · ${a.title}`, body: en }, ar: { title: `${code} · ${a.title}`, body: ar } })
  const payLink = () => push(`Payment link for ${price} is ready.`, `رابط الدفع (${price}) جاهز.`).then(() => askOrTell(db, a, {
    to: student, party: 'student', kind: 'assign_pay', ref: { version: a.version, actor_id: a.student_id },
    body: `💳 رابط الدفع لطلب *${code}*\nالمبلغ: *${price}*\n${a.ziina_payment_url}\n\nبعد الدفع ابعت صورة الإيصال هنا.`,
    hint: 'بعد الدفع ابعت صورة الإيصال ردًا على هذه الرسالة.',
  }))

  switch (action) {
    case 'TUTOR_ACCEPT_OFFER':
      await tell(db, a, tutor, `👍 تمام، شكرًا. طلب *${code}* (${a.title}) عندك.\nكام التكلفة اللي تناسبك بالجنيه المصري؟ اكتب المبلغ بس، مثال: 500\nأي نقاش في السعر هيكون مع الإدارة بس.`)
      await notifyAdmin(db, `✅ ${code}: the tutor accepted "${a.title}". I asked for their price.`)
      break
    case 'TUTOR_REJECT_OFFER':
    case 'EXPIRE_TUTOR_OFFER':
      if (extra.tutorPhone) await tell(db, a, extra.tutorPhone, `تمام، شكرًا لردك على *${code}*.`)
      await notifyAdmin(db, `↩️ ${code}: tutor declined. Assign another.`)
      break
    case 'TUTOR_CONFIRM_PRICE':
      await tell(db, a, tutor, `✅ وصلنا السعر (${fin?.tutor_price_proposed} EGP) لطلب *${code}*. هنراجعه ونرجعلك.`)
      await notifyAdmin(db, `💰 ${code}: tutor asks *${fin?.tutor_price_proposed} EGP*. Send me the student's price.`)
      break
    case 'SEND_STUDENT_QUOTE': {
      // The student first: the tutor hears the agreed cost only once the quote has really gone out.
      await push(`Your price is ${price}. Open to accept.`, `السعر: ${price}. افتح للموافقة.`)
      const sent = await askOrTell(db, a, {
        to: student, party: 'student', kind: 'assign_quote', ref: { version: a.version, actor_id: a.student_id },
        body: `📝 *${code}* · ${a.title}\nالسعر: *${price}*\nتحب نكمل؟`,
        hint: 'رد بـ "موافق" للمتابعة أو "لا" لو السعر مش مناسب.',
      })
      if (sent) await tell(db, a, tutor, `📌 تم الاتفاق على *${fin?.tutor_cost_agreed} EGP* لطلب *${code}*. متبدأش الشغل لسه، هنبلغك أول ما الدفع يتأكد.`)
      return sent
    }
    case 'STUDENT_ACCEPT_QUOTE':
      await payLink()
      await notifyAdmin(db, `👍 ${code}: the student accepted ${price}. The Ziina link was sent.`)
      break
    case 'SET_PRICING_AND_LINK':
    case 'SEND_ZIINA_LINK':
      await payLink()
      break
    case 'STUDENT_DECLINE_QUOTE':
      await tell(db, a, student, `تمام، هنراجع السعر لطلب *${code}* ونرجعلك في أقرب وقت.`)
      await notifyAdmin(db, `🤝 ${code}: student declined ${price}. Send me a new price.`)
      break
    case 'VERIFY_PAYMENT':
      await push(`Payment confirmed (${price}). Work has started.`, `تم تأكيد الدفع (${price}). الشغل بدأ.`)
      await tell(db, a, student, `✅ تم تأكيد الدفع لطلب *${code}* (${price}). الشغل بدأ.`)
      await tell(db, a, tutor, `🚀 الدفع اتأكد لطلب *${code}* (${a.title}). تقدر تبدأ الشغل دلوقتي.`)
      break
    case 'REJECT_PAYMENT_PROOF':
      await push('We could not confirm your receipt. Please send a clearer one.', 'مقدرناش نأكد الإيصال. ابعت إيصال أوضح.')
      await askOrTell(db, a, {
        to: student, party: 'student', kind: 'assign_pay', ref: { version: a.version, actor_id: a.student_id },
        body: `⚠️ مقدرناش نأكد الإيصال لطلب *${code}*: ${extra.reason ?? 'الصورة غير واضحة أو الدفع لم يصل بعد.'}\n${a.ziina_payment_url ?? ''}\nمن فضلك ابعت إيصال أوضح.`,
        hint: 'ابعت الإيصال ردًا على هذه الرسالة.',
      })
      break
  }
}

/** Verify and Reject buttons for each admin, carrying their id because the payment gate needs a named admin. */
export async function askAdminToVerify(db: SupabaseClient, assignmentId: string) {
  let asked = 0
  const { data: a } = await db.from('assignments').select('*').eq('id', assignmentId).maybeSingle()
  if (!a || a.payment_collection_state !== 'PROOF_SUBMITTED') return asked
  const { data: admins } = await db.from('profiles').select('id, phone').eq('role', 'admin').not('phone', 'is', null)
  for (const p of admins ?? []) {
    const to = waNumber(p.phone)
    if (to && await windowOpen(db, to)) {
      const r = await askChoices(db, { to, party: 'admin', kind: 'assign_verify', sessionId: a.id, ref: { version: a.version, actor_id: p.id }, expiresMin: 7 * 24 * 60,
        body: `🧾 *${a.a_code}*: receipt, *${a.student_price_final} ${a.currency ?? 'AED'}*. Check Ziina.` })
      if (r?.id) asked++
    }
  }
  return asked
}

/** Shows the admin the receipt itself. The CRM has no viewer, so outside the window the alert says so. */
export async function sendReceiptToAdmin(db: SupabaseClient, a: Row, file: { bytes?: Uint8Array; fileId?: string | null; mime?: string; name?: string }) {
  try {
    let { bytes, mime, name } = file
    if (!bytes && file.fileId) {
      const { data: f } = await db.from('files').select('storage_path, mime_type, original_name').eq('id', file.fileId).maybeSingle()
      if (f?.storage_path?.startsWith('drive:')) {
        bytes = await driveDownload(await driveToken(), f.storage_path.slice(6))
        mime = f.mime_type; name = f.original_name
      }
    }
    if (!bytes) return
    const { data: admins } = await db.from('profiles').select('phone').eq('role', 'admin').not('phone', 'is', null)
    for (const p of admins ?? []) {
      const to = waNumber(p.phone)
      if (to && await windowOpen(db, to)) await waMedia(to, bytes, mime ?? 'image/png', name ?? `${a.a_code}_Receipt`, `🧾 ${a.a_code} receipt`)
    }
  } catch (e) {
    console.error('[assignment-flow] receipt to admin', e)
  }
}
