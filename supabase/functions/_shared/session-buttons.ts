import { tutorJoinUrl } from './zoom-links.ts'
/* eslint-disable @typescript-eslint/no-explicit-any -- Meta webhook payloads vary by button and message type */
import { hasAdminApproval } from './session-approval.ts'
// The live side of WhatsApp buttons: who to send through, whether a question is still current, and what a press does.
// Presses that mean a typed answer ("1", "موافق", "yes") are turned into that typed message and go through the
// normal flow — so HUMAN-mode pauses, scheduling rules and logging all stay exactly as they are.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { ask, claimPress, interactive as interactiveFor, DUPLICATE, EXPIRED, MENUS, pressOf, type Choice, type Kind, type Party, type Question, type Sender } from './buttons.ts'
import { env, notifyAdmin, waNumber, waPost, windowOpen, driveLink, openNotesWindow } from './relay.ts'
import { activeSender, sendSessionUpdate } from './session-messaging.ts'
import { sessionCard } from './admin-card.ts'
import { academyPhoneId, askTutor } from './academy.ts'

export function liveSender(db: SupabaseClient): Sender {
  const logAcademy = async (to: string, body: string, id: string | null, phoneId?: string) => {
    if (id && phoneId && phoneId !== env('WHATSAPP_PHONE_ID')) await db.from('academy_messages').insert({ number: to, direction: 'out', author: 'ai', kind: 'text', body, wa_message_id: id })
  }
  return {
    post: async (p, phoneId) => {
      const r = await waPost(p, phoneId)
      const body = (p as any).interactive?.body?.text ?? (p as any).text?.body
      if (body) await logAcademy(String(p.to), body, r.id, phoneId)
      return r
    },
    windowPhone: async (to: string, party: Party) => party === 'admin' ? ((await windowOpen(db, to)) ? env('WHATSAPP_PHONE_ID') : null) : activeSender(db, to, party),
    text: async (to, body, phoneId) => {
      const r = await waPost({ to, type: 'text', text: { body, preview_url: false } }, phoneId)
      await logAcademy(to, body, r.id, phoneId)
      return r
    },
  }
}

export const askChoices = (db: SupabaseClient, q: Parameters<typeof ask>[2]) => ask(db, liveSender(db), q)

/** Ask the admin (they always get English). */
export async function askAdmin(db: SupabaseClient, kind: 'admin_agreement' | 'admin_review', body: string, sessionId: string, templateParams: string[]) {
  const { data: agreement } = kind === 'admin_agreement' ? await db.from('session_coordination').select('state,revision,proposed_at').eq('session_id', sessionId).maybeSingle() : { data: null }
  if (kind === 'admin_agreement' && agreement?.state !== 'agreed') return
  const { data: admins } = await db.from('profiles').select('phone').eq('role', 'admin').not('phone', 'is', null)
  for (const a of admins ?? []) {
    const to = waNumber(a.phone)
    if (to) await askChoices(db, { to, party: 'admin', kind, body, sessionId, templateParams, ref: agreement ? { revision: agreement.revision, at: agreement.proposed_at } : {}, expiresMin: kind === 'admin_agreement' ? 24 * 60 : 7 * 24 * 60 })
  }
}

const MIN = 60000
/** Still the live question? Changed state, a newer round, or a finished session → expired. */
export function validity(db: SupabaseClient) {
  return async (q: Question, choice: Choice) => {
    if (q.kind.startsWith('pick_')) return (await import('./tutor-time-picker.ts')).pickerValid(db, q)
    if (q.kind === 'offer_student' || q.kind === 'offer_tutor') {
      const [{ data: c }, { data: s }] = await Promise.all([
        db.from('session_coordination').select('state, revision, expected_party').eq('session_id', q.session_id).maybeSingle(),
        q.session_id ? db.from('sessions').select('lifecycle_state, offer_expires_at').eq('id', q.session_id).maybeSingle() : Promise.resolve({ data: null }),
      ])
      if (q.kind === 'offer_tutor' && s && (s.lifecycle_state === 'OFFER_EXPIRED' || (s.offer_expires_at && Date.parse(s.offer_expires_at) < Date.now()))) return false
      return Boolean(c && c.state === 'open' && c.revision === q.ref.revision && c.expected_party === q.party)
    }
    if (q.kind === 'session_book') {
      const [{ data: c }, { data: s }] = await Promise.all([
        db.from('session_coordination').select('state, agreed_at').eq('session_id', q.session_id).maybeSingle(),
        db.from('sessions').select('schedule_state, payment_state').eq('id', q.session_id).maybeSingle(),
      ])
      return Boolean((c?.state === 'agreed' || (c?.state === 'needs_admin' && c?.agreed_at)) && s?.schedule_state !== 'confirmed' && ['none', 'awaiting_price', 'rejected', 'link_sent'].includes(s?.payment_state ?? ''))
    }
    if (q.kind === 'trial_choice') {
      const { data: s } = await db.from('sessions').select('status, is_trial, trial_student_choice, trial_started_at, trial_prompt_sent_at').eq('id', q.session_id).maybeSingle()
      return Boolean(s && s.is_trial && s.status === 'scheduled' && s.trial_started_at && s.trial_prompt_sent_at && !s.trial_student_choice)
    }
    if (q.kind === 'sub_offer') {
      const { data: s } = await db.from('sessions').select('sub_state, sub_candidates, sub_declined').eq('id', q.session_id).maybeSingle()
      const t = String(q.ref?.tutor_id ?? '')
      return Boolean(s && s.sub_state === 'searching' && (s.sub_candidates ?? []).includes(t) && !(s.sub_declined ?? []).includes(t))
    }
    if (q.kind === 'session_verify') {
      const { data: s } = await db.from('sessions').select('payment_state').eq('id', q.session_id).maybeSingle()
      return s?.payment_state === 'proof_submitted'
    }
    if (q.kind === 'admin_agreement') {
      const { data: c } = await db.from('session_coordination').select('state,revision,proposed_at').eq('session_id', q.session_id).maybeSingle()
      return Boolean(c && c.state === 'agreed' && c.revision === q.ref.revision && c.proposed_at === q.ref.at)
    }
    if (q.kind === 'early_end' || q.kind === 'student_choice' || q.kind === 'tutor_absent') {
      const { data: i } = await db.from('session_incidents').select('id, step, status').eq('id', q.ref.incident_id).maybeSingle()
      return Boolean(i && i.status === 'open' && i.step === q.ref.step)
    }
    if (q.kind.startsWith('assign_')) {
      const { data: a } = q.assignment_id ? await db.from('assignments').select('id, version, lifecycle_state, payment_collection_state, offer_expires_at').eq('id', q.assignment_id).maybeSingle() : { data: null }
      if (!a) return false
      // Only the latest amount can be confirmed: a newer price replaces the older button.
      if (q.kind === 'assign_price' && (a.lifecycle_state !== 'PENDING_TUTOR_PRICE' || Number(a.version) !== Number(q.ref?.version))) return false
      if (q.kind === 'assign_offer') {
        if (a.lifecycle_state !== 'TUTOR_OFFERED' || (a.offer_expires_at && Date.parse(a.offer_expires_at) < Date.now())) return false
      }
      if (q.kind === 'assign_quote' && (a.lifecycle_state !== 'AWAITING_STUDENT_PAYMENT' || a.payment_collection_state !== 'UNPAID')) return false
      if (q.kind === 'assign_verify') {
        if (a.payment_collection_state !== 'PROOF_SUBMITTED') return false
      }
      return true
    }
    const { data: s } = q.session_id ? await db.from('sessions').select('status, schedule_state, starts_at, duration, finished_at').eq('id', q.session_id).maybeSingle() : { data: null }
    if (!s) return false
    const end = Date.parse(s.starts_at) + (s.duration ?? 60) * MIN
    // Join / Send me the link stay valid until the booking is closed (after a finish they answer "ended").
    if ((q.kind === 'reminder' || q.kind === 'student_problem') && choice.repeat) return s.status !== 'cancelled'
    if (q.kind === 'reminder' || q.kind === 'student_problem') return ['scheduled', 'completed'].includes(s.status) && !s.finished_at && Date.now() < end + 30 * MIN
    if (q.kind === 'admin_review') return s.status === 'needs_review'
    return true                                                     // menus: valid until they expire
  }
}

type Result = { handled: true } | { feed: any }
/** An inbound button press. Either fully handled here, or turned into the typed message it stands for. */
export async function handlePress(db: SupabaseClient, m: any, deps: { reply: (to: string, party: Party, body: string) => Promise<unknown>; review?: (sessionId: string, choice: 'makeup' | 'finished' | 'cancelled') => Promise<{ ok: boolean }>; rejoin?: (sessionId: string) => Promise<string | null> }): Promise<Result | null> {
  let press = pressOf(m)
  if (!press && m.type === 'text' && m.from) {
    const answer = String(m.text?.body ?? '').trim().toLowerCase()
    const chosen = /^(1|١|continue(?: \(pay\))?|أكمل|اكمل|كمل)$/.test(answer) ? 'continue' : /^(2|٢|stop|توقف|اقف)$/.test(answer) ? 'stop' : null
    if (chosen) {
      const { data: pending } = await db.from('wa_questions').select('id').eq('kind', 'trial_choice').eq('to_number', String(m.from)).is('answered_at', null).gt('expires_at', new Date().toISOString()).limit(2)
      if (pending?.length === 1) press = { qid: pending[0].id, choice: chosen }
    }
  }
  if (!press || !m.from) return null
  const from = String(m.from)
  const r = await claimPress(db, press, from, validity(db))
  const party: Party = r.q?.party ?? 'student'
  const say = (body: string) => deps.reply(from, party, body)
  if (r.status === 'expired') { await say(party === 'admin' ? EXPIRED.en : EXPIRED.ar); return { handled: true } }
  if (r.status === 'rapid') return { handled: true }
  if (r.status === 'duplicate') { await say(party === 'admin' ? DUPLICATE.en : DUPLICATE.ar); return { handled: true } }
  const q = r.q!, choice = r.choice!
  const pickerIO = () => {
    const sender = liveSender(db)
    // This signed inbound opens its own business-number window before the webhook logs it.
    const phone = typeof m._phoneId === 'string' ? m._phoneId : null
    return { sender: phone ? { ...sender, windowPhone: async () => phone } : sender,
      reply: (body: string) => phone ? sender.text(from, body, phone) : say(body), alert: notifyAdmin,
      notifyOthers: async (sessionId: string, winner: string, others: string[]) => (await import('./session-coordination.ts')).notifyOtherRaceTutors(db, sessionId, winner, others),
      maintenance: async (client: SupabaseClient) => (await import('./session-coordination.ts')).coordinationMaintenance(client) }
  }
  if (q.kind.startsWith('pick_')) {
    await (await import('./tutor-time-picker.ts')).advanceTimePicker(db, q, choice.id, pickerIO())
    return { handled: true }
  }
  if (q.kind === 'offer_tutor' && choice.id === 'suggest') {
    await (await import('./tutor-time-picker.ts')).startTimePicker(db, q, pickerIO())
    return { handled: true }
  }
  if ((q.kind === 'session_book' || q.kind === 'session_verify') && q.session_id) {
    const pay = await import('./session-payment.ts')
    const by = { phone: from }
    const key = `${q.kind}:${choice.id}`
    const out = key === 'session_book:pay_now' ? await pay.openAdminPaymentInput(db, q.session_id, from, 'pay_now')
      : key === 'session_book:trial' ? await pay.confirmTrialSession(db, q.session_id, by)
      : key === 'session_book:pay_later' ? await pay.openAdminPaymentInput(db, q.session_id, from, 'pay_later')
      : key === 'session_book:free' ? await pay.openAdminPaymentInput(db, q.session_id, from, 'free')
      : key === 'session_book:use_credit' ? await pay.useSessionCredit(db, q.session_id, by)
      : key === 'session_verify:verify' ? await pay.verifySessionPayment(db, q.session_id, by)
      : await pay.rejectSessionPayment(db, q.session_id, by)
    await say(out)
    return { handled: true }
  }
  if (q.kind === 'trial_choice' && q.session_id) {
    const pay = await import('./session-payment.ts')
    const { data: s0 } = await db.from('sessions').select('student_id').eq('id', q.session_id).maybeSingle()
    if (!s0?.student_id) { await say(EXPIRED.ar); return { handled: true } }
    const res = await pay.recordTrialChoice(db, q.session_id, s0.student_id, choice.id === 'continue' ? 'continue' : 'stop')
    await say(res.message)
    return { handled: true }
  }
  if (q.kind === 'admin_agreement') {
    if (choice.id === 'reject') { await say('Approval declined. The session remains unconfirmed.'); return { handled: true } }
    // Retired shortcut: pressing Approve on an old template never confirms without an explicit payment choice.
    if (!q.session_id) { await say(EXPIRED.en); return { handled: true } }
    const pay = await import('./session-payment.ts')
    await pay.askBookingChoice(db, q.session_id, '⚠️ Choose how this session is paid before confirming:')
    await say('⚠️ Sessions cannot be confirmed without a payment choice. Pick Pay now, Free 20-min trial, Pay later, or Free.')
    return { handled: true }
  }

  // Typed equivalents go through the normal flow, quoting the question we asked.
  if (choice.typed) return { feed: { ...m, type: 'text', text: { body: choice.typed }, context: q.wa_message_id ? { id: q.wa_message_id } : m.context, _button: `${q.kind}:${choice.id}` } }
  // Always read the booking now: a replacement meeting means a newer link.
  const { data: s } = q.session_id ? await db.from('sessions').select('id, ref, student_id, tutor_id, zoom_link, tutor_zoom_link, student_join_url, tutor_join_url, notes, notes_drive_id, recording_url, replacement_links, finished_at, status, admin_approval_status, admin_approved_by, admin_approved_at, admin_approval_revision').eq('id', q.session_id).maybeSingle() : { data: null }
  const code = s?.ref ? `S-${s.ref}` : 'the booking'
  const link = hasAdminApproval(s) ? (party === 'tutor' ? (tutorJoinUrl(s)) : (s?.student_join_url ?? s?.zoom_link)) : null
  // Join / link after the session finished: say so and offer Notes / Recording instead.
  if ((`${q.kind}:${choice.id}` === 'reminder:join' || `${q.kind}:${choice.id}` === 'student_problem:link') && (s?.finished_at || s?.status === 'needs_review')) {
    await askChoices(db, { to: from, party: 'student', kind: 'student_menu', sessionId: q.session_id, body: '✅ الحصة انتهت. تقدر تطلب الملاحظات أو التسجيل من هنا:', expiresMin: 7 * 24 * 60 })
    return { handled: true }
  }
  switch (`${q.kind}:${choice.id}`) {
    case 'offer_student:suggest':
      await say('اكتب اليوم والساعة المناسبين لك (صباحًا ولا مساءً) — ويُفضّل كرد على رسالة الموعد.'); break
    case 'readiness:ready':
      await say('تمام 👍 رابط الدخول هيوصلك قبل الحصة بـ 5 دقايق.'); break
    case 'readiness:help':
      await notifyAdmin(db, await sessionCard(db, q.session_id!, { icon: '🆘', title: party === 'tutor' ? 'المدرّس محتاج مساعدة قبل الحصة' : 'الطالب محتاج مساعدة قبل الحصة', extra: [['رقمه', `+${from}`]], ask: 'كلّمه' }))
      await say('وصل طلبك للإدارة، هنكلمك حالًا.'); break
    case 'reminder:join':
      await say(link ? `🔗 رابط الحصة:\n${link}` : 'الرابط هيوصلك حالًا.'); break
    case 'reminder:change':
      // Owner's rule: every change of a confirmed session goes to the admin; nothing reopens on its own.
      await notifyAdmin(db, `🔁 *${code}* · the student asked to change the time of a confirmed session (from the reminder). Nothing was changed — please contact them.`)
      // The tutor hears it too (no contact details, no price), so nobody is surprised if the time moves.
      if (s?.tutor_id) {
        try {
          const { data: tu } = await db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle()
          const { data: ss } = await db.from('sessions').select('starts_at, subject:subjects(title)').eq('id', s.id).maybeSingle()
          const tutorTo = waNumber(tu?.phone)
          const title = (ss as any)?.subject?.title ?? 'session'
          const msg = `🔁 الطالب طلب تغيير ميعاد حصة ${title} (${code}). الحصة لسه قائمة في ميعادها لحد ما الإدارة تأكد، وهنرجع لك بالتفاصيل.`
          if (tutorTo) await sendSessionUpdate(db, tutorTo, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }])
        } catch (e) { console.error('[buttons] change notice to tutor', e) }
      }
      await say('تمام، وصل طلبك لتغيير الموعد وهنتواصل معاك في أقرب وقت. الحصة لسه قائمة لحد ما نأكد معاك.'); break
    case 'reminder:problem': {
      // Report it right away: the admin and the tutor hear about it now, and the class is held until the admin resolves it.
      const rep = q.session_id ? await (await import('./student-problem.ts')).reportStudentProblem(db, q.session_id).catch((e) => { console.error('[buttons] report problem', e); return null }) : null
      await askChoices(db, { to: from, party: 'student', kind: 'student_problem', body: rep?.ok ? 'وصل بلاغك للإدارة وبلّغنا المدرس إن فيه مشكلة. إيه المشكلة بالظبط؟ اختار من تحت، أو اكتبها في رسالة وهتوصل للإدارة.' : 'إيه المشكلة؟', sessionId: q.session_id, expiresMin: 120 }); break
    }
    case 'student_problem:link': {
      const msg = deps.rejoin && q.session_id ? await deps.rejoin(q.session_id) : null
      if (msg === null) await say(link ? `🔗 رابط الحصة:\n${link}` : 'الرابط هيوصلك حالًا.')
      else if (msg) await say(msg)
      break
    }
    case 'student_problem:cant':
      if (q.session_id) await (await import('./student-problem.ts')).reportStudentProblem(db, q.session_id, 'الطالب مش هيقدر يحضر الحصة دلوقتي (محتاج ميعاد بديل)').catch((e) => console.error('[buttons] cant attend', e))
      await say('تمام، الإدارة هتتواصل معاك لتحديد ميعاد بديل. لو في تفاصيل تانية اكتبها هنا.'); break
    case 'tutor_absent:wait': {
      // Fifteen more minutes from now (the minute job cancels if the tutor still isn't in by then).
      const due = new Date(Date.now() + 15 * 60_000).toISOString()
      await db.from('session_incidents').update({ step: 'student_waiting', due_at: due }).eq('id', q.ref?.incident_id).eq('status', 'open').eq('step', 'alerted')
      await say('تمام، هنستنى معاك ربع ساعة كمان وبنكلّم المدرّس. لو ما دخلش هنلغي الحصة تلقائي ومش هتخسر حاجة.'); break
    }
    case 'tutor_absent:cancel': {
      const done = q.session_id ? await (await import('./session-disruption.ts')).cancelTutorAbsent(db, q.session_id).catch((e) => { console.error('[buttons] absent cancel', e); return false }) : false
      if (!done) await say('الحصة اتقفلت خلاص أو المدرّس دخل. لو محتاج حاجة ابعتلنا هنا.')
      break
    }
    case 'rate_session:five': case 'rate_session:four': case 'rate_session:three': case 'rate_session:two': case 'rate_session:one': {
      const stars = { five: 5, four: 4, three: 3, two: 2, one: 1 }[choice.id as 'five']
      const student = String(q.ref?.student_id ?? '')
      if (!q.session_id || !student) { await say(EXPIRED.ar); break }
      const { error } = await db.from('session_ratings').upsert({ session_id: q.session_id, student_id: student, stars, source: 'whatsapp' }, { onConflict: 'session_id,student_id' })
      if (error) { console.error('[buttons] rating', error.message); await say('حصلت مشكلة وإحنا بنسجل تقييمك، جرّب تاني من صفحة حصصي.'); break }
      const link = await (await import('./session-followups.ts')).feedbackLink(db, q.session_id, student).catch(() => null) ?? 'https://axiomacademyeg.com/dashboard/sessions'
      await say(stars <= 2
        ? `متأسفين إن الحصة ما كانتش كويسة 🙏 الإدارة هتشوف الموضوع. قولنا إيه اللي حصل وقيّم المدرّس هنا (دقيقة واحدة): ${link}`
        : `شكرًا على تقييمك 🙏 لو عندك دقيقة، قيّم المدرّس وقولنا رأيك بالتفصيل: ${link}`)
      break
    }
    case 'sub_offer:accept': {
      const r = q.session_id ? await (await import('./substitute.ts')).acceptSubstitute(db, q.session_id, String(q.ref?.tutor_id ?? '')).catch((e) => { console.error('[buttons] sub accept', e); return { ok: false, error: 'failed' } }) : { ok: false, error: 'failed' }
      if (!r.ok) await say(r.error === 'taken' ? '👍 الحصة دي اتاخدت خلاص. شكرًا!' : 'حصلت مشكلة وإحنا بنحوّل الحصة لك، الإدارة هتتواصل معاك.')
      break
    }
    case 'sub_offer:decline':
      if (q.session_id) await (await import('./substitute.ts')).declineSubstitute(db, q.session_id, String(q.ref?.tutor_id ?? '')).catch((e) => console.error('[buttons] sub decline', e))
      await say('تمام، شكرًا 🙏'); break
    case 'student_problem:support':
    {
      const rep = q.session_id ? await (await import('./student-problem.ts')).reportStudentProblem(db, q.session_id, `الطالب طلب التواصل مع الدعم (+${from})`).catch((e) => { console.error('[buttons] support', e); return null }) : null
      if (!rep?.ok) await notifyAdmin(db, `🆘 *${code}* · the student pressed "Contact support" (+${from}). Please call or message them.`)
    }
      await say('فريق الدعم هيتواصل معاك حالًا 🙏'); break
    case 'student_menu:notes': {
      const { data: files } = q.session_id ? await db.from('files').select('original_name, storage_path').eq('session_id', q.session_id).eq('from_tutor', true) : { data: [] }
      const links = [...(s?.notes_drive_id ? [`📝 ${driveLink(s.notes_drive_id)}`] : []), ...(files ?? []).filter((f) => f.storage_path.startsWith('drive:')).map((f) => `📎 ${f.original_name}: ${driveLink(f.storage_path.slice(6))}`)]
      await say(links.length || s?.notes ? `ملاحظات الحصة:\n${s?.notes ? `${s.notes.slice(0, 1200)}\n` : ''}${links.join('\n')}` : 'المدرّس لسه ما بعتش الملاحظات — هتوصلك هنا أول ما يبعتها.'); break
    }
    case 'student_menu:recording': {
      const { data: parts } = q.session_id ? await db.from('session_meetings').select('part, recording_url').eq('session_id', q.session_id).not('recording_url', 'is', null).order('part') : { data: [] }
      const urls = parts?.length ? parts.map((p, i) => `${parts.length > 1 ? `الجزء ${i + 1}: ` : ''}${p.recording_url}`) : s?.recording_url ? [s.recording_url] : []
      await say(urls.length ? `📹 التسجيل (متاح 48 ساعة):\n${urls.join('\n')}` : 'التسجيل لسه بيتجهز — هيوصلك هنا أول ما يكون جاهز.'); break
    }
    case 'student_menu:ask':
      await db.from('wa_questions').insert({ id: crypto.randomUUID().replace(/-/g, '').slice(0, 12), kind: 'ask_tutor', session_id: q.session_id, party: 'student', to_number: from, expires_at: new Date(Date.now() + 60 * MIN).toISOString() })
      await say('اكتب سؤالك للمدرّس هنا، وهوصله له.'); break
    case 'student_menu:book': {
      const { data: last } = q.session_id ? await db.from('sessions').select('subject_id, tutor_id').eq('id', q.session_id).maybeSingle() : { data: null }
      const again = last?.tutor_id ? `?${last.subject_id ? `subject=${last.subject_id}&` : ''}again=${q.session_id}` : ''
      await say(again ? `احجز حصتك الجاية مع نفس المدرّس من هنا: https://axiomacademyeg.com/dashboard/book${again}` : 'احجز حصتك الجاية من هنا: https://axiomacademyeg.com/dashboard/book'); break
    }
    case 'tutor_end:notes':
      if (q.session_id) await openNotesWindow(db, q.session_id)
      await say('ابعت الملاحظات هنا خلال ساعة — نص أو صور أو ملفات — وبعد المراجعة هتوصل للطالب.'); break
    case 'tutor_end:problem':
      await notifyAdmin(db, `⚠️ *${code}* · the tutor pressed "Report a problem" after the session.`)
      await say('اكتب المشكلة هنا وفريقنا هيتابع. لو محتاج ترجع للحصة اكتب «ادخل تاني».'); break
    case 'admin_review:makeup': case 'admin_review:finished': case 'admin_review:cancelled': {
      const ok = deps.review && q.session_id ? (await deps.review(q.session_id, choice.id as 'makeup' | 'finished' | 'cancelled')).ok : false
      await say(ok ? `✅ ${code}: ${choice.title}${choice.id === 'finished' ? ' — notes requested from the tutor.' : '.'}` : EXPIRED.en); break
    }
    case 'test:one': case 'test:two':
      await say(`✅ Button press received (${choice.title}).`); break
    case 'assign_intake:finish':
    case 'assign_intake:cancel':
    case 'assign_offer:accept':
    case 'assign_offer:reject':
    case 'assign_price:confirm':
    case 'assign_quote:accept':
    case 'assign_quote:decline':
    case 'assign_price:change':
    case 'assign_pay:paid':
    case 'assign_pay:help':
    case 'assign_verify:verify':
    case 'assign_verify:reject':
    case 'assign_qa:deliver':
    case 'assign_qa:revise': {
      const { transitionAssignment } = await import('./assignment-state.ts')
      const { data: a } = q.assignment_id ? await db.from('assignments').select('*').eq('id', q.assignment_id).maybeSingle() : { data: null }
      if (!a) { await say(EXPIRED.en); break }
      const actorId = (q.ref?.actor_id as string | undefined) ?? (party === 'student' ? a.student_id : party === 'tutor' ? a.tutor_id : null)
      if (`${q.kind}:${choice.id}` === 'assign_pay:paid') {
        await say(`📸 Please send your Ziina payment screenshot (image or PDF) here for *${a.a_code}* (${a.student_price_final ?? ''} ${a.currency ?? 'GBP'}). Our team will verify it and start work immediately.`); break
      }
      if (`${q.kind}:${choice.id}` === 'assign_pay:help') {
        await notifyAdmin(db, `🆘 *${a.a_code}* · Student requested payment help (+${from}).`)
        await say('Our support team has been notified and will assist you shortly.'); break
      }
      if (`${q.kind}:${choice.id}` === 'assign_price:change') {
        await say(`اكتب المبلغ الجديد بالجنيه المصري لطلب *${a.a_code}*، مثال: 500`); break
      }
      const actionMap: Record<string, any> = {
        'assign_intake:finish': 'FINISH_INTAKE',
        'assign_intake:cancel': 'CANCEL_ASSIGNMENT',
        'assign_offer:accept': 'TUTOR_ACCEPT_OFFER',
        'assign_offer:reject': 'TUTOR_REJECT_OFFER',
        'assign_price:confirm': 'TUTOR_CONFIRM_PRICE',
        'assign_quote:accept': 'STUDENT_ACCEPT_QUOTE',
        'assign_quote:decline': 'STUDENT_DECLINE_QUOTE',
        'assign_verify:verify': 'VERIFY_PAYMENT',
        'assign_verify:reject': 'REJECT_PAYMENT_PROOF',
        'assign_qa:deliver': 'APPROVE_QA_AND_DELIVER',
        'assign_qa:revise': 'REQUEST_REVISION',
      }
      const res = await transitionAssignment(db, {
        assignmentId: a.id,
        expectedVersion: Number(q.ref?.version ?? a.version ?? 1),
        action: actionMap[`${q.kind}:${choice.id}`],
        actorId: actorId ?? null,
        idempotencyKey: `btn:${q.id}:${choice.id}`,
        payload: q.ref ?? {},
      })
      if (!res.ok) { await say(`⚠️ Could not apply (${res.error}).`); break }
      if (!res.idempotent_replay) {
        const { afterTransition } = await import('./assignment-flow.ts')
        await afterTransition(db, actionMap[`${q.kind}:${choice.id}`], a.id, { tutorPhone: party === 'tutor' ? from : null })
        if (q.kind === 'assign_verify') await say(choice.id === 'verify' ? `✅ ${a.a_code}: payment verified. The student and tutor were told, and work has started.` : `↩️ ${a.a_code}: receipt rejected. The student was asked for a clearer one.`)
      }
      break
    }
    default:
      await say(party === 'admin' ? EXPIRED.en : EXPIRED.ar)
  }
  return { handled: true }
}

/** After "Ask the tutor": the student's next message goes to their tutor. */
export async function pendingTutorQuestion(db: SupabaseClient, from: string, text: string) {
  const { data: q } = await db.from('wa_questions').select('id, session_id').eq('kind', 'ask_tutor').eq('to_number', from).is('answered_at', null).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!q) return false
  const { data: claimed } = await db.from('wa_questions').update({ answered_at: new Date().toISOString(), answer: text.slice(0, 500) }).eq('id', q.id).is('answered_at', null).select('id')
  if (!claimed?.length) return false
  const { data: s } = await db.from('sessions').select('ref, student_id').eq('id', q.session_id).maybeSingle()
  return s ? askTutor(db, s.student_id, s.ref ? `S-${s.ref}` : null, text).catch(() => false) : false
}

export type { Kind }
export { MENUS }

/** Admin-only check: one test button message to each admin on each WhatsApp line; records Meta's exact answer. */
export async function buttonSelfTest(db: SupabaseClient) {
  const { data: admins } = await db.from('profiles').select('phone').eq('role', 'admin').not('phone', 'is', null)
  const lines = [['Tutoring', env('WHATSAPP_PHONE_ID')], ['Axiom', await academyPhoneId(db)]].filter(([, id]) => id) as [string, string][]
  const results: string[] = []
  for (const a of admins ?? []) {
    const to = waNumber(a.phone)
    if (!to) continue
    for (const [line, phoneId] of lines) {
      const qid = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      await db.from('wa_questions').insert({ id: qid, kind: 'test', party: 'admin', to_number: to, expires_at: new Date(Date.now() + 86400e3).toISOString() })
      const r = await waPost(interactiveFor(to, qid, `🔘 Button test — ${line} line. Press a button.`, MENUS.test.choices), phoneId)
      await db.from('wa_questions').update({ wa_message_id: r.id, sent_via: `selftest_${line}`, send_error: r.error ? `${r.error_code ?? ''} ${r.error}` : null }).eq('id', qid)
      results.push(`${line} → …${to.slice(-4)}: ${r.id ? `ACCEPTED ${r.id}` : `REJECTED ${r.error_code ?? ''} ${r.error ?? 'no id'}`}`)
    }
  }
  return results
}
