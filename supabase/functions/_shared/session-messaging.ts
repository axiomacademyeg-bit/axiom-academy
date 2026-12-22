import { offerTutorChoices } from './buttons.ts'
import { tutorLanguage } from './tutor-time-picker.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, waText, waPost, waTemplate } from './relay.ts'
import { academyPhoneId } from './academy.ts'
import { whatsAppRepliesPaused } from './whatsapp-control.ts'
import { logOperational } from './chat-mode.ts'
import { fallbackDelivery, registerSent } from './whatsapp-delivery.ts'

type Party = 'student' | 'tutor'
async function textFrom(db: SupabaseClient, to: string, body: string, phoneId: string, replyTo?: string, operational = false) {
 if (!operational && await whatsAppRepliesPaused(db)) return { id: null, error: 'paused', sender_phone_id: phoneId }
 const sent = phoneId === env('WHATSAPP_PHONE_ID') ? await waText(to, body, replyTo)
  : await waPost({ to, type: 'text', text: { body, preview_url: false }, ...(replyTo ? { context: { message_id: replyTo } } : {}) }, phoneId)
 // With one number for everyone the CRM inbox shows academy_messages, so automatic messages are kept there too.
 if (sent.id && (phoneId !== env('WHATSAPP_PHONE_ID') || phoneId === await academyPhoneId(db))) {
  await db.from('academy_messages').insert({ number: to, direction: 'out', author: 'ai', kind: 'text', body, wa_message_id: sent.id })
 }
 return { ...sent, sender_phone_id: phoneId }
}

/** The 24-hour window belongs to the sending business number, not the whole account. */
export async function sendScheduleMessage(db: SupabaseClient, to: string, party: Party, name: string, time: string, ref: string, meta?: { sessionId: string; revision: number }): Promise<{ id: string | null; error?: string; error_code?: number; sender_phone_id: string }> {
 const neutral = env('WHATSAPP_PHONE_ID')
 if (await whatsAppRepliesPaused(db)) return { id: null, error: 'paused', sender_phone_id: neutral }
 const dash = party === 'tutor' ? '\nأو من الداشبورد: https://axiomacademyeg.com/tutor' : ''
 // Time offers carry buttons (Confirm/Accept · Suggest another time); typed replies still work.
 if (name === 'session_time_offer' && meta) {
  const lang = party === 'tutor' ? await tutorLanguage(db, to) : 'ar'
  const body = lang === 'en' ? `Proposed session time: ${time}\nChoose below, or reply with another day and time.\n${ref}` : `🗓 الموعد المقترح للحصة: ${time}\nاختار من الأزرار، أو اعمل رد بـ «موافق» أو اقترح يومًا وساعةً بديلة.${dash}\n${ref}`
  const { askChoices } = await import('./session-buttons.ts')
  const sent = await askChoices(db, { to, party, kind: party === 'student' ? 'offer_student' : 'offer_tutor', body, sessionId: meta.sessionId, ref: { revision: meta.revision, lang }, lang, ...(party === 'tutor' ? { choices: offerTutorChoices(lang), template: 'tutor_time_offer_v2_btn', templateFallbacks: [{ name: 'tutor_time_offer_btn', choices: offerTutorChoices(lang).slice(0, 2) }] } : {}), templateParams: [time, ref], expiresMin: 7 * 24 * 60, fallbackText: body })
  if (sent.id) return { id: sent.id, sender_phone_id: (await activeSender(db, to, party)) ?? neutral }
 }
 const body = name === 'session_time_ask'
  ? `الطالب مش هيقدر في موعد ${time}.\nإيه يوم وساعة مناسبين لك؟ (صباحًا ولا مساءً، بتوقيتك)${dash}\n${ref}`
  : name === 'session_time_offer'
  ? `🗓 الموعد المقترح للحصة: ${time}\nاعمل رد على هذه الرسالة بــ «موافق»، أو اقترح يومًا وساعةً بديلة (صباحًا/مساءً).\n${ref}`
  : `✅ تم تأكيد الحصة: ${time}. رابط الدخول يصلك قبل الحصة بخمس دقائق.\n${ref}`
 const phone = await activeSender(db, to, party)
 if (phone) return textFrom(db, to, body, phone)
 const sent = await waTemplate(to, name, [time, ref])
 return { ...sent, sender_phone_id: neutral }
}

/** The business number with an open 24-hour chat for this person, or null. Tutors stay on the neutral line. */
export async function activeSender(db: SupabaseClient, to: string, party: Party): Promise<string | null> {
 const neutral = env('WHATSAPP_PHONE_ID')
 const since = new Date(Date.now() - 23.5 * 3600e3).toISOString()
 const publicPhone = await academyPhoneId(db)
 // One number for everyone (publicPhone === neutral): any message to it opens the window, for tutors too.
 if (party === 'student' || publicPhone === neutral) {
  const { data: recent } = await db.from('academy_messages').select('id').eq('number', to).eq('direction', 'in').gte('created_at', since).limit(1)
  if (recent?.length && publicPhone) return publicPhone
 }
 // Tutors always remain on the neutral line. Public inbound does not open its window.
 const { data: recent } = await db.from('whatsapp_inbox').select('id').eq('from_number', to).eq('phone_number_id', neutral).gte('received_at', since).limit(1)
 if (recent?.length) return neutral
 // Rows logged before sender metadata existed belong to the legacy neutral inbox.
 // Exclude any whose WhatsApp ID is recorded as a public-line inbound.
 const { data: legacy } = await db.from('whatsapp_inbox').select('wa_message_id').eq('from_number', to).is('phone_number_id', null).gte('received_at', since).limit(5)
 for (const inbound of legacy || []) {
  const { data: publicMatch } = await db.from('academy_messages').select('id').eq('wa_message_id', inbound.wa_message_id).eq('direction', 'in').maybeSingle()
  if (!publicMatch) return neutral
 }
 return null
}

type Template = { name: string; params: string[]; button?: string }
/** Free text through the open chat; otherwise each approved template in order (newer ones may still await Meta).
 *  Operational (join links, recordings, notes): independent of the conversational-AI pause. */
export async function sendSessionUpdate(db: SupabaseClient, to: string, party: Party, body: string, templates: Template[]) {
 const sent = await sendSessionUpdateRaw(db, to, party, body, templates)
 await registerSent(db, sent.id, 'operational', to, body.split('\n')[0], body).catch(() => {})
 // Nothing went out (no open chat and no usable template): no failure receipt will come, so use email/push now.
 if (!sent.id) {
  const why = String((sent as { error?: string }).error ?? 'not_sent')
  // A stopped template is our problem, not the person's number: don't mark their WhatsApp as failing.
  await fallbackDelivery(db, '', to, (sent as { error_code?: number }).error_code ?? null, why, body, !['template_unavailable', 'no_template'].includes(why)).catch(() => {})
 }
 return sent
}
async function sendSessionUpdateRaw(db: SupabaseClient, to: string, party: Party, body: string, templates: Template[]) {
 const neutral = env('WHATSAPP_PHONE_ID')
 const phone = await activeSender(db, to, party)
 if (phone) {
  await logOperational(db, phone === neutral ? 'tutoring' : 'academy', to, body).catch(() => {})
  return textFrom(db, to, body, phone, undefined, true)
 }
 let last: { id: string | null; error?: string; error_code?: number } = { id: null, error: 'no_template' }
 // Scenario 55: a template Meta has stopped is skipped, so the next one (or the email/push fallback) is used at once.
 const stopped = await (await import('./session-templates.ts')).unusableTemplates(db, templates.map((t) => t.name)).catch(() => new Set<string>())
 const usable = templates.filter((t) => !stopped.has(t.name))
 if (templates.length && !usable.length) last = { id: null, error: 'template_unavailable' }
 for (const t of usable) {
  last = await waTemplate(to, t.name, t.params, t.button)
  if (last.id) break
 }
 return { ...last, sender_phone_id: neutral }
}

export async function replyScheduleMessage(db: SupabaseClient, to: string, party: Party, incomingPhoneId: string | undefined, body: string, replyTo?: string) {
 const neutral = env('WHATSAPP_PHONE_ID')
 const publicPhone = party === 'student' && incomingPhoneId ? await academyPhoneId(db) : null
 const sender = publicPhone && incomingPhoneId === publicPhone ? publicPhone : neutral
 return textFrom(db, to, body, sender, !incomingPhoneId || sender === incomingPhoneId ? replyTo : undefined)
}
