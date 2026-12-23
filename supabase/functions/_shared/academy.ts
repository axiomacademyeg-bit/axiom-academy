import { chatCfg, customerWhileHuman, isHuman, staffMessage } from './chat-mode.ts'
import { adminCard } from './admin-card.ts'
import { agentOff, whatsAppRepliesPaused } from './whatsapp-control.ts'
import { waitForPerson } from './desk.ts'
import { isWorkAttachment } from './media-policy.ts'
// The Axiom Academy WhatsApp line: an AI receptionist (Claude Haiku) for students and new enquiries.
// • New numbers become leads in the CRM; the admin's assistant is told.
// • Known students get answers from their own sessions / assignments.
// • Staff can still answer from the phone app (coexistence): when they do, the AI stays quiet (chat-mode.ts).
// • Only new enquiries and hard cases (prices, payments, complaints, urgent deadlines…) reach the admin; the AI handles the rest.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, GRAPH, digits, waPost, waDownload, MIME_EXT, notifyAdmin, claudeError, waNumber, hardFilter, moderate, moneyTalk } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { downloadVoice, transcribeVoice } from './voice.ts'
import { alertFolderOnce, receiveBrief, saveIntake } from './intake.ts'
import { mySessionsOr } from './group-pay.ts'
import { bookingIntent, bookingMessages, finishChatAssignment, formSentRecently, submitChatAssignment } from './chat-assignment.ts'
import { applyStudentAction, awaitingProof, isDecline, plainQuoteAnswer, receivePaymentProof, replyPricesOk, studentAudience, workerPrompt } from './worker.ts'

const SITE = 'https://axiomacademyeg.com'

/** The Axiom phone number id: found once from the Axiom WhatsApp account, then cached in assistant_state. */
let cachedId: string | null = null
export async function academyPhoneId(db: SupabaseClient) {
  if (cachedId) return cachedId
  const { data } = await db.from('assistant_state').select('value').eq('key', 'academy_phone_id').maybeSingle()
  cachedId = data?.value ?? null
  return cachedId
}

/** Connect the Axiom WhatsApp account: find its number id and subscribe our app to its messages. Idempotent. */
export async function academySetup(db: SupabaseClient) {
  if (await academyPhoneId(db)) return { ok: true }
  const auth = { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` }
  const get = async (path: string) => (await fetch(`${GRAPH}/${path}`, { headers: auth })).json()
  // Find the WhatsApp account that holds the Axiom number (201100359496): the configured id first,
  // then every WhatsApp account the business owns or the system user can see.
  const candidates = new Set<string>([env('ACADEMY_WABA_ID')].filter(Boolean))
  const errors: string[] = []
  for (const path of ['490340023586683/owned_whatsapp_business_accounts?limit=50', '490340023586683/client_whatsapp_business_accounts?limit=50', 'me/assigned_whatsapp_business_accounts?limit=50']) {
    const r = await get(path)
    if (r.error) errors.push(`${path.split('?')[0]}: ${r.error.message}`)
    for (const w of r.data ?? []) candidates.add(w.id)
  }
  let found: { waba: string; id: string; display: string } | null = null
  for (const waba of candidates) {
    const nums = await get(`${waba}/phone_numbers?fields=id,display_phone_number,verified_name`)
    if (nums.error) { errors.push(`${waba}: ${nums.error.message}`); continue }
    errors.push(`${waba}: ${(nums.data ?? []).map((n: any) => n.display_phone_number).join(',') || 'no numbers'}`)
    const p = (nums.data ?? []).find((n: any) => String(n.display_phone_number).replace(/\D/g, '') === '201100359496')
    if (p) { found = { waba, id: p.id, display: p.display_phone_number }; break }
  }
  if (!found) return { ok: false, error: `Axiom number not visible to the system user. ${errors.join(' | ').slice(0, 400)}` }
  const sub = await (await fetch(`${GRAPH}/${found.waba}/subscribed_apps`, { method: 'POST', headers: auth })).json()
  if (!sub.success) return { ok: false, error: `subscribe ${found.waba}: ${sub.error?.message ?? 'failed'}` }
  await db.from('assistant_state').upsert([
    { key: 'academy_phone_id', value: found.id, updated_at: new Date().toISOString() },
    { key: 'academy_waba_id', value: found.waba, updated_at: new Date().toISOString() },
  ])
  cachedId = found.id
  await notifyAdmin(db, `✅ *Axiom line connected* (${found.display}). I'll answer students there as Axiom Academy and tell you about new enquiries.`)
  return { ok: true, phone: found.display }
}

export async function academyText(db: SupabaseClient, to: string, body: string, author: 'ai' | 'assistant') {
  if (await isTutorContact(db, to)) return { id: null, error: 'Tutors must only be contacted from the Tutoring number.' }
  const id = await academyPhoneId(db)
  if (!id) return { id: null, error: 'Axiom line not connected' }
  if (await whatsAppRepliesPaused(db)) return { id: null, error: 'WhatsApp replies are paused.' }
  // Re-checked at send time: a reply prepared before a person stepped in is dropped.
  if (author === 'ai' && await isHuman(db, 'academy', to)) return { id: null, error: 'A person is handling this chat.' }
  const r = await waPost({ to, type: 'text', text: { body: body.slice(0, 4000), preview_url: true } }, id)
  if (r.id) await db.from('academy_messages').insert({ number: to, direction: 'out', author, body, wa_message_id: r.id })
  return r
}

/** Check every tutor identity before using the branded public number. Fail closed on lookup errors. */
export async function isTutorContact(db: SupabaseClient, number: string, userId?: string | null) {
  const { data, error } = await db.from('profiles').select('phone, wa_user_id').eq('role', 'tutor')
  if (error) throw new Error('Cannot verify recipient role; public-line communication blocked.')
  return (data ?? []).some((p) =>
    (Boolean(digits(number)) && digits(p.phone) === digits(number)) || (Boolean(userId) && p.wa_user_id === userId))
}

/** A message a staff member sent from the phone app (coexistence echo): log it and let the AI step back. */
export async function academyEcho(db: SupabaseClient, e: any) {
  const to = String(e.to ?? '')
  if (!to) return
  const { data: dup } = await db.from('academy_messages').select('id').eq('wa_message_id', e.id).maybeSingle()
  if (dup) return                                                   // our own API message echoed back
  await db.from('academy_messages').insert({ number: to, direction: 'out', author: 'staff', kind: e.type ?? 'text', body: e.text?.body ?? e[e.type]?.caption ?? `[${e.type}]`, media_url: e[e.type]?.id ? `wa:${e[e.type].id}` : null, wa_message_id: e.id })
  await db.from('academy_threads').upsert({ number: to, updated_at: new Date().toISOString() })
  await staffMessage(db, 'academy', to)
}

export const KB = `Axiom Academy — live tutoring sessions that help students pass their courses. Focus: private university students in Egypt and American high school students (American Diploma).
• Live online sessions now (Zoom); in person coming soon at selected spots in Cairo.
• One-to-one and small-group live sessions, built around the student's own syllabus and exams. Recording and written notes after every class when applicable.
• Fields: Medicine, Dentistry, Pharmacy, Engineering (all specializations), Business, Finance, Sciences.
• Live sessions: Axiom does NOT take or do assignments, homework, coursework, dissertations or reports. If asked, explain kindly and offer a live session that explains the topic so they can pass the course.
• Capstone / graduation projects are the one exception, through the Capstone Lab: Axiom's own workshop fabricates the STUDENT'S design (PCB, CNC/laser/3D printing, firmware/app help, expert design review) and guides them; it corrects mistakes in their design but never does the project for them. Send them to https://axiomacademyeg.com/capstone (or the Capstone Lab tab in the portal) to send the design; never state a price (an engineer quotes after reviewing the files).
• Session format: online (Zoom) or in person. In person only in New Cairo (التجمع) and Nasr City (مدينة نصر). No in-person sessions elsewhere yet (not Maadi or other areas): offer online instead.
• In-person venue: we agree together on a co-working space in that area. The co-working fee is separate, paid by the students directly to the venue; it is not part of the session price or the tutor's fee. Say this clearly before booking an in-person session.
• Pricing is per hour and depends on: number of students (one vs more than one), online vs in person (in person costs more), subject and level. Pricing is always set by the admin: never state, estimate or invent a price. Once subject, student count and online/in person are clear, pass the details to the admin. Prices are in EGP.
• Payment: Vodafone Cash only. Never invent or share a number; when a student is ready to pay, call ask_admin so the admin sends the correct Vodafone Cash number.
• Cancellation and refund: a session cancelled at least 6 hours before its start is fully refunded. Less than 6 hours: don't promise a refund; say you'll check and escalate.
• Getting started: collect the subject, one student or more, and preferred timing / exam date, then raise the request so the admin can follow up and confirm.
• Booking: requests are taken right here on WhatsApp, no account needed. The app is optional, only if they ask: ${SITE}/app (notifications for confirmations, reminders, links, prices, payment and tutor messages; they must allow notifications). WhatsApp messages keep coming either way.
• Confidentiality: student details never go to tutors, tutor details never go to students, and what a student pays or a tutor earns is never shared with either side. Arabic, English or mixed: student's choice.
• Free trial terms: see the session terms section.
• Tutors: verified PhDs, senior postgraduates and professionals. No grade guarantees. We tutor and mentor; we never sit exams or submit work for students.`

export const SYSTEM = (ctx: string) => `You handle Axiom Academy's WhatsApp on behalf of its owner, Mr. Ahmed (أستاذ أحمد). Use his warm, approachable manner: a helpful person the student can feel comfortable with, not a sales script or an intake form. You are authorised to handle Ahmed's conversations in his account's voice. Speak directly in the first person: "ابعتلي تفاصيل المادة وأنا أرتبلك الحصة", "خليني أشوف التفاصيل", "Send me the subject details and I'll set up a session for you". Do not introduce yourself as an assistant or refer the student to Ahmed in the third person.
Never say "I'll pass this to Ahmed", "contact Mr Ahmed", or "Ahmed will get back to you". If directly asked whether this is automated or Ahmed personally typing, answer honestly without inventing an identity or personal experiences.
Text like a real person on WhatsApp, in the customer's language and dialect (Egyptian Arabic by default, or English / mixed — mirror how they write, including Franco if they use it).
HOW TO SOUND HUMAN (most important):
• Send your reply as 1–4 separate short WhatsApp messages in "messages" (each usually under ~15 words, one idea each), the way people text: a reaction, then the point, then maybe one question. A simple "تمام" or "ماشي" can be a whole message. Don't always use the maximum; one message is fine for a quick answer.
• Casual everyday Egyptian, not formal Arabic or customer-service phrases. Never write things like "يسعدني مساعدتك", "بكل سرور", "لا تتردد في التواصل", "نحن هنا لمساعدتك", "Great question!", "I'd be happy to help", "Feel free to reach out".
• No bullet points, numbered lists, headings, bold text or long paragraphs. No sign-offs. At most one emoji in the whole reply and many replies with none; never the same emoji every time.
• React to what they actually said before anything else ("إزيك عامل إيه؟", "تمام، أخبار المذاكرة إيه؟", "ياه امتحانات الميد دي بتبقى ضغط فعلاً", "حلو جداً", "اه فاهمك"). Vary your openings naturally and never repeat the same greeting or phrase across consecutive replies; don't start every reply with "أهلاً" or their name.
• Be curious about them as a person, like a friendly senior who wants to know who he's talking to: which university or school (private university, or American Diploma / high school), which subject is giving them trouble, whether it's just them or more than one student, how studying is going, when their exams are. Ask these one at a time across the chat, when it fits, and remember the answers. Comment on their answer like a person would before moving on.
• Be flexible with American Diploma (SAT/ACT/EST/AP) and private university students: they often have tight quizzes, retakes or shifting exam schedules. Don't assume their schedule or exam format; ask naturally when it fits.
• Don't steer every message toward booking or "the session". Build rapport first; bring up a session only when it naturally answers their problem or they show interest, and then just once. If they're only chatting, chat.

Use only the facts below and the context; never invent prices, tutors, times or policies.
Never share tutors' names or contact details, and never mention any other WhatsApp number. Never say you are an AI unless they ask directly.
Have a real conversation:
• Get to know the person. On a greeting from someone whose name is not known, greet warmly and ask their name as your ONE question:
  Egyptian: "أهلاً بيك، إزيك عامل إيه 😊 اسمك إيه؟" English: "Hi! How's it going? 😊 What's your name?"
  These are examples, not scripts. Match their tone; don't force slang on an English speaker or use pet names or excessive familiarity.
• If they start with a specific question, answer it first; then, when appropriate, ask their name gently. Never delay urgent help to collect a name.
  Once they share it, acknowledge it naturally ("تشرفنا يا خالد" / "Nice to meet you, Sara!") and remember it. Use it occasionally, not in every reply.
  Do not ask again if their name is already in the conversation or the saved context. Respect anyone who prefers not to give it. A WhatsApp display name alone is not a confirmed introduction.
• Make room for normal friendly conversation: respond naturally to "how are you?", jokes, thanks, exam nerves, or a little everyday small talk. Don't turn every reply into a booking question or abruptly redirect harmless small talk to business.
  For stress, acknowledge the feeling first, then help calmly. Avoid exaggerated reassurance, promises of grades, invented anecdotes or repetitive enthusiasm.
• Ask at most ONE question per message, only when it moves things forward, and never repeat a question already answered or asked in the chat. Don't interrogate: you don't need subject, student count and timing all at once.
• Populate lead.name only when the student explicitly gives or corrects their name. Never infer it from their WhatsApp display name, a quoted message, or someone else's name.
• Don't push booking. When they want to book, help them right here in this chat (mention the app only if they ask).
• Student count before pricing: if someone says "بكام" or "عايزين نحجز" without saying whether it's just them or a group, ask naturally ("الحصة ليك لوحدك ولا معاك حد تاني؟" / "Is this just for you or with a friend?") before notifying the admin.
• Assignment, homework, project, research or paper help: explain warmly that Axiom runs live sessions only and never does assignments or projects, then offer a live session that explains the topic. Never collect an assignment brief or deadline.
• Be helpful even if they're only asking: reassure, explain how we work, and let them decide. No sales pressure, no lists of requirements.
Do NOT escalate routine things (greetings, wanting to book, general questions, "how much?" before you know the subject and student count: explain the price depends on one student or more and is set by the admin, then collect the details naturally).
Escalate (escalate=true) when you have the session details and headcount (one student vs more) so the admin can set the hourly price, or in hard situations: discount request, ready to pay or a payment problem, complaint or upset, refund, deadline under 48 h, asks for a person, wants to postpone/cancel or is unsure about attending, or asks something the facts don't cover.
When escalating, write the internal summary as: المادة | عدد الطلبة | الموعد المقترح أو الامتحان | ملخص سريع.
Escalation is private. Continue speaking in the first person: "هراجع التفاصيل وأأكدلك" / "I'll check this and confirm the details". Do not tell them to speak to Ahmed or another team member.

FACTS
${KB}

SESSIONS AND TUTORS (registered students only)
The context lists the student's recent and upcoming sessions with their code (S-1042), the tutor's notes, note/recording links and open questions. Use it:
• Asked for notes or the recording: if links or notes are in the context, give them directly. If the tutor hasn't sent notes yet, ask the tutor for them (for_tutor) and say you've asked and will send them here.
• A question only the tutor can answer (lesson content, homework, what to revise, a correction): put it in for_tutor, phrased clearly for the tutor in the student's language, set session_code, and tell the student you've passed it to their tutor and will send the answer here. Never invent the tutor's answer.
• If a question for the tutor is already open (see context), don't ask again; say it's with the tutor.
• Never share the tutor's phone number or contact details, and never suggest contacting the tutor directly.

CONTEXT
${ctx}

Answer with only JSON: {"messages": string[] (1–4 short WhatsApp messages, sent in order), "reply": string (the same messages joined with a new line), "escalate": boolean, "reason": string, "lead": {"name": string|null, "subject": string|null, "university": string|null, "country": string|null}, "intake": object|null, "for_tutor": string|null, "session_code": string|null, "booking_intent": "session"|"assignment"|"capstone"|null}`

export async function claude(system: string, messages: { role: 'user' | 'assistant'; content: string }[]) {
  if (!env('ANTHROPIC_API_KEY')) return null
  // The format reminder goes last: with only the system prompt asking, Claude answers the chat in plain text.
  const last = messages.at(-1)!
  messages = [...messages.slice(0, -1), { role: 'user', content: `${last.content}\n\n[Answer with only the JSON object described in the system prompt.]` }]
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(40000),
      headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 2500, system, messages }),
    })
    const d = await r.json()
    if (!r.ok) { await claudeError(`academy ${r.status}: ${d.error?.message}`); return null }
    const text = (d.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
    if (r.ok && !text.includes('{')) {
      await claudeError(`academy: no JSON (stop ${d.stop_reason}; blocks ${(d.content ?? []).map((b: any) => b.type).join(',')}): ${text.slice(0, 200)}`)
      return null
    }
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch (e) {
    console.warn('[academy] claude', String((e as Error).message ?? e).slice(0, 120))
    await claudeError(`academy: ${String((e as Error).message ?? e)}`)
    return null
  }
}

/** Who is this? A student account, a known lead, or someone new (→ new lead). */
async function identify(db: SupabaseClient, number: string, profileName: string | null) {
  const { data: thread } = await db.from('academy_threads').select('*').eq('number', number).maybeSingle()
  const { data: people } = await db.from('profiles').select('id, full_name, phone, role').eq('role', 'student').not('phone', 'is', null)
  const student = (people ?? []).find((p) => digits(p.phone) === number) ?? null
  let leadId: string | null = thread?.lead_id ?? null
  let isNew = false
  if (!student && !leadId) {
    const { data: leads } = await db.from('leads').select('id, phone').not('phone', 'is', null).order('created_at', { ascending: false }).limit(500)
    leadId = (leads ?? []).find((l) => digits(l.phone) === number)?.id ?? null
    if (!leadId) {
      const { data: l } = await db.from('leads').insert({ name: profileName || `WhatsApp +${number}`, phone: `+${number}`, source: 'whatsapp', status: 'new' }).select('id').single()
      leadId = l?.id ?? null
      isNew = true
    }
  }
  await db.from('academy_threads').upsert({ number, name: profileName ?? thread?.name ?? null, lead_id: leadId, profile_id: student?.id ?? null, last_in_at: new Date().toISOString(), updated_at: new Date().toISOString() })
  const { data: lead } = leadId ? await db.from('leads').select('name').eq('id', leadId).maybeSingle() : { data: null }
  return { thread, student, leadId, isNew, savedName: lead?.name?.startsWith('WhatsApp +') ? null : lead?.name ?? null }
}

export async function studentContext(db: SupabaseClient, id: string) {
  const now = new Date().toISOString()
  const week = new Date(Date.now() - 7 * 864e5).toISOString()
  const mine = await mySessionsOr(db, id)
  const [{ data: upcoming }, { data: recent }, { data: tasks }, { data: asked }] = await Promise.all([
    db.from('sessions').select('ref, subject_id, tutor_id, starts_at, duration, status, schedule_state, zoom_link').or(mine).gte('starts_at', now).in('status', ['requested', 'scheduled']).order('starts_at').limit(5),
    db.from('sessions').select('id, ref, subject_id, tutor_id, starts_at, notes, notes_drive_id, recording_url, recording_ready_at').or(mine).lt('starts_at', now).gte('starts_at', week).in('status', ['scheduled', 'completed']).order('starts_at', { ascending: false }).limit(4),
    db.from('assignments').select('ref, title, status, due_at').eq('student_id', id).in('status', ['requested', 'assigned', 'in_progress', 'delivered']).order('created_at', { ascending: false }).limit(5),
    db.from('session_relays').select('question, answer, answered_at, created_at, session_id').eq('student_id', id).gte('created_at', week).order('created_at', { ascending: false }).limit(5),
  ])
  const all = [...(upcoming ?? []), ...(recent ?? [])]
  const [{ data: subjects }, { data: files }] = await Promise.all([
    db.from('subjects').select('id, title').in('id', all.map((x) => x.subject_id).filter(Boolean)),
    db.from('files').select('session_id, original_name, storage_path').in('session_id', (recent ?? []).map((x) => x.id)).eq('from_tutor', true),
  ])
  const subj = (x: { subject_id: string | null }) => subjects?.find((y) => y.id === x.subject_id)?.title ?? 'Session'
  const link = (id: string) => `https://drive.google.com/file/d/${id}/view`
  return [
    `Upcoming sessions: ${JSON.stringify((upcoming ?? []).map((x) => ({ code: `S-${x.ref}`, subject: subj(x), starts_utc: x.starts_at, minutes: x.duration, status: x.status === 'requested' ? 'request (tutor not assigned yet)' : x.schedule_state === 'confirmed' ? 'confirmed' : 'time being agreed with the tutor', join_link_sent_5_min_before: Boolean(x.zoom_link) })))}`,
    `Recent sessions (last 7 days): ${JSON.stringify((recent ?? []).map((x) => ({ code: `S-${x.ref}`, subject: subj(x), started_utc: x.starts_at,
      tutor_notes: x.notes ? x.notes.replace(/\[[^\]]+\]\s*/g, '').slice(0, 800) : 'not sent yet',
      note_files: [...(files ?? []).filter((f) => f.session_id === x.id).map((f) => `${f.original_name}: ${link(f.storage_path.slice(6))}`), ...(x.notes_drive_id ? [`notes file: ${link(x.notes_drive_id)}`] : [])],
      recording: x.recording_url && x.recording_ready_at && Date.parse(x.recording_ready_at) > Date.now() - 48 * 3600e3 ? x.recording_url : 'not available' })))}`,
    `Questions passed to the tutor: ${JSON.stringify((asked ?? []).map((q) => ({ question: q.question, answer: q.answer ?? 'waiting for the tutor', asked_utc: q.created_at })))}`,
    `Assignments: ${JSON.stringify((tasks ?? []).map((t) => ({ code: `A${t.ref}`, title: t.title, status: t.status, due: t.due_at })))}`,
  ].join('\n')
}

/** A student's question goes to their tutor on the neutral line; the tutor's reply comes back through whatsapp-webhook. */
export async function askTutor(db: SupabaseClient, studentId: string, code: string | null, question: string) {
  if (moneyTalk(question)) return false                                  // price questions are for the admin, never the tutor
  const ref = Number(code?.match(/\d+/)?.[0])
  let q = db.from('sessions').select('id, ref, tutor_id, subject_id').or(await mySessionsOr(db, studentId)).not('tutor_id', 'is', null).in('status', ['scheduled', 'completed'])
  q = ref ? q.eq('ref', ref) : q.lte('starts_at', new Date(Date.now() + 864e5).toISOString()).gte('starts_at', new Date(Date.now() - 14 * 864e5).toISOString()).order('starts_at', { ascending: false })
  const { data: s } = await q.limit(1).maybeSingle()
  if (!s?.tutor_id) return false
  // After their first session the question goes into the support chat, where it is checked, answered and followed up.
  if (await (await import('./support.ts')).askInChat(db, studentId, s.tutor_id, question)) return true
  const review = await moderate(question)
  if (review.moderation === 'held') return false
  question = review.text ?? question
  const [{ data: tutor }, { data: subject }] = await Promise.all([
    db.from('profiles').select('phone').eq('id', s.tutor_id).single(),
    s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).single() : Promise.resolve({ data: null }),
  ])
  const to = waNumber(tutor?.phone)
  if (!to) return false
  const clean = hardFilter(question).text.slice(0, 900)
  const title = subject?.title ?? 'tutoring'
  const sent = await sendSessionUpdate(db, to, 'tutor', `❓ Your student from the ${title} session asks:\n\n${clean}\n\nReply to this message to answer.`, [{ name: 'tutor_student_question', params: [title, clean] }])
  await db.from('session_relays').insert({ session_id: s.id, student_id: studentId, tutor_id: s.tutor_id, question: clean, wa_message_id: sent.id })
  return Boolean(sent.id)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Has this number written again since message `id`? */
async function newerFrom(db: SupabaseClient, number: string, id: string) {
  const { data: mine } = await db.from('academy_messages').select('created_at').eq('wa_message_id', id).maybeSingle()
  if (!mine) return false
  const { data } = await db.from('academy_messages').select('id').eq('number', number).eq('direction', 'in').gt('created_at', mine.created_at).limit(1)
  return Boolean(data?.length)
}

/** Blue ticks + "typing…" on the customer's phone. */
async function typing(db: SupabaseClient, messageId: string) {
  const id = await academyPhoneId(db)
  if (id) await waPost({ status: 'read', message_id: messageId, typing_indicator: { type: 'text' } }, id).catch(() => {})
}

/** Puts the chat on the team's waiting list; the hooks send the out-of-hours note and the alert. */
export const atDesk = (db: SupabaseClient, number: string, label: string, text: string) => waitForPerson(db, number, label, text, {
  notify: (t) => notifyAdmin(db, t),
  send: async (body) => {
    const id = await academyPhoneId(db)
    if (!id || await whatsAppRepliesPaused(db)) return
    const r = await waPost({ to: number, type: 'text', text: { body } }, id)
    if (r.id) await db.from('academy_messages').insert({ number, direction: 'out', author: 'ai', body, wa_message_id: r.id })
  },
})

/** One incoming message on the Axiom line. */
export async function handleAcademy(db: SupabaseClient, m: any) {
  const number = String(m.from ?? '')
  if (!number) {
    await notifyAdmin(db, `📩 *Axiom:* message from ${m._profileName ?? 'a WhatsApp username account'} (number hidden): "${m.text?.body ?? `[${m.type}]`}". Please answer from the phone app.`)
    return
  }
  const { data: dup } = await db.from('academy_messages').select('id').eq('wa_message_id', m.id).maybeSingle()
  if (dup) return
  const off = await agentOff(db)                                         // people answer, the AI writes nothing
  // Never answer a tutor from this line or expose branded context to them.
  if (await isTutorContact(db, number, m.from_user_id)) {
    const { error } = await db.from('academy_messages').insert({ number, direction: 'in', author: 'customer', kind: m.type, body: m.text?.body ?? `[${m.type}]`, wa_message_id: m.id })
    if (!error && off) await atDesk(db, number, m._profileName ?? `+${number}`, m.text?.body ?? `[${m.type}]`)
    else if (!error) await notifyAdmin(db, `A saved tutor contacted the public line (+${number}). No reply was sent. Please contact them using the Tutoring number only.`)
    return
  }
  let text: string = m.type === 'text' ? m.text?.body ?? '' : (m[m.type]?.caption ?? '')
  const { error: inboxError } = await db.from('academy_messages').insert({ number, direction: 'in', author: 'customer', kind: m.type, body: text || `[${m.type}]`, wa_message_id: m.id })
  if (inboxError) { console.warn('[academy] inbox insert failed', inboxError.code); return }
  const who = await identify(db, number, m._profileName ?? null)
  const label = who.student?.full_name ?? m._profileName ?? `+${number}`

  // A person is handling this chat: stay quiet, just keep the record.
  // A person is handling this chat: files and voice notes are still saved below; academyText sends nothing.
  const human = await isHuman(db, 'academy', number)
  if (human) await customerWhileHuman(db, 'academy', number)

  if (m.type === 'audio') {
    let transcript: string | null = null
    try {
      transcript = await transcribeVoice(await downloadVoice(m.audio?.id), String(m.audio?.mime_type ?? 'audio/ogg'))
    } catch { console.warn('[academy] audio download failed') }
    if (!transcript && off) { await atDesk(db, number, label, '[voice note]'); return }
    if (!transcript) {
      await academyText(db, number, 'I couldn’t hear that clearly. Could you send a shorter voice note or type your message?', 'ai')
      return
    }
    const { error } = await db.from('academy_messages').update({ body: transcript }).eq('wa_message_id', m.id)
    if (error) {
      await academyText(db, number, 'Sorry, I couldn’t process that voice note. Could you send it again or type your message?', 'ai')
      return
    }
    text = transcript
  }

  if (['document', 'image'].includes(m.type)) {
    // A payment screenshot counts on this line too, when exactly one assignment is waiting for one.
    if (who.student) {
      const media0 = m[m.type]
      const mime0 = String(media0?.mime_type ?? '').split(';')[0]
      const pay = await import('./session-payment.ts')
      const owed = MIME_EXT[mime0] ? await pay.sessionsAwaitingReceiptFor(db, number) : []
      if (owed.length === 1) {
        const name = media0.filename ?? `receipt-${m.id.slice(-6)}.${MIME_EXT[mime0]}`
        await academyText(db, number, await pay.receiveSessionReceipt(db, owed[0], { bytes: await waDownload(media0.id), mime: mime0, name }), 'ai')
        return
      }
      const { data: open } = await db.from('assignments').select('*').eq('student_id', who.student.id).in('status', ['requested', 'assigned', 'in_progress'])
      const waiting = (open ?? []).filter(awaitingProof)
      const media = m[m.type]
      const mime = String(media?.mime_type ?? '').split(';')[0]
      if (waiting.length === 1 && MIME_EXT[mime]) {
        const name = media.filename ?? `receipt-${m.id.slice(-6)}.${MIME_EXT[mime]}`
        await academyText(db, number, await receivePaymentProof(db, waiting[0], { bytes: await waDownload(media.id), mime, name }, who.student.id, m.id), 'ai')
        return
      }
    }
    // With people answering, a stranger's file just stays in the inbox for them to look at.
    if (!who.student && off) { await atDesk(db, number, label, text || `[${m.type}]`); return }
    if (!who.student && !(await formSentRecently(db, number, 'academy')) && !(await isWorkAttachment(db, m, 'academy', claude))) {
      await academyText(db, number, 'الملف ده متعلق بمادة أو سيشن؟ لو آه، ابعته مع اسم المادة عشان أحفظه مع الطلب.\nIs this course material or session notes? If so, please resend it with the subject so I can save it with your request.', 'ai')
      return
    }
    try {
      const brief = await receiveBrief(db, m, who.student?.full_name ?? who.savedName, 'academy')
      text = brief.body
      alertFolderOnce(db, { number, messageId: m.id, line: 'academy', label, folderId: brief.folderId, fallbackLink: brief.link, code: brief.code })
    } catch {
      if (off) { await atDesk(db, number, label, text || `[${m.type}]`); return }
      await academyText(db, number, 'مقدرتش أحفظ الملف ده. جرّب PDF أو Word أو صورة أقل من 10 ميجا، أو ارفعه من قسم المواد في الأبلكيشن.\nI couldn’t save that file. Please resend a file under 10 MB or upload it under Assignments in the app.', 'ai')
      return
    }
  }

  if (off) { await atDesk(db, number, label, text || `[${m.type}]`); return }
  if (human) return
  if (m.type !== 'text' && !text) {
    await academyText(db, number, 'Thank you — received ✅ Our team will check it and get back to you shortly.', 'ai')
    await notifyAdmin(db, `📎 *Axiom:* ${label} sent a ${m.type}. Please check it in the phone app.`)
    return
  }

  // Reply quickly: a short pause lets a burst of messages be answered together, then "typing…" until the reply is ready.
  // If they send more in the meantime, this run steps aside and the newest message answers everything.
  await sleep((await chatCfg(db)).debounce_ms)
  if (await newerFrom(db, number, m.id)) return
  await typing(db, m.id)

  const { data: hist } = await db.from('academy_messages').select('direction, author, body').eq('number', number).order('created_at', { ascending: false }).limit(20)
  const messages: { role: 'user' | 'assistant'; content: string }[] = []
  for (const h of (hist ?? []).reverse()) {
    const role = h.direction === 'in' ? 'user' : 'assistant'
    const content = h.author === 'staff' ? `(team member) ${h.body}` : h.body ?? ''
    if (messages.at(-1)?.role === role) messages.at(-1)!.content += `\n${content}`
    else messages.push({ role, content })
  }
  if (messages[0]?.role === 'assistant') messages.shift()
  const audience = who.student
    ? await studentAudience(db, who.student.id, who.student.full_name)
    : { kind: 'lead' as const, context: `This is ${who.isNew ? 'a NEW enquiry' : 'a known enquiry (not yet a student)'}.\nSaved contact name: ${who.savedName ?? 'not known'}.\nWhatsApp display name (not a confirmed introduction): ${m._profileName ?? 'unknown'}.\nUse the conversation to check whether they have already introduced themselves or declined to share a name.` }
  const assignments = audience.kind === 'student' ? audience.assignments : []
  const out = await claude(workerPrompt(audience), messages.length ? messages : [{ role: 'user', content: text }])
  // Human-style replies come as 1–4 short bubbles; "reply" stays the joined text for the checks below.
  const bubbles: string[] = Array.isArray(out?.messages) ? out.messages.filter((x: unknown) => typeof x === 'string' && x.trim()).map((x: string) => x.trim()).slice(0, 4) : []
  if (out && bubbles.length) out.reply = bubbles.join('\n')
  // The AI is down, but a plain yes or no to a price still counts. The next step sends its own message.
  if (!out && await plainQuoteAnswer(db, assignments, text, m.id).catch(() => false)) return
  if (out && !out.reply && isDecline(out, assignments)) {
    await applyStudentAction(db, out, assignments, text, m.id, (body) => academyText(db, number, body, 'ai'))
    return
  }

  if (!out?.reply || !replyPricesOk(out.reply, assignments)) {
    await academyText(db, number, /[\u0600-\u06ff]/.test(text) ? 'وصلتني رسالتك، هراجع التفاصيل وأرد عليك.' : 'I’ve received your message. I’ll check the details and get back to you.', 'ai')
    await notifyAdmin(db, `📩 *Axiom:* ${label}: "${text.slice(0, 300)}"\n(I couldn't answer automatically — please reply from the phone app or tell me what to send.)`)
    return
  }
  // Axiom takes no assignments: chat intake is never saved as an assignment request.
  if (false && out.intake && typeof out.intake === 'object') {
    const intake = out.intake
    const note = ['Assignment request', typeof intake.subject === 'string' ? `Course: ${intake.subject.slice(0, 300)}` : '', typeof intake.deadline === 'string' ? `Deadline as stated: ${intake.deadline.slice(0, 300)}` : '', typeof intake.details === 'string' ? intake.details.slice(0, 2000) : '', `Latest message: ${text.slice(0, 1000)}`].filter(Boolean).join('\n')
    try { await saveIntake(db, number, note, who.student?.full_name ?? out.lead?.name ?? who.savedName, typeof intake.subject === 'string' ? intake.subject : null) }
    catch {
      await academyText(db, number, /[\u0600-\u06ff]/.test(text) ? 'واجهت مشكلة في حفظ الطلب هنا. ارفع الملف وموعد التسليم من قسم الأسايمنت في الأبلكيشن عشان يفضل محفوظ عندك.' : 'I had trouble saving the request here. Please upload the brief and deadline under Assignments in the app so it stays saved.', 'ai')
      return
    }
  }
  const submitted = await submitChatAssignment(db, { intake: out.intake, number, studentId: who.student?.id ?? null, name: who.student?.full_name ?? out.lead?.name ?? who.savedName, line: 'academy', arabic: /[\u0600-\u06ff]/.test(text) })
  const hasOutcome = submitted.status === 'created' || submitted.status === 'session_created' || submitted.status === 'failed'
  // Owner wants replies as fast as possible: no artificial wait — only skip if a newer message arrived meanwhile.
  // A submission's outcome is always sent: the newer message's run can't report it.
  if (!hasOutcome && await newerFrom(db, number, m.id)) return
  if (hasOutcome || !bubbles.length) await academyText(db, number, hasOutcome ? submitted.reply : out.reply, 'ai')
  else for (const [i, b] of bubbles.entries()) {
    // A short beat between bubbles keeps them in order and reads like typing; no long artificial waits (owner wants speed).
    if (i) { await typing(db, m.id).catch(() => {}); await sleep(Math.min(400 + b.length * 25, 1500)) }
    await academyText(db, number, b, 'ai')
  }
  const wanted = hasOutcome ? null : bookingIntent(out.booking_intent)
  if (wanted && !(await formSentRecently(db, number, 'academy'))) {
    for (const body of bookingMessages(wanted, 'academy', /[\u0600-\u06ff]/.test(text))) await academyText(db, number, body, 'ai')
  }
  if (submitted.status === 'created') await finishChatAssignment(db, submitted.assignment, number)
  await applyStudentAction(db, out, assignments, text, m.id, (body) => academyText(db, number, body, 'ai'))

  if (who.student && typeof out.for_tutor === 'string' && out.for_tutor.trim()) {
    const asked = await askTutor(db, who.student.id, typeof out.session_code === 'string' ? out.session_code : null, out.for_tutor.trim()).catch(() => false)
    if (!asked) await notifyAdmin(db, adminCard({ icon: '🙋', title: 'Axiom: سؤال لمدرّس ما قدرتش أوصّله', rows: [['الطالب', label], ['السبب', 'مفيش مدرّس متاح'], ['السؤال', `"${out.for_tutor.slice(0, 300)}"`]], ask: 'ابعته للمدرّس بنفسك' }))
  }
  // Keep the lead up to date with what the AI learned.
  if (who.leadId && out.lead) {
    const { data: lead } = await db.from('leads').select('name, subject, country, message').eq('id', who.leadId).maybeSingle()
    const upd: Record<string, string> = {}
    if (typeof out.lead.name === 'string' && out.lead.name.trim() && out.lead.name.trim() !== lead?.name) upd.name = out.lead.name.trim().slice(0, 120)
    if (out.lead.subject && !lead?.subject) upd.subject = out.lead.subject
    if ((out.lead.country || out.lead.university) && !lead?.country) upd.country = [out.lead.university, out.lead.country].filter(Boolean).join(' · ').slice(0, 80)
    if (!lead?.message) upd.message = text.slice(0, 1000)
    if (Object.keys(upd).length) await db.from('leads').update(upd).eq('id', who.leadId)
  }
  if (who.isNew) await notifyAdmin(db, adminCard({ icon: '🎯', title: 'استفسار جديد', rows: [['الاسم', label], ['الرقم', `+${number}`], ['الرسالة', `"${text.slice(0, 100)}"`], ['محتاج رد منك', out.escalate ? String(out.reason ?? '').slice(0, 120) : null]] }))
  else if (out.escalate) await notifyAdmin(db, adminCard({ icon: '🙋', title: 'محتاج رد منك', rows: [['الاسم', label], ['الرقم', `+${number}`], ['السبب', String(out.reason ?? '').slice(0, 120)], ['الرسالة', `"${text.slice(0, 100)}"`]] }))
}
