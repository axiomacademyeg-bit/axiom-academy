import { registerSent } from './whatsapp-delivery.ts'
// WhatsApp buttons and menus. Every question we ask with buttons is a row in wa_questions; each button carries
// "q:<question>:<choice>", so a press is tied to its booking and its exact question. Old or repeated presses are
// answered safely. Inside the 24-hour window: interactive buttons/lists (falling back to numbered text); outside it:
// approved templates with quick-reply buttons. Typed replies ("1", "2", text) keep working everywhere.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export type Party = 'student' | 'tutor' | 'admin'
export type Kind = 'offer_student' | 'offer_tutor' | 'reminder' | 'student_problem' | 'student_menu' | 'early_end' | 'student_choice'
  | 'tutor_end' | 'admin_agreement' | 'admin_review' | 'ask_tutor' | 'admin_pay_input' | 'test'
  | 'session_book' | 'session_verify' | 'trial_choice' | 'readiness' | 'sub_offer' | 'tutor_absent' | 'rate_session'
  | 'pick_day' | 'pick_period' | 'pick_time' | 'pick_confirm'
  | 'assign_intake' | 'assign_offer' | 'assign_price' | 'assign_quote' | 'assign_pay' | 'assign_verify' | 'assign_qa'
/** repeat: a request button — answers every time it's pressed while valid. Otherwise a decision: acts once. */
export type Choice = { id: string; title: string; typed?: string; repeat?: boolean }

export type MenuKind = Exclude<Kind, 'ask_tutor' | 'admin_pay_input'>
/** Titles: buttons ≤ 20 chars, list rows ≤ 24 (WhatsApp limits). `typed` = what the press means in the existing typed flow. */
export const MENUS: Record<MenuKind, { choices: Choice[]; template: string; list?: boolean }> = {
  offer_student: { template: 'student_time_offer_btn', choices: [{ id: 'confirm', title: 'تأكيد الموعد', typed: 'موافق' }, { id: 'suggest', title: 'اقترح موعد آخر', repeat: true }] },
  offer_tutor: { template: 'tutor_time_offer_btn', choices: [{ id: 'accept', title: 'موافق', typed: 'موافق' }, { id: 'suggest', title: 'اقترح موعد آخر', repeat: true }, { id: 'decline', title: 'مش هقدر', typed: 'لا أستطيع' }] },
  pick_day: { template: '', choices: [], list: true },
  pick_period: { template: '', choices: [] },
  pick_time: { template: '', choices: [], list: true },
  pick_confirm: { template: '', choices: [] },
  reminder: { template: 'session_reminder_btn', choices: [{ id: 'join', title: 'ادخل الحصة', repeat: true }, { id: 'change', title: 'تغيير الموعد' }, { id: 'problem', title: 'عندي مشكلة', repeat: true }] },
  student_problem: { template: '', choices: [{ id: 'link', title: 'ابعتلي الرابط', repeat: true }, { id: 'cant', title: 'مش هقدر أحضر' }, { id: 'support', title: 'كلّم الدعم' }] },
  student_menu: { template: 'student_session_menu', list: true, choices: [{ id: 'notes', title: 'الملاحظات', repeat: true }, { id: 'recording', title: 'التسجيل', repeat: true }, { id: 'ask', title: 'اسأل المدرّس', repeat: true }, { id: 'book', title: 'احجز حصة جديدة', repeat: true }] },
  early_end: { template: 'tutor_early_end_btn', choices: [{ id: 'problem', title: 'مشكلة - رابط جديد', typed: '1' }, { id: 'finished', title: 'الحصة خلصت', typed: '2' }] },
  tutor_absent: { template: '', choices: [{ id: 'wait', title: 'هستنى' }, { id: 'cancel', title: 'إلغاء الحصة' }] },
  rate_session: { template: '', list: true, choices: [{ id: 'five', title: '⭐⭐⭐⭐⭐ ممتازة' }, { id: 'four', title: '⭐⭐⭐⭐ كويسة' }, { id: 'three', title: '⭐⭐⭐ مقبولة' }, { id: 'two', title: '⭐⭐ مش كويسة' }, { id: 'one', title: '⭐ وحشة' }] },
  student_choice: { template: 'tutor_student_left_btn', choices: [{ id: 'wait', title: 'استنى', typed: '1' }, { id: 'link', title: 'رابط جديد', typed: '2' }, { id: 'end', title: 'إنهاء الحصة', typed: '3' }] },
  tutor_end: { template: 'tutor_session_end_btn', choices: [{ id: 'notes', title: 'رفع الملاحظات', repeat: true }, { id: 'problem', title: 'الإبلاغ عن مشكلة' }] },
  admin_agreement: { template: 'admin_agreement_btn', choices: [{ id: 'approve', title: 'Approve' }, { id: 'reject', title: 'Reject' }] },
  session_book: { template: '', list: true, choices: [
    { id: 'pay_now', title: '1. Pay now (EGP)', repeat: true },
    { id: 'trial', title: '2. Free 20m trial' },
    { id: 'pay_later', title: '3. Pay later (owed)', repeat: true },
    { id: 'free', title: '4. Free (reason)', repeat: true },
  ] },
  session_verify: { template: '', choices: [{ id: 'verify', title: 'Verify payment' }, { id: 'reject', title: 'Reject receipt' }] },
  sub_offer: { template: '', choices: [{ id: 'accept', title: 'أقبلها' }, { id: 'decline', title: 'مش هقدر' }] },
  readiness: { template: '', choices: [{ id: 'ready', title: 'جاهز' }, { id: 'help', title: 'محتاج مساعدة', repeat: true }] },
  trial_choice: { template: '', choices: [{ id: 'continue', title: 'Continue (pay)' }, { id: 'stop', title: 'Stop here' }] },
  test: { template: '', choices: [{ id: 'one', title: 'Button 1', repeat: true }, { id: 'two', title: 'Button 2', repeat: true }] },
  admin_review: { template: 'admin_review_btn', choices: [{ id: 'makeup', title: 'Make-up' }, { id: 'finished', title: 'Treat as finished' }, { id: 'cancelled', title: 'Cancel' }] },
  assign_intake: { template: '', choices: [{ id: 'finish', title: 'Finish Uploading' }, { id: 'cancel', title: 'Cancel' }] },
  assign_offer: { template: '', choices: [{ id: 'accept', title: 'Accept Offer' }, { id: 'reject', title: 'Reject Offer' }] },
  assign_price: { template: '', choices: [{ id: 'confirm', title: 'Confirm Amount' }, { id: 'change', title: 'Change Amount', repeat: true }] },
  assign_quote: { template: '', choices: [{ id: 'accept', title: 'موافق' }, { id: 'decline', title: 'السعر غير مناسب' }] },
  assign_pay: { template: '', choices: [{ id: 'paid', title: 'Send Screenshot', repeat: true }, { id: 'help', title: 'Need Help', repeat: true }] },
  assign_verify: { template: '', choices: [{ id: 'verify', title: 'Verify Payment' }, { id: 'reject', title: 'Reject Receipt' }] },
  assign_qa: { template: '', choices: [{ id: 'deliver', title: 'Approve & Deliver' }, { id: 'revise', title: 'Request Revision' }] },
}

export const offerTutorChoices = (lang: 'ar' | 'en'): Choice[] => lang === 'ar' ? MENUS.offer_tutor.choices : [
  { id: 'accept', title: 'Accept', typed: 'yes' },
  { id: 'suggest', title: 'Suggest another time', repeat: true },
  { id: 'decline', title: "Can't take it", typed: 'cannot take it' },
]

export const payload = (qid: string, choice: string) => `q:${qid}:${choice}`
export function parsePayload(id: string | null | undefined) {
  const m = String(id ?? '').match(/^q:([A-Za-z0-9]{6,32}):([a-z_]{1,20})$/)
  return m ? { qid: m[1], choice: m[2] } : null
}
/** The press inside an inbound message: interactive reply (button or list) or a template quick reply. */
export function pressOf(m: { type?: string; interactive?: { type?: string; button_reply?: { id?: string }; list_reply?: { id?: string } }; button?: { payload?: string; text?: string }; text?: { body?: string } }) {
  const id = m?.type === 'interactive' ? (m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id) : m?.type === 'button' ? m.button?.payload : null
  return parsePayload(id)
}

/** The numbered-text version (also what people can type). */
export function numbered(body: string, choices: Choice[], party: Party) {
  const n = ['1️⃣', '2️⃣', '3️⃣', '4️⃣']
  return `${body}\n\n${choices.map((c, i) => `${n[i] ?? `${i + 1}.`} ${c.title}`).join('\n')}\n${party === 'admin' ? 'Reply with the number.' : 'رد بالرقم.'}`
}

/** The interactive payload: reply buttons (≤ 3) or a list (≤ 10 rows). */
export function interactive(to: string, qid: string, body: string, choices: Choice[], list = false, lang: 'ar' | 'en' = 'ar') {
  const b = body.slice(0, 1024)
  return list || choices.length > 3
    ? { to, type: 'interactive', interactive: { type: 'list', body: { text: b }, action: { button: lang === 'en' ? 'Choose' : 'اختار', sections: [{ title: lang === 'en' ? 'Choose' : 'اختار', rows: choices.slice(0, 10).map((c) => ({ id: payload(qid, c.id), title: c.title.slice(0, 24) })) }] } } }
    : { to, type: 'interactive', interactive: { type: 'button', body: { text: b }, action: { buttons: choices.map((c) => ({ type: 'reply', reply: { id: payload(qid, c.id), title: c.title.slice(0, 20) } })) } } }
}

/** A template whose quick-reply buttons carry this question's payloads. Body params can't hold new lines. */
export function templatePayload(to: string, name: string, language: string, qid: string, params: string[], choices: Choice[]) {
  return { to, type: 'template', template: { name, language: { code: language }, components: [
    ...(params.length ? [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: t.replace(/\s*\n+\s*/g, ' · ').slice(0, 900) })) }] : []),
    ...choices.map((c, i) => ({ type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload: payload(qid, c.id) }] })),
  ] } }
}

export type Sender = {
  post: (p: Record<string, unknown>, phoneId?: string) => Promise<{ id: string | null; error?: string }>
  windowPhone: (to: string, party: Party) => Promise<string | null>          // business number with an open chat, or null
  text: (to: string, body: string, phoneId: string) => Promise<{ id: string | null; error?: string }>
}

/** Ask with buttons. Returns the WhatsApp id of what was sent (interactive, numbered text or template). */
export async function ask(db: SupabaseClient, s: Sender, q: { to: string; party: Party; kind: MenuKind; body: string; sessionId?: string | null; ref?: Record<string, unknown>; templateParams?: string[]; expiresMin?: number; fallbackText?: string; template?: string; choices?: Choice[]; lang?: 'ar' | 'en'; templateFallbacks?: { name: string; choices: Choice[] }[] }) {
  const menu = MENUS[q.kind]
  const choices = q.choices ?? menu.choices
  if (!choices.length || choices.length > 10 || choices.some(c => !/^[a-z_]{1,20}$/.test(c.id)) || new Set(choices.map(c => c.id)).size !== choices.length) return { id: null, error: 'invalid_choices', question: '' }
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  const expires = new Date(Date.now() + (q.expiresMin ?? 24 * 60) * 60000).toISOString()
  const target = q.kind.startsWith('assign_') ? { assignment_id: q.sessionId ?? null } : { session_id: q.sessionId ?? null }
  const saved = await db.from('wa_questions').insert({ id, kind: q.kind, ...target, party: q.party, to_number: q.to, ref: { ...q.ref, ...(q.choices ? { choices } : {}), ...(q.lang ? { lang: q.lang } : {}) }, expires_at: expires })
  // A button we can't recognise later must not be sent: the caller falls back to plain text.
  if (saved?.error) { console.error('[buttons] save failed', q.kind, saved.error.message); return { id: null, error: `question not saved: ${saved.error.message}`, question: id } }
  let sent: { id: string | null; error?: string; via?: string } = { id: null, error: 'not_sent' }
  const phone = await s.windowPhone(q.to, q.party)
  if (phone) {
    sent = { ...(await s.post(interactive(q.to, id, q.body, choices, menu.list, q.lang), phone)), via: 'interactive' }
    // Interactive refused: the numbered text, which the typed flow understands.
    // (A time offer falls back to its own wording, which the typed flow already understands.)
    if (!sent.id && sent.error) sent = { ...(await s.text(q.to, q.fallbackText ?? numbered(q.body, choices, q.party), phone)), via: 'text', error: sent.error }
  } else if ((q.template ?? menu.template) && q.templateParams) {
    const candidates = [{ name: q.template ?? menu.template, choices: q.kind === 'offer_tutor' && !(q.template ?? '').includes('_v2_') ? choices.slice(0, 2) : choices }, ...(q.templateFallbacks ?? [])]
    const languages = q.party === 'admin' ? ['en'] : q.lang === 'en' ? ['en', 'ar'] : ['ar', 'en']
    templates: for (const candidate of candidates) {
      for (const lang of languages) {
        sent = { ...(await s.post(templatePayload(q.to, candidate.name, lang, id, q.templateParams, candidate.choices))), via: `template_${lang}` }
        // An uncertain send must never trigger another template or language.
        if (sent.id || !sent.error) break templates
      }
    }
  }
  await registerSent(db, sent.id, 'button', q.to, `${q.kind} via ${sent.via}`, q.body).catch((e) => console.error('[buttons] delivery registration', e))
  await db.from('wa_questions').update({ wa_message_id: sent.id, sent_via: sent.via ?? null, ...(sent.error ? { send_error: String(sent.error).slice(0, 500) } : {}) }).eq('id', id)
  return { ...sent, question: id }
}

export type Question = { id: string; kind: Kind; session_id: string | null; assignment_id?: string | null; party: Party; to_number: string; ref: Record<string, unknown>; wa_message_id: string | null; expires_at: string; answered_at: string | null; answer: string | null }

/** Is the question still the live one? (state changed, superseded, or past its time → expired) */
export type Validity = (q: Question, choice: Choice) => Promise<boolean>
/** Taps or webhook re-deliveries of the same request button within this many seconds get no second answer. */
export const RAPID_SECONDS = 5

/** Claim a press once: valid → the choice; otherwise why not. Every press is logged. */
export async function claimPress(db: SupabaseClient, press: { qid: string; choice: string }, from: string, stillValid: Validity, now = Date.now()) {
  const { data: q } = await db.from('wa_questions').select('*').eq('id', press.qid).maybeSingle()
  const log = (result: string) => db.from('chat_mode_log').insert({ line: q?.party === 'student' ? 'academy' : 'tutoring', number: from, event: 'button', detail: `${press.qid}:${press.choice} → ${result}` })
  if (!q || q.to_number.replace(/\D/g, '').slice(-9) !== from.replace(/\D/g, '').slice(-9)) { await log('unknown'); return { status: 'expired' as const, q: null } }
  const menu = (q.kind === 'ask_tutor' || q.kind === 'admin_pay_input') ? null : MENUS[q.kind as MenuKind]
  const choices: Choice[] = q.kind.startsWith('pick_') && Array.isArray(q.ref?.choices) ? q.ref.choices : menu?.choices ?? []
  const choice = choices.find((c) => c.id === press.choice)
  if (!choice) { await log('bad_choice'); return { status: 'expired' as const, q } }
  // Request buttons: answer every press while valid; only swallow a near-instant repeat.
  if (choice.repeat) {
    if (Date.parse(q.expires_at) < now || !(await stillValid(q as Question, choice))) { await log('expired'); return { status: 'expired' as const, q, choice } }
    const { data: fresh } = await db.from('wa_questions').update({ last_press_at: new Date(now).toISOString() }).eq('id', q.id)
      .or(`last_press_at.is.null,last_press_at.lt.${new Date(now - RAPID_SECONDS * 1000).toISOString()}`).select('id')
    if (!fresh?.length) { await log('rapid_repeat'); return { status: 'rapid' as const, q, choice } }
    await log('request'); return { status: 'ok' as const, q: q as Question, choice }
  }
  if (q.answered_at) { await log('duplicate'); return { status: 'duplicate' as const, q, choice } }
  if (Date.parse(q.expires_at) < now || !(await stillValid(q as Question, choice))) {
    await db.from('wa_questions').update({ answered_at: new Date(now).toISOString(), answer: `expired:${press.choice}` }).eq('id', q.id).is('answered_at', null)
    await log('expired'); return { status: 'expired' as const, q, choice }
  }
  const { data: won } = await db.from('wa_questions').update({ answered_at: new Date(now).toISOString(), answer: press.choice }).eq('id', q.id).is('answered_at', null).select('id')
  if (!won?.length) { await log('duplicate'); return { status: 'duplicate' as const, q, choice } }
  await log('accepted')
  return { status: 'ok' as const, q: q as Question, choice }
}

export const EXPIRED = { ar: '⌛ الاختيار ده انتهت صلاحيته — الوضع اتغير. لو محتاج حاجة اكتبها هنا.', en: '⌛ That choice has expired — things have changed since. Tell me here if you still need something.' }
export const DUPLICATE = { ar: '👍 اختيارك وصلنا بالفعل.', en: '👍 Your choice was already received.' }
