import { whatsAppRepliesPaused } from './whatsapp-control.ts'
import { isHuman } from './chat-mode.ts'
import { isWorkAttachment } from './media-policy.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { askTutor, claude } from './academy.ts'
import { applyStudentAction, isDecline, plainQuoteAnswer, replyPricesOk, studentAudience, tutoringHistory, workerPrompt } from './worker.ts'
import { hardFilter, waText, notifyAdmin } from './relay.ts'
import { downloadVoice, transcribeVoice } from './voice.ts'
import { alertFolderOnce, receiveBrief, saveIntake } from './intake.ts'
import { bookingIntent, bookingMessages, finishChatAssignment, formSentRecently, submitChatAssignment } from './chat-assignment.ts'

/** General support on Tutoring; assignment relays and admin commands keep their own routes. */
export async function handleTutoringChat(db: SupabaseClient, m: any, studentName?: string | null, studentId?: string | null) {
  // A short natural pause, counting transcription/model time toward the delay.
  // Confirmed students get the same service as on Axiom, with no pause.
  const verified = Boolean(studentId)
  const replyAt = verified ? Date.now() : Date.now() + 5000 + Math.random() * 2000
  const from = String(m.from)
  const replyText: typeof waText = async (...args) => (await whatsAppRepliesPaused(db)) ? { id: null, error: 'WhatsApp replies are paused.' }
    : (await isHuman(db, 'tutoring', args[0])) ? { id: null, error: 'A person is handling this chat.' } : waText(...args)
  let text = String(m.text?.body ?? m[m.type]?.caption ?? '')
  if (['document', 'image'].includes(m.type)) {
    if (!studentId && !(await formSentRecently(db, from, 'tutoring')) && !(await isWorkAttachment(db, m, 'tutoring', claude))) {
      await replyText(from, 'الملف ده متعلق بمادة أو سيشن أو أسايمنت؟ لو آه، ابعته مع اسم المادة عشان أحفظه مع الطلب.\nIs this course material, session notes or an assignment? If so, please resend it with the subject so I can save it with your request.', m.id)
      return
    }
    try {
      const brief = await receiveBrief(db, m, studentName)
      text = brief.body
      alertFolderOnce(db, { number: from, messageId: m.id, line: 'tutoring', label: studentName ?? `+${from}`, folderId: brief.folderId, fallbackLink: brief.link, code: brief.code })
    } catch {
      await replyText(from, 'مقدرتش أحفظ الملف ده. جرّب PDF أو Word أو صورة أقل من 10 ميجا، أو ارفعه من قسم الأسايمنت في الأبلكيشن.\nI couldn’t save that file. Please resend a PDF, Word file or image under 10 MB, or upload it under Assignments in the app.', m.id)
      return
    }
  }
  if (m.type === 'audio') {
    let transcript: string | null = null
    try { transcript = await transcribeVoice(await downloadVoice(m.audio?.id), String(m.audio?.mime_type ?? 'audio/ogg')) }
    catch { console.warn('[tutoring] voice download failed') }
    if (!transcript) { await replyText(from, 'I couldn’t hear that clearly. Please send a shorter voice note or type your message.', m.id); return }
    const { error } = await db.from('whatsapp_inbox').update({ body: transcript }).eq('wa_message_id', m.id)
    if (error) { await replyText(from, 'I couldn’t process that voice note. Please send it again or type your message.', m.id); return }
    text = transcript
  }
  if (!text.trim()) {
    await replyText(from, 'Could you tell me what you need in a message or voice note? I’m here to help.', m.id)
    return
  }
  const messages = await tutoringHistory(db, from, text)
  const audience = verified ? await studentAudience(db, studentId!, studentName) : null
  const assignments = audience?.assignments ?? []
  const out = await claude(workerPrompt(audience ?? { kind: 'neutral', name: studentName ?? null }), messages)
  // The AI is down, but a plain yes or no to a price still counts. The next step sends its own message.
  if (!out && await plainQuoteAnswer(db, assignments, text, m.id).catch(() => false)) return
  let reply = typeof out?.reply === 'string' ? (verified ? out.reply.trim() : hardFilter(out.reply).text.trim()) : ''
  // A made-up amount never goes out: the admin is told instead.
  if (reply && !replyPricesOk(reply, assignments)) reply = ''
  if (out?.intake && typeof out.intake === 'object') {
    const intake = out.intake
    const summary = ['Assignment request', typeof intake.subject === 'string' ? `Course: ${intake.subject.slice(0, 300)}` : '', typeof intake.deadline === 'string' ? `Deadline as stated: ${intake.deadline.slice(0, 300)}` : '', typeof intake.details === 'string' ? intake.details.slice(0, 2000) : '', `Latest message: ${text.slice(0, 1000)}`].filter(Boolean).join('\n')
    try { await saveIntake(db, from, summary, typeof intake.name === 'string' ? intake.name : studentName, typeof intake.subject === 'string' ? intake.subject : null) }
    catch { reply = /[\u0600-\u06ff]/.test(text) ? 'ابعتلي الملف وموعد التسليم من قسم الأسايمنت في الأبلكيشن عشان يفضل الطلب محفوظ عندك. واجهت مشكلة في حفظ التفاصيل هنا.' : 'Please upload the brief and deadline under Assignments in the app so your request stays saved. I had trouble saving the details here.' }
  }
  const submitted = await submitChatAssignment(db, { intake: out?.intake, number: from, studentId: studentId ?? null, name: studentName ?? (typeof out?.intake?.name === 'string' ? out.intake.name : null), line: 'tutoring', arabic: /[\u0600-\u06ff]/.test(text) })
  if (submitted.status === 'created' || submitted.status === 'session_created' || submitted.status === 'awaiting_verification' || submitted.status === 'failed') reply = submitted.reply
  if (!reply && isDecline(out, assignments)) {
    await applyStudentAction(db, out, assignments, text, m.id, (body) => replyText(from, body))
    return
  }
  if (!reply) {
    await replyText(from, /[\u0600-\u06ff]/.test(text) ? 'وصلتني رسالتك، هراجع التفاصيل وأرد عليك.' : 'I’ve received your message. I’ll check the details and get back to you.', m.id)
    await notifyAdmin(db, `Tutoring: the assistant could not answer +${from}. Please check their latest message.`)
    return
  }
  const remaining = replyAt - Date.now()
  if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining))
  const sent = await replyText(from, reply, m.id)
  if (!sent.id) console.warn('[tutoring] reply failed', sent.error)
  const wanted = submitted.status === 'none' || submitted.status === 'duplicate' ? bookingIntent(out?.booking_intent) : null
  if (wanted && !(await formSentRecently(db, from, 'tutoring'))) {
    for (const body of bookingMessages(wanted, verified ? 'academy' : 'tutoring', /[\u0600-\u06ff]/.test(text))) await replyText(from, body)
  }
  if (submitted.status === 'created') await finishChatAssignment(db, submitted.assignment, from)
  await applyStudentAction(db, out, assignments, text, m.id, (body) => replyText(from, body))
  if (verified && typeof out.for_tutor === 'string' && out.for_tutor.trim()) {
    const asked = await askTutor(db, studentId!, typeof out.session_code === 'string' ? out.session_code : null, out.for_tutor.trim()).catch(() => false)
    if (!asked) await notifyAdmin(db, `🙋 Tutoring: ${studentName ?? `+${from}`} has a question for their tutor that I couldn't pass on:\n"${out.for_tutor.slice(0, 300)}"`)
  }
  if (out.escalate) await notifyAdmin(db, `🙋 Tutoring +${from}: ${String(out.reason ?? '').slice(0, 120)}\n"${text.slice(0, 100)}"`)
}
