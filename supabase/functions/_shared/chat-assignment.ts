/* eslint-disable @typescript-eslint/no-explicit-any -- Existing database row and provider payload types */
// Turns an assignment request collected in a WhatsApp chat into a real assignment, so it reaches the admin
// and follows the same workflow as one submitted in the app. WhatsApp is the main channel, so nobody needs
// to sign up: a new number gets a student profile automatically. Session requests work the same way.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { moveToFolder, requestFolder, requestFolderId } from './intake.ts'
import { analyzeBrief, suggestTutors } from './ai.ts'
import { digits, driveToken, notifyAdmin, refLabel } from './relay.ts'

type Row = Record<string, any>
export type ReadyIntake = { kind: 'assignment' | 'session'; title: string; details: string; dueIso: string; subject: string | null; minutes: number; timezone: string | null }
const FILE_WINDOW_MS = 6 * 3600_000
const SAME_DEADLINE_MS = 3600_000

/** Added to the chat bots' prompts. The date lets the model turn "next Thursday" into a real deadline. */
export const intakeRule = (line: 'tutoring' | 'academy') => `
ASSIGNMENT REQUESTS. Current time: ${new Date().toISOString()}.
No account, sign-up or app is needed. Requests for assignments, live sessions and capstone meetings with an expert are all taken here in the chat, and everything is followed up on WhatsApp. Never tell anyone they must create an account. A capstone meeting is intake.kind "session".
When someone first says they want a session, an assignment solved or a capstone meeting, return booking_intent ("session", "assignment" or "capstone") at the top level of your JSON. The system then sends the ways to book and a form, so keep your reply to one short friendly line and don't describe the options yourself. Otherwise return booking_intent null.
${line === 'tutoring' ? 'Never mention an app, website or academy name on this line.\n' : ''}When they ask how it works, explain only this. Session: send the subject, day, time and timezone, plus files if any; we confirm the tutor and time; reminders and the Zoom link arrive on WhatsApp${line === 'academy' ? ', by email if they gave one, and the session also appears in the app if they have an account' : ', and by email if they gave one'}. Assignment: send the brief, deadline and files; we review it and send the price; after they agree they get a payment link and send the receipt here; work starts once payment is confirmed. Never promise anything else.
You may ask once, as optional, for an email address for reminders, and return it in intake.email.
Return intake for both kinds. Besides the other intake fields, return intake.kind ("assignment" or "session"), intake.title (a short title), intake.name (their name if they gave it), intake.deadline_iso (ISO 8601 UTC: the exact deadline of an assignment, or the preferred start of a session; null while the day, time or timezone is unclear), intake.duration_minutes (sessions only, null if not stated) and intake.complete.
Set intake.complete=true only when the person explicitly wants a new request and you have what is required: for an assignment the requirements, exact deadline and subject or title; for a session the subject and exact preferred time. A missing file does not block it. Keep it false for a request already listed in their assignments or sessions.
Prices and payment are never for a tutor: don't use for_tutor for them, escalate instead. A tutor and a student never negotiate with each other.
Never say the request is registered, saved or sent. The system confirms that itself after it succeeds, so just acknowledge the details.`

export type BookingIntent = 'session' | 'assignment' | 'capstone'
const FORM_MARK = { ar: 'املا الفورم ده', en: 'Fill in this form' }
const SITE = 'https://axiomacademyeg.com'

/** The booking options, sent as separate messages. The Tutoring line never mentions the app or the academy. */
export function bookingMessages(kind: BookingIntent, line: 'tutoring' | 'academy', arabic: boolean): string[] {
  const appPath = kind === 'assignment' ? '/dashboard/assignments' : '/dashboard/book'
  const what = arabic
    ? { session: 'احجز حصتك', assignment: 'ابعت الأسايمنت', capstone: 'احجز ميتنج الكابستون مع الخبير' }[kind]
    : { session: 'Book your session', assignment: 'Send your assignment', capstone: 'Book your capstone meeting with the expert' }[kind]
  const fields = arabic
    ? { session: ['المادة:', 'اليوم والتاريخ:', 'الساعة:', 'التوقيت (مثال: مصر، الدوحة):', 'مدة الحصة:', 'التفاصيل:'],
        assignment: ['المادة:', 'يوم وتاريخ التسليم:', 'ساعة التسليم:', 'التوقيت (مثال: مصر، الدوحة):', 'المطلوب بالتفصيل:'],
        capstone: ['موضوع المشروع:', 'اليوم والتاريخ:', 'الساعة:', 'التوقيت (مثال: مصر، الدوحة):', 'مدة الميتنج:', 'عايز تتكلم في إيه:'] }[kind]
    : { session: ['Subject:', 'Day and date:', 'Time:', 'Timezone (e.g. Cairo, Doha):', 'Duration:', 'Details:'],
        assignment: ['Subject:', 'Deadline day and date:', 'Deadline time:', 'Timezone (e.g. Cairo, Doha):', 'Requirements:'],
        capstone: ['Project topic:', 'Day and date:', 'Time:', 'Timezone (e.g. Cairo, Doha):', 'Meeting length:', 'What to discuss:'] }[kind]
  const form = arabic
    ? `💬 *${line === 'academy' ? 'الطريقة التانية: من هنا على الواتساب' : 'من هنا على الواتساب'}*\n${FORM_MARK.ar} وابعته، وابعت ملفاتك بعده:\n\n${fields.join('\n')}`
    : `💬 *${line === 'academy' ? 'Option 2: here on WhatsApp' : 'Here on WhatsApp'}*\n${FORM_MARK.en} and send it, then send your files:\n\n${fields.join('\n')}`
  if (line === 'tutoring') return [form]
  const app = arabic ? `📲 *الطريقة الأولى: من الأبلكيشن*\n${what} من هنا:\n${SITE}${appPath}\n🔔 والأبلكيشن هيبعتلك إشعار بموعد الحصة ورابط Zoom والسعر ورسايل المدرس.` : `📲 *Option 1: in the app*\n${what} here:\n${SITE}${appPath}\n🔔 The app notifies you about session times, Zoom links, prices and tutor messages.`
  return [app, form]
}

/** Have we sent this number the form in the last 24 hours? Then we don't repeat it, and we expect their files. */
export async function formSentRecently(db: SupabaseClient, number: string, line: 'tutoring' | 'academy') {
  try {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString()
    const q = line === 'academy'
      ? db.from('academy_messages').select('body').eq('number', number).eq('direction', 'out').gte('created_at', since)
      : db.from('whatsapp_outbox').select('body').eq('to_number', number).gte('created_at', since)
    const { data } = await q
    return (data ?? []).some((m: Row) => String(m.body ?? '').includes(FORM_MARK.ar) || String(m.body ?? '').includes(FORM_MARK.en))
  } catch { return false }
}

export const bookingIntent = (v: unknown): BookingIntent | null => (v === 'session' || v === 'assignment' || v === 'capstone' ? v : null)

/** The request details, once the chat has everything needed and the deadline is real and in the future. */
export function readyIntake(intake: Row | null | undefined, now = Date.now()): ReadyIntake | null {
  if (!intake || intake.complete !== true) return null
  const due = Date.parse(String(intake.deadline_iso ?? ''))
  if (!Number.isFinite(due) || due <= now) return null
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const subject = str(intake.subject) || null
  const details = str(intake.details)
  const title = str(intake.title) || subject || ''
  // Axiom runs live sessions only: anything that is not a session request is never created.
  if (intake.kind !== 'session') return null
  const kind = 'session' as const
  if (!title) return null
  const asked = Number(intake.duration_minutes)
  const minutes = Number.isFinite(asked) && asked >= 30 && asked <= 240 ? Math.round(asked) : 60
  return { kind, title: title.slice(0, 200), details: details.slice(0, 4000), dueIso: new Date(due).toISOString(), subject, minutes, timezone: str(intake.timezone) || null }
}

/** Files received in chat are logged as "[Received brief: name] ... /file/d/<id>/view". */
export function briefLinks(bodies: (string | null | undefined)[]) {
  const out = new Map<string, string>()
  for (const b of bodies) {
    const m = /\[Received brief: ([^\]\n]+)\][\s\S]*?\/file\/d\/([\w-]+)\/view/.exec(b ?? '')
    if (m) out.set(m[2], m[1])
  }
  return [...out].map(([driveId, name]) => ({ driveId, name }))
}

/** The student behind a WhatsApp number, creating a profile (no password, no email) the first time. */
export async function ensureWhatsAppStudent(db: SupabaseClient, number: string, name?: string | null): Promise<string> {
  const phone = digits(number)
  const { data: people, error } = await db.from('profiles').select('id, phone, role').not('phone', 'is', null)
  if (error) throw new Error(`profile lookup failed: ${error.message}`)
  const found = (people ?? []).find((p: Row) => digits(p.phone) === phone)
  if (found) {
    if (found.role !== 'student') throw new Error(`this number belongs to a ${found.role}`)
    return found.id
  }
  const fullName = name?.trim().slice(0, 120) || `WhatsApp +${phone}`
  const { data: created, error: createError } = await db.auth.admin.createUser({ phone: `+${phone}`, phone_confirm: true, user_metadata: { full_name: fullName, source: 'whatsapp' } })
  if (createError || !created.user) throw new Error(`profile create failed: ${createError?.message ?? 'no user'}`)
  const { error: updateError } = await db.from('profiles').update({ phone: `+${phone}`, full_name: fullName }).eq('id', created.user.id)
  if (updateError) throw new Error(`profile update failed: ${updateError.message}`)
  await db.from('academy_threads').update({ profile_id: created.user.id }).eq('number', phone)
  return created.user.id
}

async function attachChatFiles(db: SupabaseClient, a: Row, number: string, line: 'tutoring' | 'academy', link: { assignment_id?: string; session_id?: string }, code: string, name?: string | null) {
  const since = new Date(Date.now() - FILE_WINDOW_MS).toISOString()
  const { data, error } = line === 'academy'
    ? await db.from('academy_messages').select('body').eq('number', number).eq('direction', 'in').gte('created_at', since)
    : await db.from('whatsapp_inbox').select('body').eq('from_number', number).gte('received_at', since)
  if (error) throw new Error(`chat files lookup failed: ${error.message}`)
  const links = briefLinks((data ?? []).map((r: Row) => r.body))
  if (!links.length) return
  const paths = links.map((l) => `drive:${l.driveId}`)
  const { data: used } = await db.from('files').select('storage_path').in('storage_path', paths)
  const taken = new Set((used ?? []).map((f: Row) => f.storage_path))
  const token = await driveToken()
  const folderId = await requestFolder(db, token, number, code, name)
  for (const l of links) {
    if (taken.has(`drive:${l.driveId}`)) continue                     // already belongs to an earlier assignment
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${l.driveId}?fields=mimeType,size`, { headers: { Authorization: `Bearer ${token}` } })
    if (!r.ok) throw new Error(`Drive lookup failed for ${l.name}: ${r.status}`)
    const meta = await r.json()
    const { error: insErr } = await db.from('files').insert({
      student_id: a.student_id, subject_id: a.subject_id ?? null, ...link,
      original_name: l.name, storage_path: `drive:${l.driveId}`, mime_type: meta.mimeType, size: Number(meta.size ?? 0),
    })
    if (insErr) throw new Error(`file link failed for ${l.name}: ${insErr.message}`)
    await moveToFolder(token, l.driveId, folderId)
  }
}

/** The admin alert for a new request, wherever it came from. */
export async function announceNewAssignment(db: SupabaseClient, full: Row, brief: { summary?: string; facts?: { missing: string[] } } | null, folderId?: string | null) {
  const { data: who } = await db.from('profiles').select('full_name').eq('id', full.student_id).maybeSingle()
  const picks = await suggestTutors(db, full as any).catch(() => [])
  const { data: tn } = picks.length ? await db.from('profiles').select('id, full_name').in('id', picks.map((p) => p.tutor_id)) : { data: [] }
  const { data: fl } = await db.from('files').select('original_name, storage_path').eq('assignment_id', full.id)
  const links = (fl ?? []).filter((f: Row) => f.storage_path?.startsWith('drive:')).map((f: Row) => `📎 ${f.original_name}: https://drive.google.com/file/d/${f.storage_path.slice(6)}/view`)
  const due = full.due_at ? new Date(full.due_at).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'no deadline'
  await notifyAdmin(db, [
    `📥 *New ${full.kind === 'capstone' ? 'capstone' : 'assignment'}* ${refLabel(full.ref)} from ${who?.full_name ?? 'a student'}`,
    `*${full.title}* · due ${due} · ${fl?.length ?? 0} file(s)`,
    folderId && (fl?.length ?? 0) > 1 ? `📁 https://drive.google.com/drive/folders/${folderId}` : links.slice(0, 1).join('\n'),
    String(brief?.summary ?? full.details ?? '').slice(0, 200),
    brief?.facts?.missing.length ? `❓ Missing: ${brief.facts.missing.join('; ').slice(0, 120)}` : '',
    picks.length ? `👤 ${picks.map((p, i) => `${i + 1}. ${tn?.find((t: Row) => t.id === p.tutor_id)?.full_name ?? '?'}`).join('  ')}` : '',
    `Reply: send it to ${tn?.find((t: Row) => t.id === picks[0]?.tutor_id)?.full_name?.split(' ')[0] ?? 'a tutor'}`,
  ].filter(Boolean).join('\n'))
}

export type ChatResult =
  | { status: 'none' | 'duplicate' }
  | { status: 'created'; assignment: Row; reply: string }
  | { status: 'session_created'; reply: string }
  | { status: 'awaiting_verification'; reply: string }
  | { status: 'failed'; reply: string }

/** Create the assignment (or alert the admin about an enquirer). `reply` replaces what the bot was going to say. */
export async function submitChatAssignment(db: SupabaseClient, o: { intake: Row | null | undefined; number: string; studentId?: string | null; name?: string | null; line: 'tutoring' | 'academy'; arabic: boolean }): Promise<ChatResult> {
  const ready = readyIntake(o.intake)
  if (!ready) return { status: 'none' }
  const ar = o.arabic

  // Tutoring is neutral and also serves tutors, so an unknown number there waits for the admin's confirmation.
  if (o.line === 'tutoring' && !o.studentId) {
    await notifyAdmin(db, `📥 *Request from an unverified number* — ${o.name ?? 'unknown'} (+${o.number})\n*${ready.title}* · ${ready.dueIso}\n${ready.details}\n\nIf this is a student, send: #student +${o.number}\nThen ask them to send the request again.`)
    return { status: 'awaiting_verification', reply: ar ? 'وصلتني التفاصيل، هراجعها وأرجعلك هنا.' : 'I have the details. I’ll review them and get back to you here.' }
  }

  try {
    const studentId = o.studentId ?? await ensureWhatsAppStudent(db, o.number, o.name)
    // An optional address for reminders. It never replaces one already on the profile.
    const email = typeof o.intake?.email === 'string' ? o.intake.email.trim().toLowerCase() : ''
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) await db.from('profiles').update({ email: email.slice(0, 200) }).eq('id', studentId).is('email', null)
    const dueMs = Date.parse(ready.dueIso)
    if (ready.kind === 'session') return await submitSession(db, o, ready, studentId)
    const { data: sameDue } = await db.from('assignments').select('id').eq('student_id', studentId).neq('status', 'cancelled')
      .gte('due_at', new Date(dueMs - SAME_DEADLINE_MS).toISOString()).lte('due_at', new Date(dueMs + SAME_DEADLINE_MS).toISOString()).limit(1)
    if (sameDue?.length) return { status: 'duplicate' }

    const { data: subject } = ready.subject
      ? await db.from('subjects').select('id').eq('student_id', studentId).ilike('title', ready.subject.replace(/[%_\\]/g, '\\$&')).limit(1).maybeSingle()
      : { data: null }
    const { data: created, error } = await db.from('assignments').insert({
      student_id: studentId, kind: 'assignment', service_type: 'TUTORING_GUIDANCE',
      title: ready.title, details: ready.details, due_at: ready.dueIso, student_deadline: ready.dueIso,
      tutor_deadline: new Date(dueMs - 24 * 3600_000).toISOString(), subject_id: subject?.id ?? null,
    }).select('*').single()
    if (error || !created) throw new Error(error?.message ?? 'no row returned')

    let fileNote = ''
    try { await attachChatFiles(db, created, o.number, o.line, { assignment_id: created.id }, created.a_code || `A-${created.ref}`, o.name) }
    catch (e) {
      console.error('[chat-assignment] files', e)
      fileNote = ar ? '\nلو في ملف، ابعتهولي تاني من فضلك.' : '\nIf you sent a file, please send it again.'
      await notifyAdmin(db, `⚠️ ${refLabel(created.ref)}: the chat files could not be attached (${String(e).slice(0, 200)}). Check the chat.`)
    }
    const code = created.a_code || `A-${created.ref}`
    return { status: 'created', assignment: created, reply: (ar ? `✅ سجلت طلبك بالكود *${code}* ووصل للإدارة، هراجعه وأبعتلك السعر هنا. بعد موافقتك هيوصلك لينك الدفع، تبعت الإيصال هنا، ونبدأ الشغل أول ما الدفع يتأكد.` : `✅ Your request *${code}* is registered and with our team. I’ll send you the price here. Once you agree you’ll get a payment link, send the receipt here, and work starts when payment is confirmed.`) + fileNote }
  } catch (e) {
    console.error('[chat-assignment]', e)
    await notifyAdmin(db, `⚠️ A student's WhatsApp request could not be created. Please add it by hand.\n${o.name ?? ''} (+${o.number})\n*${ready.title}* · due ${ready.dueIso}\n${ready.details}\nError: ${String(e).slice(0, 200)}`)
    return { status: 'failed', reply: ar ? 'وصلتني التفاصيل بس حصلت مشكلة في التسجيل، وبلغت الإدارة وهرجعلك هنا.' : 'I have the details, but saving the request failed. The team has been told and I’ll get back to you here.' }
  }
}

async function submitSession(db: SupabaseClient, o: { number: string; line: 'tutoring' | 'academy'; arabic: boolean; name?: string | null }, ready: ReadyIntake, studentId: string): Promise<ChatResult> {
  const { data: subject } = ready.subject
    ? await db.from('subjects').select('id').eq('student_id', studentId).ilike('title', ready.subject.replace(/[%_\\]/g, '\\$&')).limit(1).maybeSingle()
    : { data: null }
  const note = [ready.title, ready.details].filter(Boolean).join('\n').slice(0, 2000)
  // The cron's alertNewRequests tells the admin, like a booking made in the app.
  const { data: created, error } = await db.rpc('create_attributed_chat_session', {
    p_student: studentId, p_phone: o.number, p_subject: subject?.id ?? null, p_start: ready.dueIso,
    p_minutes: ready.minutes, p_note: note, p_timezone: ready.timezone,
  })
  if (error || !created) throw new Error('chat session creation failed')
  if (created.duplicate) return { status: 'duplicate' }
  await attachChatFiles(db, created, o.number, o.line, { session_id: created.id }, `S-${created.ref}`, o.name).catch((e) => console.error('[chat-assignment] session files', e))
  return { status: 'session_created', reply: o.arabic ? `✅ سجلت طلب الحصة S-${created.ref}، هراجع الموعد وأأكدلك هنا.\nبعد التأكيد هتوصلك التذكيرات ولينك الزوم هنا على الواتساب، وعلى إيميلك لو بعتهولي.` : `✅ Your session request S-${created.ref} is registered. I’ll check the time and confirm here.\nAfter that, reminders and the Zoom link will arrive here on WhatsApp, and by email if you gave me one.` }
}

/** Runs after the student has their reply, because the AI brief takes a while. */
export async function finishChatAssignment(db: SupabaseClient, a: Row, number: string) {
  try {
    const { data: st } = await db.from('profiles').select('timezone').eq('id', a.student_id).maybeSingle()
    const brief = await analyzeBrief(db, a as any, st?.timezone ?? 'Africa/Cairo').catch((e) => { console.error('[chat-assignment] brief', e); return null })
    const { data: full } = await db.from('assignments').select('*').eq('id', a.id).single()
    await announceNewAssignment(db, full ?? a, brief, await requestFolderId(db, number, a.a_code || `A-${a.ref}`).catch(() => null))
  } catch (e) {
    console.error('[chat-assignment] announce', e)
    await notifyAdmin(db, `📥 New assignment ${refLabel(a.ref)}: ${a.title}. The full alert failed, so please open it in the CRM.`)
  }
}

/** The admin's "#student +20… Name", or "#student" as a swipe-reply on an alert that shows the number. */
export function parseVerifyStudent(text: string, quoted?: string | null): { number: string; name: string | null } | null {
  const m = /^\s*#student\s*(\+?[\d\s-]{8,20})?\s*(.*)$/is.exec(text)
  if (!m) return null
  const from = m[1] ?? /\+(\d{8,15})/.exec(quoted ?? '')?.[1] ?? ''
  const number = digits(from)
  if (!/^[1-9]\d{7,14}$/.test(number)) return null
  return { number, name: m[2].trim().slice(0, 120) || null }
}

/** Makes a number a student, so the Tutoring line gives it the same service as Axiom. A tutor stays a tutor. */
export async function verifyStudent(db: SupabaseClient, number: string, name: string | null) {
  try {
    await ensureWhatsAppStudent(db, number, name)
    return `✅ +${number} is now a student. On the Tutoring number they now get the full student service, including the academy name and app link.`
  } catch (e) {
    return `⚠️ +${number} was not changed: ${String((e as Error).message ?? e).slice(0, 200)}`
  }
}
