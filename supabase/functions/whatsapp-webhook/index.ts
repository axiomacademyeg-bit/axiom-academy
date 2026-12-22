import '../_shared/ops.ts'
import { captureAdClick, observeCampaignInbound } from '../_shared/whatsapp-conversions.ts'
/* eslint-disable @typescript-eslint/no-explicit-any -- Meta webhook payloads vary by event type */
import { brain } from '../_shared/brain.ts'
import { afterTransition, readAnswer } from '../_shared/assignment-flow.ts'
import { recordWhatsAppDelivery } from '../_shared/whatsapp-delivery.ts'
import { handleSessionCoordination, pendingOfferFor } from '../_shared/session-coordination.ts'
import { sendSessionUpdate } from '../_shared/session-messaging.ts'
import { FINISHED, NOTES_LABEL } from '../_shared/session-notes.ts'
import { agentOff, whatsAppRepliesPaused } from '../_shared/whatsapp-control.ts'
import { supportSwipe } from '../_shared/support.ts'
import { claimNotesAsk, finishSession, notesRequest, rejoinRequest, reviewSession, studentRejoin, tutorDisruptionReply } from '../_shared/session-disruption.ts'
import { askChoices, handlePress, pendingTutorQuestion } from '../_shared/session-buttons.ts'
import { pendingAdminPaymentInput } from '../_shared/session-payment.ts'
import { parsePriceProposal, TUTOR_CURRENCY, type TransitionAction, transitionAssignment } from '../_shared/assignment-state.ts'
import { customerWhileHuman, heldSchedulingReply, isHuman, logIfHuman, matchTarget, parseCommand, setMode, staffMessage } from '../_shared/chat-mode.ts'
// Incoming WhatsApp messages to the "Tutoring" number (Meta webhook).
// • Assignments: tutor ⇄ student messages are checked (filter + AI) and relayed — see _shared/relay.ts.
//   Matched by WhatsApp's swipe-reply, an "#A12" code, or the sender's only open assignment.
// • Session notes: a tutor's reply after a session (text, photos, documents) is attached to that session;
//   the student gets it in the app and by email (at most once an hour per session).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { asksForDashboard, tutorLink } from '../_shared/tutor-access.ts'
import { handleAdmin } from '../_shared/agent.ts'
import { handleTutoringChat } from '../_shared/tutoring.ts'
import { receivePaymentProof, tutorReply } from '../_shared/worker.ts'
import { parseVerifyStudent, verifyStudent } from '../_shared/chat-assignment.ts'
import { moderate, moneyTalk, notesWindowOpen, openNotesWindow, relayBlocked } from '../_shared/relay.ts'
import { downloadVoice, transcribeVoice } from '../_shared/voice.ts'
import { atDesk, handleAcademy, academyEcho, academyPhoneId } from '../_shared/academy.ts'
import { env, esc, digits, waNumber, emailAdmins, notifyAdmin, logOutbox, refLabel, waText, waDownload, driveToken, driveUpload, MIME_EXT, relay, flushPending, driveShare, type Assignment, type Party } from '../_shared/relay.ts'

async function validSignature(raw: string, header: string | null) {
  if (!env('WHATSAPP_APP_SECRET') || !header?.startsWith('sha256=')) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env('WHATSAPP_APP_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))
  const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('')
  return hex === header.slice(7)
}

const OPEN = ['assigned', 'in_progress', 'delivered']

/** Which assignment is this message about? Swipe-reply → "#A12" → the sender's only open one. */
async function findAssignment(db: SupabaseClient, party: Party, profileId: string, contextId: string | null, text: string | null) {
  const col = party === 'tutor' ? 'tutor_id' : 'student_id'
  if (contextId) {
    const { data: direct } = party === 'tutor' ? await db.from('assignments').select('*').eq('tutor_wa_message_id', contextId).eq(col, profileId).maybeSingle() : { data: null }
    if (direct) return { a: direct as Assignment, open: [] }
    const { data: m } = await db.from('assignment_messages').select('assignment_id').eq('out_wa_message_id', contextId).maybeSingle()
    if (m) {
      const { data: a } = await db.from('assignments').select('*').eq('id', m.assignment_id).eq(col, profileId).maybeSingle()
      if (a) return { a: a as Assignment, open: [] }
    }
  }
  const { data: open } = await db.from('assignments').select('*').eq(col, profileId).in('status', OPEN).order('created_at', { ascending: false })
  // Both A-1013 (ref 13) and the older A13.
  const code = text?.match(/#?\s*A[\s-]?(\d{2,6})\b/i)?.[1]
  const byCode = code ? (open ?? []).find((x) => x.ref === Number(code) || x.ref === Number(code) - 1000) : null
  if (byCode) return { a: byCode as Assignment, open: open ?? [] }
  const active = (open ?? []).filter((x) => x.status !== 'delivered')
  return { a: (active.length === 1 ? active[0] : null) as Assignment | null, open: open ?? [] }
}

/** The tutor's latest finished session (48 h), for after-session notes. */
/** The tutor's session that is running, just finished, or about to start (tutors often start early or end early). */
async function recentSession(db: SupabaseClient, tutorId: string) {
  const { data } = await db.from('sessions').select('*').eq('tutor_id', tutorId).in('status', ['scheduled', 'completed'])
    .lte('starts_at', new Date(Date.now() + 60 * 60000).toISOString()).gte('starts_at', new Date(Date.now() - 24 * 3600e3).toISOString())
    .order('starts_at', { ascending: false }).limit(1)
  return data?.[0] ?? null
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  // Meta's one-time check when the webhook address is saved.
  if (req.method === 'GET') {
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && env('WHATSAPP_VERIFY_TOKEN') && url.searchParams.get('hub.verify_token') === env('WHATSAPP_VERIFY_TOKEN')
    return new Response(ok ? url.searchParams.get('hub.challenge') ?? '' : 'forbidden', { status: ok ? 200 : 403 })
  }
  const raw = await req.text()
  if (!(await validSignature(raw, req.headers.get('x-hub-signature-256')))) return new Response('bad signature', { status: 401 })

  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const evt = JSON.parse(raw)
  const messages = (evt.entry ?? []).flatMap((e: any) => (e.changes ?? []).flatMap((c: any) =>
    (c.value?.messages ?? []).map((m: any) => {
      // The sender's number is normally m.from; newer payloads may only carry it on the contact (wa_id).
      const contact = c.value?.contacts?.find((x: any) => x.wa_id === m.from || x.user_id === m.from_user_id) ?? c.value?.contacts?.[0]
      const from = m.from ?? contact?.wa_id ?? null
      if (!m.from) console.warn('[whatsapp-webhook] message without sender')
      return { ...m, from, _wabaId: e.id, _phoneId: c.value?.metadata?.phone_number_id ?? null, _profileName: contact?.profile?.name ?? null, _raw: null }
    })))

  // Attribution must be durable before ACK; a failure asks Meta to retry without running replies.
  try { for (const m of messages) { await observeCampaignInbound(db, m); await captureAdClick(db, m) } }
  catch { return new Response('attribution temporarily unavailable', { status: 503 }) }

  // Answer Meta at once (it retries slow webhooks); checking and relaying continue in the background.
  // Messages staff send from the Axiom phone app (coexistence) arrive as echoes.
  const echoes = (evt.entry ?? []).flatMap((e: any) => (e.changes ?? []).flatMap((c: any) =>
    (c.value?.message_echoes ?? []).map((x: any) => ({ ...x, _phoneId: c.value?.metadata?.phone_number_id ?? null }))))
  const work = (async () => {
    for (const entry of evt.entry ?? []) for (const change of entry.changes ?? []) for (const status of change.value?.statuses ?? []) {
      try { await recordWhatsAppDelivery(db, status, change.value?.metadata?.phone_number_id ?? null) } catch (error) { console.error('[whatsapp-webhook] delivery receipt', error) }
    }
    // Scenario 55: Meta paused/rejected/re-approved one of our templates.
    for (const entry of evt.entry ?? []) for (const change of entry.changes ?? []) if (change.field === 'message_template_status_update' && change.value?.message_template_name) {
      try { await (await import('../_shared/session-templates.ts')).noteTemplateStatus(db, String(entry.id), String(change.value.message_template_name), String(change.value.message_template_language ?? 'ar'), String(change.value.event ?? ''), change.value.reason ?? null) }
      catch (error) { console.error('[whatsapp-webhook] template status', error) }
    }
    const academy = await academyPhoneId(db)
    for (const e of echoes) {
      try {
        if (academy && e._phoneId === academy) await academyEcho(db, e)
        else if (e.to && e.id) { await logOutbox(String(e.to), e, e.id, 'staff'); await staffMessage(db, 'tutoring', String(e.to)) }   // typed in the Tutoring phone app
      } catch (err) { console.error('[whatsapp-webhook] echo', err) }
    }
    // Operational pause: keep inbound text/metadata, but do not invoke replying agents.
    // Outbound echoes and independently scheduled reminders continue to be logged/sent.
    const { data: pause, error: pauseError } = await db.from('assistant_state').select('value').eq('key', 'whatsapp_replies_paused').maybeSingle()
    const repliesPaused = Boolean(pauseError) || pause?.value === 'true'
    for (const m of messages) {
      try { await processMessage(db, m, academy, repliesPaused) } catch (e) { console.error('[whatsapp-webhook]', m.id, e) }
      // Inbox: keep the media id so the CRM can play voice notes and show photos/files.
      const mediaId = m[m.type]?.id
      if (academy && m._phoneId === academy && mediaId) {
        try { await db.from('academy_messages').update({ media_url: `wa:${mediaId}` }).eq('wa_message_id', m.id).is('media_url', null) } catch { /* best effort */ }
      }
    }
  })()
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(work); else await work
  return new Response('ok')
})

/** One incoming message (after the signature check): buttons, chat mode, scheduling, receptionist, tutoring flow. */
export async function processMessage(db: SupabaseClient, m: any, academy: string | null, repliesPaused: boolean) {
  if (repliesPaused) {
    const body = m.text?.body ?? m[m.type]?.caption ?? `[${m.type ?? 'unknown'}]`
    const number = String(m.from ?? (m.from_user_id ? `user:${m.from_user_id}` : 'unknown'))
    const result = academy && m._phoneId === academy
      ? await db.from('academy_messages').upsert({ number, direction: 'in', author: 'customer', kind: m.type ?? 'unknown', body, wa_message_id: m.id }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
      : await db.from('whatsapp_inbox').upsert({ from_number: number, kind: m.type ?? 'unknown', body, wa_message_id: m.id, matched: false, phone_number_id: m._phoneId || env('WHATSAPP_PHONE_ID') }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
    if (result.error) console.error('[whatsapp-webhook] paused message log failed', result.error.code)
    return
  }
  const line = academy && m._phoneId === academy ? 'academy' : 'tutoring'
  // Resolve linked WhatsApp username accounts up front so buttons and brain.ts see their phone number.
  const linkCode = m.type === 'text' ? String(m.text?.body ?? '').match(/^\s*link\s*(\d{6})\s*$/i)?.[1] : undefined
  if (!m.from && m.from_user_id && !linkCode) {
    const { data: linked } = await db.from('profiles').select('phone').eq('wa_user_id', m.from_user_id).maybeSingle()
    if (waNumber(linked?.phone)) m.from = waNumber(linked!.phone)
  }
  // A button press: handled here, or turned into the typed answer it stands for (then the normal flow below).
  if (m.type === 'interactive' || m.type === 'button' || m.type === 'text') {
    const pressed = await handlePress(db, m, {
      reply: (to, party, body) => party === 'admin' ? waText(to, body) : sendSessionUpdate(db, to, party, body, []),
      review: (sid, choice) => reviewSession(db, sid, choice),
      rejoin: (sid) => rejoinRequest(db, sid, 'student', 'rejoin'),
    }).catch((e) => { console.error('[buttons]', e); return null })
    if (pressed && 'handled' in pressed) {
      const title = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? m.button?.text ?? m.text?.body ?? '[button]'
      if (line === 'academy') await db.from('academy_messages').upsert({ number: String(m.from), direction: 'in', author: 'customer', kind: 'button', body: title, wa_message_id: m.id }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
      else await db.from('whatsapp_inbox').upsert({ from_number: String(m.from), kind: 'button', body: title, wa_message_id: m.id, matched: true, phone_number_id: m._phoneId || env('WHATSAPP_PHONE_ID') }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
      return
    }
    if (pressed && 'feed' in pressed) m = pressed.feed
  }
  // A tutor texting "dashboard" gets a fresh sign-in link. WhatsApp already proves who owns the number.
  if (m.type === 'text' && m.from && asksForDashboard(String(m.text?.body ?? ''))) {
    const { data: people } = await db.from('profiles').select('id, role, phone').in('role', ['tutor', 'admin']).not('phone', 'is', null)
    const same = (people ?? []).filter((p) => digits(p.phone) === digits(m.from))
    const tutor = same.find((p) => p.role === 'tutor')
    if (tutor && !same.some((p) => p.role === 'admin')) {
      const { data: fresh, error } = await db.from('whatsapp_inbox').upsert({ wa_message_id: m.id, from_number: String(m.from), profile_id: tutor.id, kind: 'text', body: String(m.text.body), matched: true, phone_number_id: m._phoneId || env('WHATSAPP_PHONE_ID') }, { onConflict: 'wa_message_id', ignoreDuplicates: true }).select('id')
      if (!error && fresh?.length) await waText(String(m.from), `ده لينك الداشبورد بتاعك، لمرة واحدة وصالح 7 أيام. ماتبعتوش لحد:\n${await tutorLink(db, tutor.id)}`)
      return
    }
  }
  // Swipe-reply on a support chat alert: it belongs in that chat, whoever is handling this one.
  if (m.from && m.context?.id && await supportSwipe(db, m).catch((e) => { console.error('[support] swipe', e); return false })) {
    await keepInbound(db, m, line, true)
    return
  }
  const off = await agentOff(db)
  const human = m.from ? await isHuman(db, line, String(m.from)) : false
  if (human && line === 'tutoring') await customerWhileHuman(db, line, String(m.from))
  // Scheduling stays paused in HUMAN mode, but the admin hears at once that an offer was answered.
  if (human && m.type === 'text') {
    const offer = await pendingOfferFor(db, String(m.from)).catch(() => null)
    if (offer) await heldSchedulingReply(db, line, String(m.from), offer, String(m.text?.body ?? ''), (t) => notifyAdmin(db, t))
  }
  // A student asking to get back into today's session: operational, so even in HUMAN mode.
  if (m.type === 'text' && m.from && await studentRejoin(db, String(m.from), String(m.text?.body ?? '')).catch((e) => { console.error('[rejoin]', e); return false })) {
    const body = String(m.text?.body ?? '')
    if (line === 'academy') await db.from('academy_messages').upsert({ number: String(m.from), direction: 'in', author: 'customer', kind: 'text', body, wa_message_id: m.id }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
    else await db.from('whatsapp_inbox').upsert({ from_number: String(m.from), kind: 'text', body, wa_message_id: m.id, matched: true, phone_number_id: m._phoneId || env('WHATSAPP_PHONE_ID') }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
    if (human) await db.from('chat_mode_log').insert({ line, number: String(m.from), event: 'operational_reply', detail: `rejoin: ${String(m.text?.body ?? '').slice(0, 200)}` })
    return
  }
  // A tutor answering an active session disruption incident ("was there a problem?"): operational, even in HUMAN mode.
  if (line === 'tutoring' && m.type === 'text' && m.from) {
    const body = String(m.text?.body ?? '').trim()
    if (body) {
      const { data: tp } = await db.from('profiles').select('id, phone').eq('role', 'tutor').not('phone', 'is', null)
      const tutor = (tp ?? []).find((p) => digits(p.phone) === digits(m.from))
      const sess = tutor ? await recentSession(db, tutor.id) : null
      const disAns = sess ? await tutorDisruptionReply(db, sess.id, body).catch(() => null) : null
      if (disAns !== null) {
        await db.from('whatsapp_inbox').upsert({ wa_message_id: m.id, from_number: String(m.from), profile_id: tutor!.id, session_id: sess!.id, kind: 'text', body, matched: true, phone_number_id: m._phoneId || env('WHATSAPP_PHONE_ID') }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
        if (disAns) await sendSessionUpdate(db, String(m.from), 'tutor', disAns, [])
        if (human) await logIfHuman(db, 'tutoring', String(m.from), 'operational_reply', `session question answered: ${body.slice(0, 200)}`)
        return
      }
    }
  }
  // After "Ask the tutor": the student's next message is the question for their tutor.
  if (m.type === 'text' && m.from && await pendingTutorQuestion(db, String(m.from), String(m.text?.body ?? '')).catch(() => false)) {
    await sendSessionUpdate(db, String(m.from), 'student', '✅ وصل سؤالك للمدرّس، وهبعتلك رده هنا.', [])
    return
  }
  // Students, unknown contacts, and tutors on both lines: the unified assistant (brain.ts) reads the whole chat and decides.
  // Admins return handled=false and go to handle() below.
  if (!human && !off && m.from) {
    const r = await brain(db, m, line).catch((e) => { console.error('[brain]', e); return null })
    if (r?.handled) return
  }
  if (!human && await handleSessionCoordination(db, m)) return
  // Admins always reach the admin assistant, even on the academy line (Axiom has a single WhatsApp number).
  const isAdmin = m.from ? ((await db.from('profiles').select('phone').eq('role', 'admin').not('phone', 'is', null)).data ?? []).some((p) => digits(p.phone) === digits(m.from)) : false
  if (isAdmin && m.type === 'text' && m.from) {
    const payOut = await pendingAdminPaymentInput(db, String(m.from), String(m.text?.body ?? '')).catch(() => null)
    if (payOut) {
      await waText(String(m.from), payOut)
      return
    }
  }
  // With people answering, a tutor's message is either session business the rules below handle (notes, "finished", an answer
  // to a question) or it waits for a person.
  if (off && !isAdmin && m.from && line === 'academy') {
    const { data: tp } = await db.from('profiles').select('id, full_name, phone').eq('role', 'tutor').not('phone', 'is', null)
    const tutor = (tp ?? []).find((p) => digits(p.phone) === digits(m.from))
    if (tutor) {
      const { data: asked } = await db.from('session_relays').select('id').eq('tutor_id', tutor.id).is('answered_at', null).gte('created_at', new Date(Date.now() - 3 * 3600e3).toISOString()).limit(1)
      const business = asked?.length || await recentSession(db, tutor.id)
      if (!await keepInbound(db, m, line, !business, tutor.id)) return
      if (business) await handle(db, m)
      else await atDesk(db, String(m.from), tutor.full_name ?? `+${m.from}`, m.text?.body ?? m[m.type]?.caption ?? `[${m.type}]`)
      return
    }
  }
  if (academy && m._phoneId === academy && !isAdmin) await handleAcademy(db, m)
  else await handle(db, m)
}

/** Keeps an inbound message in the CRM inbox and, when nothing later writes it, in whatsapp_inbox (which opens the 24 h window). False for a repeat. */
async function keepInbound(db: SupabaseClient, m: any, line: string, both: boolean, profileId: string | null = null) {
  const body = m.text?.body ?? m[m.type]?.caption ?? `[${m.type ?? 'unknown'}]`
  let fresh = true
  if (line === 'academy') {
    const { data } = await db.from('academy_messages').upsert({ number: String(m.from), direction: 'in', author: 'customer', kind: m.type ?? 'unknown', body, wa_message_id: m.id }, { onConflict: 'wa_message_id', ignoreDuplicates: true }).select('id')
    fresh = Boolean(data?.length)
  }
  if (both) await db.from('whatsapp_inbox').upsert({ from_number: String(m.from), profile_id: profileId, kind: m.type ?? 'unknown', body, wa_message_id: m.id, matched: true, phone_number_id: m._phoneId || env('WHATSAPP_PHONE_ID') }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
  return fresh
}

export async function handle(db: SupabaseClient, m: any) {
  // Conversational replies stop when replies are paused or a person is handling this chat (checked at send time).
  const replyText: typeof waText = async (...args) => (await whatsAppRepliesPaused(db)) ? { id: null, error: 'WhatsApp replies are paused.' }
    : (await isHuman(db, 'tutoring', args[0])) ? { id: null, error: 'A person is handling this chat.' } : waText(...args)
  // WhatsApp usernames: no phone number, only an anonymous id. Linked people are found by that id;
  // "LINK 123456" (code from the CRM) links it. Replies go to the phone number saved on their profile.
  const uid: string | null = m.from_user_id ?? null
  const linkCode = m.type === 'text' ? String(m.text?.body ?? '').match(/^\s*link\s*(\d{6})\s*$/i)?.[1] : undefined
  if (uid && linkCode) {
    const { data: who } = await db.from('profiles').select('id, full_name, phone').eq('wa_link_code', linkCode)
      .gte('wa_link_code_at', new Date(Date.now() - 24 * 3600e3).toISOString()).maybeSingle()
    await db.from('whatsapp_inbox').insert({ wa_message_id: m.id, from_number: digits(who?.phone) || 'unknown', profile_id: who?.id ?? null, kind: 'link', body: `LINK ${uid}`, matched: Boolean(who) })
    if (who) {
      await db.from('profiles').update({ wa_user_id: null }).eq('wa_user_id', uid)          // an id belongs to one person
      await db.from('profiles').update({ wa_user_id: uid, wa_link_code: null, wa_link_code_at: null }).eq('id', who.id)
      const to = waNumber(who.phone)
      if (to) await replyText(to, `✅ Linked, ${(who.full_name ?? '').split(' ')[0] || 'thanks'}! Your messages here are now recognised.`)
    }
    return
  }
  if (!m.from && uid) {
    const { data: linked } = await db.from('profiles').select('phone').eq('wa_user_id', uid).maybeSingle()
    if (waNumber(linked?.phone)) m.from = waNumber(linked!.phone)
  }
  if (!m.from) {                                                         // unknown username: keep it for the admin
    const { data: recent } = await db.from('whatsapp_inbox').select('id').eq('from_number', `user:${uid}`).gte('received_at', new Date(Date.now() - 6 * 3600e3).toISOString()).limit(1)
    await db.from('whatsapp_inbox').insert({ wa_message_id: m.id, from_number: `user:${uid ?? 'unknown'}`, kind: m.type ?? 'unknown', body: m.text?.body ?? m._raw, matched: false })
    if (!recent?.length) await notifyAdmin(db, `📩 *Tutoring:* ${m._profileName ?? 'a username account'} (number hidden): "${(m.text?.body ?? `[${m.type}]`).slice(0, 300)}"\nIf they're a tutor or student, use "Link WhatsApp" in the CRM.`)
    if (!recent?.length) await emailAdmins(db, `WhatsApp from ${m._profileName ?? 'a username account'}`, 'New message on the Tutoring number', esc(m._profileName ?? 'Unknown'),
      `${esc(m.text?.body ?? `[${m.type}]`)}\n\nThis person uses a WhatsApp username, so their number is hidden. If they're a tutor or student, open CRM → Team (or their student profile), click "Link WhatsApp" and ask them to send the code to this number.`)
    return
  }
  const from = String(m.from)
  // Only handle each WhatsApp message once (Meta retries).
  const { data: dup } = await db.from('whatsapp_inbox').select('id').eq('wa_message_id', m.id).maybeSingle()
  if (dup) return

  // Who is it? Match the sender's number (digits only) against staff, then students.
  const { data: people } = await db.from('profiles').select('id, full_name, phone, role').not('phone', 'is', null)
  const matches = (people ?? []).filter((p) => digits(p.phone) === from)
  // The admin's own number talks to the assistant.
  const admin = matches.find((p) => p.role === 'admin')
  if (admin) {
    const { error: inboxError } = await db.from('whatsapp_inbox').insert({ wa_message_id: m.id, from_number: from, profile_id: admin.id, kind: m.type, body: m.text?.body ?? null, matched: true })
    if (inboxError) { console.warn('[assistant] inbox insert failed', inboxError.code); return }
    if (m.type === 'audio') {
      let transcript: string | null = null
      try {
        transcript = await transcribeVoice(await downloadVoice(m.audio?.id), String(m.audio?.mime_type ?? 'audio/ogg'))
      } catch { console.warn('[voice] audio download failed') }
      if (!transcript) {
        await replyText(from, 'I couldn’t hear that clearly. Please send a shorter voice note or type your message.', m.id)
        return
      }
      const { error } = await db.from('whatsapp_inbox').update({ body: transcript }).eq('wa_message_id', m.id)
      if (error) { await replyText(from, 'I couldn’t save that voice note. Please type your message or send it again.', m.id); return }
      // A transcribed “yes” must never execute pending actions: only typed confirmation does.
      await handleAdmin(db, from, transcript, 'voice')
      return
    }
    if (m.type !== 'text') { await replyText(from, 'You can send me text or a voice note — send files from the CRM.'); return }
    // "#student +20…" (or swipe-reply "#student" on the alert): the admin confirms this number is a student.
    if (/^\s*#student\b/i.test(m.text.body)) {
      const { data: alert } = m.context?.id ? await db.from('whatsapp_outbox').select('body').eq('wa_message_id', m.context.id).maybeSingle() : { data: null }
      const asked = parseVerifyStudent(m.text.body, alert?.body)
      await replyText(from, asked ? await verifyStudent(db, asked.number, asked.name) : 'Send: #student +201234567890 Name (the name is optional), or swipe-reply #student on the alert.')
      return
    }
    // "#learn <rule>" (or swipe-reply "#learn ..." on an alert): teach brain.ts a rule immediately.
    if (/^\s*#learn\b/i.test(m.text.body)) {
      const rawRule = m.text.body.replace(/^\s*#learn\s*/i, '').trim()
      if (!rawRule) {
        await replyText(from, 'Send: #learn <rule> (or #learn tutor: <rule> / #learn student: <rule> / swipe-reply #learn <rule> on a contact alert).')
        return
      }
      const { data: alert } = m.context?.id ? await db.from('whatsapp_outbox').select('body').eq('wa_message_id', m.context.id).maybeSingle() : { data: null }
      const contactNum = alert?.body?.match(/\+(\d{8,15})/)?.[1] ?? null
      const scopeMatch = /^(tutor|student|global)\s*:\s*(.+)$/is.exec(rawRule)
      const scope = scopeMatch ? scopeMatch[1].toLowerCase() : contactNum ? 'contact' : 'global'
      const ruleText = (scopeMatch ? scopeMatch[2] : rawRule).trim().slice(0, 1000)
      const { error: ruleErr } = await db.from('assistant_rules').insert({ scope, contact_number: scope === 'contact' ? contactNum : null, rule: ruleText, source: 'whatsapp', active: true })
      await replyText(from, ruleErr ? `⚠️ Could not save rule: ${ruleErr.message}` : `✅ Learned (${scope}${contactNum && scope === 'contact' ? ` +${contactNum}` : ''}): "${ruleText}"`)
      return
    }
    const cmd = parseCommand(m.text.body)
    if (cmd) { await replyText(from, await chatCommand(db, cmd, m.context?.id ?? null)); return }
    // A swipe-reply carries the alert it answers: give the assistant that alert so "1" or "Ahmed" maps to its case.
    const { data: quoted } = m.context?.id ? await db.from('whatsapp_outbox').select('body').eq('wa_message_id', m.context.id).maybeSingle() : { data: null }
    await handleAdmin(db, from, quoted?.body ? `[Replying to: "${quoted.body.slice(0, 600)}"]\n${m.text.body}` : m.text.body)
    return
  }
  const tutor = matches.find((p) => p.role === 'tutor') ?? null
  const student = tutor ? null : matches.find((p) => p.role === 'student') ?? null

  const kind = m.type as string
  const text: string | null = kind === 'text' ? m.text?.body ?? null : (m[kind]?.caption ?? null)
  const contextId: string | null = m.context?.id ?? null
  const inbox = { wa_message_id: m.id, from_number: from, profile_id: tutor?.id ?? student?.id ?? null, kind, body: text, phone_number_id: m._phoneId || env('WHATSAPP_PHONE_ID') }
  // Logging first also opens the 24 h window for anything waiting to be delivered to this person.
  const log = async (extra: Record<string, unknown>) => { await db.from('whatsapp_inbox').insert({ ...inbox, ...extra }) }

  const party: Party | null = tutor ? 'tutor' : student ? 'student' : null
  if (!party) {
    // Unrecognised contacts get neutral support: never reveal the academy or the public number.
    const { data: recent } = await db.from('whatsapp_inbox').select('id').eq('from_number', from).gte('received_at', new Date(Date.now() - 6 * 3600e3).toISOString()).limit(1)
    await log({ matched: false })
    await handleTutoringChat(db, m, m._profileName ?? null)
    if (!recent?.length) {
      const name = m._profileName ? ` (${m._profileName})` : ''
      await notifyAdmin(db, `📩 *Tutoring:* +${from}${name} wrote: "${(text ?? `[${kind}]`).slice(0, 300)}"\nNot a saved tutor or student. The neutral assistant handled it. If this is a student, swipe-reply *#student* here to give them the full student service. Or say "read chat +${from}" to review.`)
      await emailAdmins(db, `WhatsApp from +${from}${name}`, 'New message on the Tutoring number', `+${from}${esc(name)}`,
        `${esc(text ?? `[${kind}]`)}\n\nThis number isn't saved on any tutor or student. If it's one of yours, add it to their profile in the CRM so their messages are handled automatically. Further messages from this number in the next 6 hours are saved without another email.`)
    }
    return
  }
  const me = (tutor ?? student)!

  const found = await findAssignment(db, party, me.id, contextId, text)
  const open = found.open
  const session = party === 'tutor' && !found.a ? await recentSession(db, me.id) : null
  // A tutor with several assignments: their reply belongs to the one waiting on them, not to a session's notes.
  // While a session is recent, only a clear price counts, because the rest is probably about the session.
  const waitingOnTutor = party === 'tutor' && !found.a ? open.filter((x: any) =>
    x.lifecycle_state === 'PENDING_TUTOR_PRICE' || (x.lifecycle_state === 'TUTOR_OFFERED' && (!x.offer_expires_at || Date.parse(x.offer_expires_at) > Date.now()))) : []
  const replyFits = kind === 'text' && Boolean(text) && (!session || moneyTalk(text))
  if (waitingOnTutor.length > 1 && replyFits) {
    await log({ matched: false })
    await replyText(from, `تقصد أنهي طلب؟ ابدأ رسالتك بالكود:\n\n${waitingOnTutor.map((x: any) => `#A${x.ref} ${x.title}`).join('\n')}`, m.id)
    return
  }
  const a = (found.a ?? (waitingOnTutor.length === 1 && replyFits ? waitingOnTutor[0] : null)) as Assignment | null
  // Money never reaches a student through the session routes below.
  if (party === 'tutor' && !a && moneyTalk(text)) {
    await log({ matched: false })
    await notifyAdmin(db, `💬 Tutor ${me.full_name} (not passed on): "${String(text).trim().slice(0, 500)}"`)
    await replyText(from, await tutorReply(db, me, from, text, 'وصلتنا رسالتك، والإدارة هترد عليك.'), m.id)
    return
  }
  // A student's words go to the worker, whatever is open: it can book a session, take a request, talk price and payment.
  // Only files for an open assignment, and a swipe-reply to their tutor once the work is under way, take the assignment route below.
  const replyToTutor = Boolean(contextId && found.a && !found.open.length && !relayBlocked((found.a as any).lifecycle_state, null))
  if (party === 'student' && !replyToTutor && (!['image', 'document'].includes(kind) || (!a && !open.length))) {
    await log({ matched: true })
    await flushPending(db, me.id, party)
    await handleTutoringChat(db, m, me.full_name, student?.id ?? null)
    return
  }
  // A question the student asked through us: the tutor's answer goes back to the student.
  if (party === 'tutor' && !a && kind === 'text' && text && !FINISHED.test(text.trim())) {
    const { data: q } = contextId
      ? await db.from('session_relays').select('*').eq('wa_message_id', contextId).maybeSingle()
      : await db.from('session_relays').select('*').eq('tutor_id', me.id).is('answered_at', null).gte('created_at', new Date(Date.now() - 3 * 3600e3).toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (q) {
      await log({ matched: true, session_id: q.session_id })
      const review = await moderate(text)
      if (review.moderation === 'held') {
        await notifyAdmin(db, `💬 Tutor ${me.full_name}, answer to a student's question (not passed on, reviewer: ${review.reason}): "${text.slice(0, 500)}"`)
        await replyText(from, 'وصلتنا رسالتك، والإدارة هتراجعها الأول قبل ما توصل للطالب.', m.id)
        return
      }
      await db.from('session_relays').update({ answered_at: new Date().toISOString(), answer: (review.text ?? text).slice(0, 4000) }).eq('id', q.id)
      const sent = await answerStudent(db, q.student_id, q.session_id, review.text ?? text)
      await replyText(from, sent ? '✅ Sent to the student.' : '⚠️ Could not reach the student on WhatsApp — it is saved and the team will pass it on.', m.id)
      if (!sent) await notifyAdmin(db, `⚠️ Tutor answered a student question but WhatsApp could not deliver it (session ${q.session_id}):\n"${text.slice(0, 300)}"`)
      return
    }
  }

  // ── Session payment receipt ── a photo or PDF right after a session payment link is that session's receipt,
  // on either line, before anything is treated as an assignment message (S-1016: a receipt went to the A-1013 relay).
  if (party === 'student' && ['image', 'document'].includes(kind)) {
    const pay = await import('../_shared/session-payment.ts')
    const owed = await pay.sessionsAwaitingReceiptFor(db, from)
    const media = m[kind]
    const mime = String(media?.mime_type ?? '').split(';')[0]
    if (owed.length === 1 && MIME_EXT[mime]) {
      await log({ matched: true, session_id: owed[0].id })
      const name = media.filename ?? `receipt-${m.id.slice(-6)}.${MIME_EXT[mime]}`
      await replyText(from, await pay.receiveSessionReceipt(db, owed[0], { bytes: await waDownload(media.id), mime, name }), m.id)
      return
    }
  }

  // ── Assignment relay ──
  if (a || (party === 'student') || (party === 'tutor' && !session && open.length)) {
    if (!a) {
      await log({ matched: false })
      await flushPending(db, me.id, party)
      const list = open.filter((x) => x.status !== 'delivered').map((x) => `${refLabel(x.ref)} ${x.title}`).join('\n')
      const { data: asked } = await db.from('whatsapp_inbox').select('id').eq('from_number', from).eq('matched', false).gte('received_at', new Date(Date.now() - 6 * 3600e3).toISOString()).limit(2)
      if (!list && (asked?.length ?? 0) > 1) return                       // already told them recently
      await replyText(from, list && party === 'tutor' && text ? await tutorReply(db, me, from, text, `Which one is this about? Start your message with the code:\n\n${list}`) : list
        ? `Which one is this about? Please swipe right on the message you're answering and tap Reply, or start your message with the code:\n\n${list}`
        : 'Thanks! We could not match this to an open assignment — our team will check it.')
      return
    }
    await log({ matched: true })
    await flushPending(db, me.id, party)
    let file: { bytes: Uint8Array; mime: string; name: string } | undefined
    if (['image', 'document'].includes(kind)) {
      const media = m[kind]
      const mime = String(media.mime_type ?? '').split(';')[0]
      const ext = MIME_EXT[mime]
      if (!ext) { await replyText(from, 'Sorry, please send PDF, Word, PowerPoint, Excel or image files.', m.id); return }
      file = { bytes: await waDownload(media.id), mime, name: media.filename ?? `${refLabel(a.ref)}-${new Date().toISOString().slice(0, 10)}-${m.id.slice(-6)}.${ext}` }
    } else if (kind !== 'text') {
      await replyText(from, 'Sorry, only text, photos and documents can be passed on.', m.id)
      return
    }
    if (!text?.trim() && !file) return
    const aAny = a as any
    const aCode = aAny.a_code ?? `${refLabel(a.ref)}`

    // 1) Student sends Ziina payment screenshot while in AWAITING_STUDENT_PAYMENT:
    // Store privately as PAYMENT_RECEIPT_PRIVATE, check SHA-256 duplicate hash, move to PROOF_SUBMITTED (NEVER IN_PROGRESS), and alert Admin.
    if (party === 'student' && file && ['LINK_SENT', 'PROOF_REJECTED', 'PROOF_SUBMITTED'].includes(aAny.payment_collection_state)) {
      await replyText(from, await receivePaymentProof(db, aAny, file, me.id, m.id), m.id)
      return
    }

    // Before payment the tutor and student never talk directly: the bot runs the steps and the admin negotiates.
    const step = async (action: TransitionAction, actorId: string) => {
      const res = await transitionAssignment(db, { assignmentId: a.id, expectedVersion: Number(aAny.version ?? 1), action, actorId, actorRole: party === 'tutor' ? 'TUTOR' : 'STUDENT', idempotencyKey: `wa_${action}:${m.id}` })
      if (res.ok && !res.idempotent_replay) await afterTransition(db, action, a.id, { tutorPhone: party === 'tutor' ? from : null })
      return res
    }
    const toAdmin = async (ack: string) => {
      if (text?.trim()) await notifyAdmin(db, `💬 ${aCode} · ${party}: "${text.trim().slice(0, 500)}"`)
      await replyText(from, ack, m.id)
    }
    if (party === 'tutor' && aAny.lifecycle_state === 'TUTOR_OFFERED') {
      const answer = readAnswer(text)
      if (answer === 'yes' || (!answer && text && parsePriceProposal(text, TUTOR_CURRENCY))) {
        const res = await step('TUTOR_ACCEPT_OFFER', me.id)
        if (!res.ok) {
          await notifyAdmin(db, `⚠️ ${aCode}: the tutor accepted, but it failed (${res.error}). Please reassign in the CRM.`)
          await replyText(from, 'وصلنا ردك، وفريقنا هيتواصل معاك.', m.id)
        }
        return
      }
      if (answer === 'no') { await step('TUTOR_REJECT_OFFER', me.id); return }
      // Answer what they asked, then show the offer buttons again.
      if (text?.trim()) {
        const answer = await tutorReply(db, me, from, text, '')
        if (answer) await replyText(from, answer, m.id)
      }
      await askChoices(db, { to: from, party: 'tutor', kind: 'assign_offer', sessionId: a.id, body: `تقدر تستلم طلب *${aCode}* (${a.title})؟`, ref: { version: aAny.version, actor_id: me.id } })
      return
    }

    // 2) Tutor proposes or revises a price:
    if (party === 'tutor' && !file && text && ['PENDING_TUTOR_PRICE', 'ADMIN_PRICING_REVIEW'].includes(aAny.lifecycle_state)) {
      const parsedPrice = parsePriceProposal(text, TUTOR_CURRENCY)
      if (parsedPrice && parsedPrice.currency !== TUTOR_CURRENCY) {
        await replyText(from, `بنتعامل مع المدرسين بالجنيه المصري بس. اكتب المبلغ بالجنيه لطلب *${aCode}*، مثال: 500`, m.id)
        return
      }
      if (parsedPrice) {
        const res = await transitionAssignment(db, {
          assignmentId: a.id,
          expectedVersion: Number(aAny.version ?? 1),
          action: 'TUTOR_PROPOSE_PRICE',
          actorId: me.id,
          actorRole: 'TUTOR',
          idempotencyKey: `wa_price:${m.id}`,
          payload: { tutor_price_proposed: parsedPrice.amount },
        })
        if (res.ok) {
          await askChoices(db, {
            to: from,
            party: 'tutor',
            kind: 'assign_price',
            sessionId: a.id,
            body: `💰 سعرك لطلب *${aCode}*: *${parsedPrice.amount} EGP*.\nاضغط Confirm Amount للإرسال للإدارة، أو Change Amount لتغييره.`,
            ref: { version: res.version, actor_id: me.id, tutor_price_proposed: parsedPrice.amount },
          })
          return
        }
      }
      if (aAny.lifecycle_state === 'PENDING_TUTOR_PRICE') {
        await replyText(from, await tutorReply(db, me, from, text, 'من فضلك اكتب المبلغ بالجنيه المصري، مثال: 500'), m.id)
        return
      }
    }
    if (party === 'tutor' && ['ADMIN_PRICING_REVIEW', 'AWAITING_STUDENT_PAYMENT'].includes(aAny.lifecycle_state)) {
      await toAdmin(await tutorReply(db, me, from, text, `وصلنا رسالتك بخصوص *${aCode}* وفريقنا هيرد عليك. متبدأش الشغل قبل تأكيد الدفع.`))
      return
    }
    const r = await relay(db, a, { sender: party, text, file, waMessageId: m.id })
    if (r.toAdmin) { await replyText(from, `وصلتنا رسالتك بخصوص *${aCode}*، والإدارة هترد عليك.`, m.id); return }
    if (r.autoAnswered) return                                             // the answer itself is the reply
    const other = party === 'tutor' ? 'the student' : 'your tutor'
    await replyText(from, r.moderation === 'held' && file && party === 'tutor'
      ? `✅ Received your file for ${refLabel(a.ref)}. We'll check it and pass it on to the student.`
      : r.moderation === 'held'
      ? `⏳ Received. Your message about ${refLabel(a.ref)} is being checked and will be passed on shortly.`
      : r.moderation === 'redacted'
        ? `✅ Sent to ${other} (${refLabel(a.ref)}). Note: contact details were removed — sharing them isn't allowed.`
        : party === 'student' && !a.tutor_id
          ? `✅ Received (${refLabel(a.ref)}). We'll pass it on as soon as a tutor is assigned.`
          : `✅ Sent to ${other} (${refLabel(a.ref)}).`, m.id)
    return
  }

  // ── Session notes (tutor, after a session) ──
  // Operational: answers to our session questions, "finished" and notes are handled even while a person is
  // handling this chat (HUMAN mode); only conversational replies stay paused. Each case is logged.
  const opReply = async (body: string, what: string) => {
    await logIfHuman(db, 'tutoring', from, 'operational_reply', `${what}: ${body}`)
    return sendSessionUpdate(db, from, 'tutor', body, [])
  }
  if (!session) {
    const { data: asked } = await db.from('whatsapp_inbox').select('id').eq('from_number', from).eq('matched', false).gte('received_at', new Date(Date.now() - 6 * 3600e3).toISOString()).limit(1)
    await log({ matched: false })
    const fallback = 'Thanks! We could not match this to a recent session — our team will check it.'
    if (kind === 'text' && text) await replyText(from, await tutorReply(db, me, from, text, fallback), m.id)
    else if (!asked?.length) await replyText(from, fallback)
    return
  }
  // During or right after the session: an answer to our "was there a problem?", or a problem report.
  if (kind === 'text' && text) {
    const answer = await tutorDisruptionReply(db, session.id, text)
    if (answer !== null) {
      await log({ matched: true, session_id: session.id })
      if (answer) await opReply(answer, 'session question answered')
      else await logIfHuman(db, 'tutoring', from, 'operational_reply', `session question answered: ${text}`)
      return
    }
  }
  // "I'm ready" / "Need help" typed instead of tapped (the readiness check has buttons, but people type).
  if (kind === 'text' && text && /^(i['’]?m ready|ready|am ready|جاهز|انا جاهز|أنا جاهز)[\s.!؟?]*$/i.test(text.trim())) {
    await log({ matched: true, session_id: session.id })
    await opReply('تمام 👍 رابط الدخول هيوصلك قبل الحصة بـ 5 دقايق.', 'readiness typed')
    return
  }
  if (kind === 'text' && text && FINISHED.test(text.trim())) {
    await log({ matched: true, session_id: session.id })
    // Trusted even while the meeting is still running; logged on the timeline.
    await finishSession(db, session.id, 'tutor')
    const firstAsk = await claimNotesAsk(db, session.id)
    if (firstAsk && !session.notes_received_at) {
      // Notes request with Upload notes / Report a problem buttons (operational, also in HUMAN mode).
      await logIfHuman(db, 'tutoring', from, 'operational_reply', 'session finished: notes request')
      await notesRequest(db, session.id, from)
    } else await opReply(session.notes_received_at ? '👍 Thank you! Anything else for the student? Send it here.' : '👍 Thank you!', 'session finished')
    return
  }
  if (kind === 'text' && text && NOTES_LABEL.test(text.trim())) {
    await log({ matched: true, session_id: session.id })
    await openNotesWindow(db, session.id)
    await opReply('👍 Got it — send the notes here (text, photos or files).', 'notes label')
    return
  }
  // Notes reach a student only after the tutor taps "Upload notes", and only if the reviewer passes them.
  // Everything else goes to the admin, so a stray message can't reach a student as "notes".
  const media = ['image', 'document'].includes(kind) ? m[kind] : null
  const mime = String(media?.mime_type ?? '').split(';')[0]
  const ext = MIME_EXT[mime]
  if (!media && kind !== 'text') { await opReply('Please send notes as text, photos or files.', 'notes type'); return }
  if (media && (!ext || ext === 'zip')) { await opReply('Sorry, please send PDF, Word, PowerPoint, Excel or image files.', 'notes file rejected'); return }
  const name = media ? (media.filename ?? `notes-${new Date().toISOString().slice(0, 10)}-${m.id.slice(-6)}.${ext}`) : ''
  const bytes = media ? await waDownload(media.id) : null
  const notesOpen = await notesWindowOpen(db, session.id)
  const verdict = notesOpen ? await moderate(media ? (media.caption ?? null) : text, bytes ? { bytes, mime, name } : undefined) : null
  if (!notesOpen || verdict?.moderation === 'held') {
    let link = ''
    if (bytes) link = `\n📎 ${name}: https://drive.google.com/file/d/${await driveUpload(await driveToken(), bytes, name, mime)}/view`
    await log({ matched: false })
    await notifyAdmin(db, `💬 Tutor ${me.full_name} (not passed on${verdict ? `, reviewer: ${verdict.reason}` : ''}): "${String(text ?? '').trim().slice(0, 500)}"${link}`)
    if (verdict) await opReply('وصلتنا رسالتك، والإدارة هتراجعها الأول قبل ما توصل للطالب.', 'held by reviewer')
    else {
      // Only a session that has ended can have "notes"; before that, a plain acknowledgement.
      const { data: fin } = await db.from('sessions').select('finished_at').eq('id', session.id).maybeSingle()
      const asked = fin?.finished_at ? await askChoices(db, { to: from, party: 'tutor', kind: 'tutor_end', sessionId: session.id, body: 'وصلت رسالتك للإدارة. لو دي ملاحظات الحصة، اضغط «رفع الملاحظات» وابعتها تاني.' }) : { id: null }
      if (!asked.id) await opReply('وصلت رسالتك للإدارة، وهي هترد عليك.', 'sent to admin')
    }
    return
  }
  let fileId: string | null = null
  if (kind === 'text' && text) {
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
    await db.from('sessions').update({ notes: [session.notes, `[${stamp}] ${verdict?.text ?? text}`].filter(Boolean).join('\n\n') }).eq('id', session.id)
  } else if (bytes) {
    const token = await driveToken()
    const driveId = await driveUpload(token, bytes, name, mime)
    await driveShare(token, driveId).catch(() => {})
    const { data: f } = await db.from('files').insert({
      subject_id: session.subject_id, student_id: session.student_id, session_id: session.id, from_tutor: true,
      original_name: name, storage_path: `drive:${driveId}`, mime_type: mime, size: bytes.length,
    }).select('id').single()
    fileId = f?.id ?? null
  }
  await log({ matched: true, session_id: session.id, file_id: fileId })
  await db.from('sessions').update({ notes_received_at: new Date().toISOString(), ...(session.status === 'scheduled' ? { status: 'completed' } : {}) }).eq('id', session.id)
  await finishSession(db, session.id, 'tutor').catch((e) => console.error('[notes] finish', e))
  if (kind === 'text' && text) await notesToDrive(db, session.id).catch((e) => console.error('[notes] drive', e))
  // Delivered to the student about a minute after the last item (session-reminders), so a burst arrives as one message.
  await opReply('✅ Received and checked — I\'ll send your notes to the student.', 'notes saved')
}

/** The tutor's answer to a student's question, from the student's active chat. */
async function answerStudent(db: SupabaseClient, studentId: string, sessionId: string, text: string) {
  const [{ data: st }, { data: s }] = await Promise.all([
    db.from('profiles').select('phone').eq('id', studentId).maybeSingle(),
    db.from('sessions').select('subject_id').eq('id', sessionId).maybeSingle(),
  ])
  const to = waNumber(st?.phone)
  if (!to) return false
  const { data: subject } = s?.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
  const title = subject?.title ?? 'your'
  const sent = await sendSessionUpdate(db, to, 'student', `💬 رد المدرّس بخصوص حصة ${title}:\n\n${text}`, [{ name: 'session_tutor_message', params: [title, text] }])
  return Boolean(sent.id)
}

/** Keeps one text file of the session's notes in Drive (the app shows the same notes as text). */
async function notesToDrive(db: SupabaseClient, sessionId: string) {
  const { data: s } = await db.from('sessions').select('notes, notes_drive_id, starts_at').eq('id', sessionId).single()
  if (!s?.notes) return
  const token = await driveToken()
  const bytes = new TextEncoder().encode(s.notes)
  if (s.notes_drive_id) {
    const r = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${s.notes_drive_id}?uploadType=media`, { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain; charset=UTF-8' }, body: bytes })
    if (r.ok) return
  }
  const name = `Session notes ${s.starts_at.slice(0, 10)}.txt`
  const driveId = await driveUpload(token, bytes, name, 'text/plain')
  await driveShare(token, driveId).catch(() => {})
  await db.from('sessions').update({ notes_drive_id: driveId }).eq('id', sessionId)
}

/** "#stop <name or number>" / "#bot <name or number>" from the admin: HUMAN or BOT on both lines for that person.
 *  A swipe-reply to an alert that shows a +number works with no name. */
async function chatCommand(db: SupabaseClient, cmd: { mode: 'bot' | 'stop'; target: string }, contextId: string | null) {
  let number = cmd.target.replace(/\D/g, '').length >= 8 ? cmd.target.replace(/\D/g, '').replace(/^00/, '') : ''
  if (!number && contextId) {
    const { data: q } = await db.from('whatsapp_outbox').select('body').eq('wa_message_id', contextId).maybeSingle()
    number = q?.body?.match(/\+(\d{8,15})/)?.[1] ?? ''
  }
  if (!number && cmd.target) {
    const [{ data: people }, { data: threads }] = await Promise.all([
      db.from('profiles').select('full_name, phone').in('role', ['student', 'tutor']).not('phone', 'is', null),
      db.from('academy_threads').select('name, number').order('updated_at', { ascending: false }).limit(300),
    ])
    const contacts = [
      ...(people ?? []).filter((p) => p.full_name && waNumber(p.phone)).map((p) => ({ name: p.full_name!, number: waNumber(p.phone)! })),
      ...(threads ?? []).filter((t) => t.name).map((t) => ({ name: t.name!, number: t.number })),
    ]
    const hit = matchTarget(cmd.target, contacts)
    // Never guess between people: nothing changes until the admin picks one.
    if ('choices' in hit) return `More than one match — nothing changed. Which one?\n${hit.choices.slice(0, 8).map((c) => `• ${c.name} (…${c.last4}) — send "#${cmd.mode} ${c.last4}"`).join('\n')}`
    if ('number' in hit) number = hit.number
  }
  if (!number) return `Send "#${cmd.mode}" with a name or number, e.g. "#${cmd.mode} Yasmine" — or swipe-reply to an alert about that chat.`
  const until = await setMode(db, 'academy', number, cmd.mode === 'stop' ? null : 0, 'admin command')
  await setMode(db, 'tutoring', number, cmd.mode === 'stop' ? null : 0, 'admin command')
  return cmd.mode === 'stop'
    ? `⏸ Bot paused for +${number} until ${new Date(until!).toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' })} (Cairo). Transactional session messages still go out.`
    : `▶️ Bot is answering +${number} again.`
}
