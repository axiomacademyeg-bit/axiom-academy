import { opsError } from '../_shared/ops.ts'
import { runWhatsAppPurchases } from '../_shared/whatsapp-conversions.ts'
import { adminCard, sessionCard } from '../_shared/admin-card.ts'
import { coordinationMaintenance, checkTutorOfferSla } from '../_shared/session-coordination.ts'
import { checkSessionPayments, checkTrialSessions } from '../_shared/session-payment.ts'
import { scanTranscripts, summarizeSessions } from '../_shared/transcript-scan.ts'
import { checkRecordingTransfers, finalizeEndedSessions, notifyReadyRecordings } from '../_shared/recording-notifications.ts'
// Runs every minute (pg_cron). For confirmed sessions starting within 5 minutes:
// WhatsApp the tutor and the student (from the neutral "Tutoring" number) and email the student, each with the Zoom link.
// Called only by the scheduler, which sends the shared x-cron-secret.
import { emailShell } from '../_shared/email-shell.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { waTemplate, forward, emailAdmins, notifyAdmin, refLabel, esc as escHtml, driveLink, waNumber as toWa } from '../_shared/relay.ts'
import { snapshot, snapshotText } from '../_shared/agent.ts'
import { academySetup } from '../_shared/academy.ts'
import { sendSessionUpdate } from '../_shared/session-messaging.ts'
import { vetTutorFiles } from '../_shared/session-notebook.ts'
import { notifyGroupNotes, checkGroupPayments } from '../_shared/group-notices.ts'
import { ensureSessionTemplates } from '../_shared/session-templates.ts'
import { alertNewRequests } from '../_shared/session-intake.ts'
import { zoomPlanCheck } from '../_shared/zoom-links.ts'
import { processZoomRevocations, zoomToken } from '../_shared/sessions.ts'
import { buttonSelfTest } from '../_shared/session-buttons.ts'
import { clearStaleMeetings, disruptionTick } from '../_shared/session-disruption.ts'
import { humanReminders } from '../_shared/chat-mode.ts'
import { deskTick } from '../_shared/desk.ts'
import { supportTick } from '../_shared/support.ts'
import { agentOff } from '../_shared/whatsapp-control.ts'
import { dispatchZoomLinks, runNoShowWatchdog, sendReadinessReminders } from '../_shared/session-lifecycle.ts'
import { runAssignmentOutboxWorker } from '../_shared/assignment-state.ts'
import { runExamAndChurnReminders } from '../_shared/exam-reminders.ts'
import { enqueueMetaCapiEvent, flushMetaCapiEvents, syncMetaCustomAudiences } from '../_shared/meta-capi.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const first = (n: string | null | undefined, fb: string) => (n ?? '').trim().split(/\s+/)[0] || fb
const when = (iso: string, tz: string, lang: 'en' | 'ar') =>
  new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** International digits only; a local number (leading 0) can't be dialled without a country code. */
const waNumber = (phone: string | null) => {
  const d = (phone ?? '').replace(/\D/g, '').replace(/^00/, '')
  return d.length >= 8 && !d.startsWith('0') ? d : null
}

Deno.serve(async (req) => {
  if (!env('REMINDER_SECRET') || req.headers.get('x-cron-secret') !== env('REMINDER_SECRET')) return new Response('forbidden', { status: 403 })
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))

  try { await runWhatsAppPurchases(db) } catch (e) { await opsError('reminders: purchase delivery', e) }
  await coordinationMaintenance(db)
  try { await checkTutorOfferSla(db) } catch (e) { await opsError('reminders: offer sla', e) }
  try { await checkSessionPayments(db) } catch (e) { await opsError('reminders: payments', e) }
  try { await checkGroupPayments(db) } catch (e) { await opsError('reminders: group payments', e) }
  try { await checkTrialSessions(db) } catch (e) { await opsError('reminders: trials', e) }
  try { await notifyReadyRecordings(db) } catch (e) { await opsError('reminders: recording notify', e) }
  try { await checkRecordingTransfers(db) } catch (e) { await opsError('reminders: recording transfers', e) }
  try { await scanTranscripts(db) } catch (e) { await opsError('reminders: transcript scan', e) }
  try { await summarizeSessions(db) } catch (e) { await opsError('reminders: study summary', e) }
  try { await finalizeEndedSessions(db) } catch (e) { await opsError('reminders: finalize ended', e) }
  try { const c = await import('../_shared/session-cancel.ts'); await c.expireStaleRequests(db); await c.handleCancellations(db) } catch (e) { await opsError('reminders: cancellations', e) }
  try { await (await import('../_shared/substitute.ts')).substituteTick(db) } catch (e) { await opsError('reminders: substitutes', e) }
  try { await processZoomRevocations(db) } catch (e) { await opsError('reminders: zoom revocations', e) }
  // Admin-only button self-test, requested by setting assistant_state.button_test_request (sends only to admin numbers).
  const { data: btReq } = await db.from('assistant_state').select('value').eq('key', 'button_test_request').maybeSingle()
  if (btReq) {
    await db.from('assistant_state').delete().eq('key', 'button_test_request')
    const res = await buttonSelfTest(db).catch((e) => [`failed: ${String(e)}`])
    await db.from('assistant_state').upsert({ key: 'button_test_result', value: res.join('\n').slice(0, 2000), updated_at: new Date().toISOString() })
  }
  try { await zoomPlanCheck(db, zoomToken, (t) => notifyAdmin(db, t)) } catch (e) { await opsError('reminders: zoom plan', e) }
  try { const z = await import('../_shared/zoom-capacity.ts'); await z.syncZoomBusy(db); await z.zoomAdvisor(db) } catch (e) { await opsError('reminders: zoom capacity', e) }
  try { await disruptionTick(db) } catch (e) { await opsError('reminders: disruptions', e) }
  try { await ((await agentOff(db)) ? deskTick : humanReminders)(db, (t) => notifyAdmin(db, t)) } catch (e) { await opsError('reminders: human chats', e) }
  try { await supportTick(db) } catch (e) { await opsError('reminders: support chat', e) }
  const now = Date.now()
  try { await sendReadinessReminders(db, { nowMs: now }) } catch (e) { await opsError('reminders: readiness', e) }
  const out = await dispatchZoomLinks(db, { nowMs: now, clearStale: () => clearStaleMeetings(db) })
  // One no-show flow only: with Zoom participant events on, session-disruption handles it (remind at +10, admin at +15).
  try {
    const { data: tracking } = await db.from('assistant_state').select('value').eq('key', 'zoom_participant_events').maybeSingle()
    if (!tracking?.value) await runNoShowWatchdog(db, { nowMs: now })
  } catch (e) { await opsError('reminders: watchdog', e) }
  try { await runAssignmentOutboxWorker(db, { nowMs: now }) } catch (e) { await opsError('reminders: assignment outbox', e) }
  try { await runExamAndChurnReminders(db, now) } catch (e) { await opsError('reminders: exam reminders', e) }
  try { await flushMetaCapiEvents(db) } catch (e) { await opsError('reminders: meta capi flush', e) }
  // After-session notes: asked once by finishSession (tutor done / Zoom end / auto-complete), then reminded here.
  try { await (await import('../_shared/session-followups.ts')).notesReminders(db, now) } catch (e) { await opsError('reminders: notes reminders', e) }
  try { await (await import('../_shared/session-followups.ts')).unpaidBeforeStart(db, now) } catch (e) { await opsError('reminders: unpaid before start', e) }
  try { await (await import('../_shared/session-followups.ts')).coordinationNudges(db, now) } catch (e) { await opsError('reminders: time nudges', e) }
  try { await (await import('../_shared/session-followups.ts')).stalledThreads(db, now) } catch (e) { await opsError('reminders: stalled time threads', e) }
  try { await (await import('../_shared/session-followups.ts')).approvalNudges(db, now) } catch (e) { await opsError('reminders: approval nudges', e) }
  try { await (await import('../_shared/session-followups.ts')).accountDeletionNotices(db) } catch (e) { await opsError('reminders: deleted accounts', e) }
  try { await (await import('../_shared/session-followups.ts')).ratingAsks(db, now) } catch (e) { await opsError('reminders: rating asks', e) }
  try { await (await import('../_shared/session-followups.ts')).ratingAlerts(db) } catch (e) { await opsError('reminders: rating alerts', e) }

  // Recordings: remind 12 hours before Zoom deletes them (48 h after ready), then clear dead links.
  const h = (n: number) => new Date(now - n * 3600e3).toISOString()
  const { data: expiring } = await db.from('sessions').select('id, student_id, subject_id, recording_url, recording_ready_at, student_timezone')
    .not('recording_url', 'is', null).is('recording_drive_id', null).is('recording_reminder_sent_at', null).lte('recording_ready_at', h(36)).gt('recording_ready_at', h(48))
  for (const s of expiring ?? []) {
    const { data: claimed } = await db.from('sessions').update({ recording_reminder_sent_at: new Date().toISOString() }).eq('id', s.id).is('recording_reminder_sent_at', null).select('id')
    if (!claimed?.length || !env('RESEND_API_KEY')) continue
    const [{ data: student }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, email').eq('id', s.student_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    if (!student?.email) continue
    const title = subject?.title ?? 'your session'
    const until = when(new Date(Date.parse(s.recording_ready_at!) + 48 * 3600e3).toISOString(), s.student_timezone ?? 'Africa/Cairo', 'en')
    const html = emailShell({ cmd: 'recording --expiring', kicker: 'Last chance · 12 hours left', title: escHtml(title),
      body: `Your session recording will be deleted on <b style="color:#C6F432">${escHtml(until)}</b> (your time).`,
      cta: { href: escHtml(s.recording_url!), label: 'Watch now' }, ar: 'سيُحذف تسجيل جلستك خلال 12 ساعة — شاهده الآن.' })
    await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [student.email], subject: `12 hours left to watch: ${title}`, html }),
    })
  }
  await db.from('sessions').update({ recording_url: null }).not('recording_url', 'is', null).lte('recording_ready_at', h(48))

  await deliverNotes(db)
  await assignmentFollowUps(db, now)
  await ensureSessionTemplates(db).catch(() => {})
  try { await (await import('../_shared/session-templates.ts')).templateHealth(db) } catch (e) { await opsError('reminders: template health', e) }
  try { await (await import('../_shared/session-followups.ts')).driveQuotaCheck(db, Date.now()) } catch (e) { await opsError('reminders: drive quota', e) }
  await newActivity(db)
  await morningSummary(db)
  // Connects the Axiom line as soon as we have access; the last error is kept for troubleshooting.
  const ps = await academySetup(db).catch((e) => ({ ok: false, error: String(e) }))
  if (!ps.ok && 'error' in ps) await db.from('assistant_state').upsert({ key: 'academy_setup_error', value: String(ps.error).slice(0, 500), updated_at: new Date().toISOString() })

  // Heartbeat: the media worker alerts the admins when this is more than 4 minutes old.
  await db.from('assistant_state').upsert({ key: 'heartbeat_session_reminders', value: 'ok', updated_at: new Date().toISOString() }).then(() => {}, () => {})
  return new Response(JSON.stringify({ ok: true, reminded: out }), { headers: { 'Content-Type': 'application/json' } })
})

// ───────────── Assignment follow-ups ─────────────
// • the student hasn't answered the tutor's question for 4 h → reminder to the student
// • the deadline is within 36 h → "how is it going?" to the tutor
// • the deadline is within 12 h and nothing delivered, or the tutor hasn't replied 6 h after getting it → email the admin
async function teamMessage(db: SupabaseClient, assignmentId: string, to: 'tutor' | 'student', body: string) {
  const { data: m } = await db.from('assignment_messages').insert({ assignment_id: assignmentId, sender: 'team', to_party: to, body, moderation: 'clean' }).select('id').single()
  if (m) await forward(db, m.id)
}

async function assignmentFollowUps(db: SupabaseClient, now: number) {
  const iso = (ms: number) => new Date(ms).toISOString()
  const fmt = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(d))

  // 1) Unanswered tutor questions.
  const { data: asked } = await db.from('assignment_messages').select('id, assignment_id, body, created_at')
    .eq('sender', 'tutor').eq('to_party', 'student').eq('delivered', true).eq('auto_answered', false).is('reminded_at', null)
    .not('body', 'is', null).lte('created_at', iso(now - 4 * 3600e3)).gte('created_at', iso(now - 3 * 864e5))
  for (const q of asked ?? []) {
    const { data: later } = await db.from('assignment_messages').select('id').eq('assignment_id', q.assignment_id).eq('sender', 'student').gt('created_at', q.created_at).limit(1)
    const { data: claimed } = await db.from('assignment_messages').update({ reminded_at: new Date().toISOString() }).eq('id', q.id).is('reminded_at', null).select('id')
    if (!claimed?.length || later?.length) continue
    const { data: a } = await db.from('assignments').select('status').eq('id', q.assignment_id).maybeSingle()
    if (!a || !['assigned', 'in_progress'].includes(a.status)) continue
    await teamMessage(db, q.assignment_id, 'student', `⏰ Reminder: your tutor is waiting for your answer to: “${(q.body ?? '').slice(0, 300)}” — just reply to this message.`)
  }

  const { data: open } = await db.from('assignments').select('*').in('status', ['assigned', 'in_progress'])
  for (const a of open ?? []) {
    const due = a.due_at ? Date.parse(a.due_at) : null
    // 2) Tutor check-in before the deadline.
    if (a.tutor_id && due && !a.tutor_checkin_at && due > now && due - now < 36 * 3600e3 && Date.parse(a.created_at) < now - 12 * 3600e3) {
      const { data: c } = await db.from('assignments').update({ tutor_checkin_at: new Date().toISOString() }).eq('id', a.id).is('tutor_checkin_at', null).select('id')
      if (c?.length) await teamMessage(db, a.id, 'tutor', `⏰ Quick check on ${refLabel(a.ref)} ${a.title}: the deadline is ${fmt(a.due_at)} (Cairo time). How is it going? Please reply with a short update — and send the files here when ready.`)
    }
    // 3) Admin: deadline close, nothing delivered.
    if (due && !a.admin_due_alert_at && due - now < 12 * 3600e3) {
      const { data: c } = await db.from('assignments').update({ admin_due_alert_at: new Date().toISOString() }).eq('id', a.id).is('admin_due_alert_at', null).select('id')
      if (c?.length) await notifyAdmin(db, `⏰ *Deadline ${due < now ? 'passed' : 'in under 12 h'}* — ${refLabel(a.ref)} ${a.title} (${a.status.replace('_', ' ')}). Nothing delivered yet.`)
      if (c?.length) await emailAdmins(db, `Deadline ${due < now ? 'passed' : 'close'}: ${refLabel(a.ref)} ${a.title}`, due < now ? 'Deadline passed' : 'Deadline in under 12 hours',
        `${escHtml(a.title)} · ${refLabel(a.ref)}`, `Due ${escHtml(fmt(a.due_at))} (Cairo). Status: ${a.status.replace('_', ' ')} — nothing delivered yet.`)
    }
    // 4) Admin: tutor silent 6 h after receiving it.
    if (a.status === 'assigned' && a.sent_to_tutor_at && !a.tutor_silence_alert_at && Date.parse(a.sent_to_tutor_at) < now - 6 * 3600e3) {
      const { data: c } = await db.from('assignments').update({ tutor_silence_alert_at: new Date().toISOString() }).eq('id', a.id).is('tutor_silence_alert_at', null).select('id')
      if (c?.length) await notifyAdmin(db, `🔕 *Tutor silent* — ${refLabel(a.ref)} ${a.title}: no reply 6 h after sending. Want me to suggest another tutor?`)
      if (c?.length) await emailAdmins(db, `No reply from tutor: ${refLabel(a.ref)} ${a.title}`, 'Tutor has not replied',
        `${escHtml(a.title)} · ${refLabel(a.ref)}`, 'The tutor got this assignment 6 hours ago and has not answered. Consider sending it to another tutor.')
    }
  }
}

/** WhatsApp the admin about anything new since the last run: booking requests, assignment requests, website leads.
 *  A cursor in assistant_state ('activity_since') makes each item alert once. WhatsApp leads are announced by the Axiom line. */
async function newActivity(db: SupabaseClient) {
  const { data: st } = await db.from('assistant_state').select('value').eq('key', 'activity_since').maybeSingle()
  const upTo = new Date().toISOString()
  await db.from('assistant_state').upsert({ key: 'activity_since', value: upTo, updated_at: upTo })
  if (!st?.value) return                                                    // first run: start from now, no backlog
  const since = st.value
  const fmt = (d: string, tz = 'Africa/Cairo') => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(d))
  const name = async (id: string | null) => id ? (await db.from('profiles').select('full_name').eq('id', id).maybeSingle()).data?.full_name ?? 'A student' : 'A student'

  await alertNewRequests(db, (d) => fmt(d))
  const [{ data: tasks }, { data: leads }, { data: booked }] = await Promise.all([
    db.from('assignments').select('id, ref, kind, title, student_id, due_at').eq('status', 'requested').gt('created_at', since).lte('created_at', upTo),
    db.from('leads').select('id, name, phone, email, subject, message, source').neq('source', 'whatsapp').gt('created_at', since).lte('created_at', upTo),
    db.from('sessions').select('id, student_id, subject_id, is_test').eq('status', 'requested').gt('created_at', since).lte('created_at', upTo),
  ])
  for (const s of booked ?? []) {
    if (s.is_test) continue
    await enqueueMetaCapiEvent(db, { eventId: `schedule_${s.id}`, eventName: 'Schedule', studentId: s.student_id, sessionId: s.id }).catch(() => {})
  }
  for (const a of tasks ?? []) {
    await notifyAdmin(db, `📝 *New assignment request* ${refLabel(a.ref)} — ${await name(a.student_id)}: ${a.title}${a.due_at ? `\nDue ${fmt(a.due_at)} (Cairo)` : ''}\nWant me to suggest a tutor?`)
    await enqueueMetaCapiEvent(db, { eventId: `assignment_${a.id}`, eventName: 'SubmitAssignmentRequest', studentId: a.student_id, customData: { type: a.kind } }).catch(() => {})
  }
  for (const l of leads ?? []) {
    await notifyAdmin(db, adminCard({ icon: '🎯', title: `استفسار جديد (${l.source})`, rows: [['الاسم', l.name], ['التليفون', l.phone], ['الإيميل', l.email], ['المادة', l.subject], ['الرسالة', l.message ? `"${l.message.slice(0, 300)}"` : null]] }))
    await enqueueMetaCapiEvent(db, { eventId: `lead_${l.id}`, eventName: 'Lead', email: l.email, phone: l.phone }).catch(() => {})
  }
}

/** 8:00 Cairo time, once a day: what needs the admin today + nightly Meta Custom Audience sync. */
async function morningSummary(db: SupabaseClient) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)?.value
  if (Number(get('hour')) !== 8) return
  const day = `${get('year')}-${get('month')}-${get('day')}`
  const { data: st } = await db.from('assistant_state').select('value').eq('key', 'morning').maybeSingle()
  if (st?.value === day) return
  const expired = await db.rpc('expire_course_orders')
  if (expired.error) console.error('[reminders] course order expiry', expired.error.message)
  const pruned = await db.rpc('prune_course_token_limits')
  if (pruned.error) console.error('[reminders] course token cleanup', pruned.error.message)
  await db.from('assistant_state').upsert({ key: 'morning', value: day, updated_at: new Date().toISOString() })
  await notifyAdmin(db, snapshotText(await snapshot(db)))
  await syncMetaCustomAudiences(db).catch((e) => console.error('[reminders] meta audiences', e))
}

/** Tutor notes reach the student about a minute after the tutor's last item: one WhatsApp + one email with Drive links. */
async function deliverNotes(db: SupabaseClient) {
  const quiet = new Date(Date.now() - 60000).toISOString()
  const { data: ready } = await db.from('sessions').select('id, student_id, is_group, subject_id, notes, notes_drive_id, notes_received_at, notes_wa_sent_at, notes_sent_upto')
    .not('notes_received_at', 'is', null).lte('notes_received_at', quiet).gte('notes_received_at', new Date(Date.now() - 2 * 864e5).toISOString()).limit(10)
  for (const s of (ready ?? []).filter((x) => !x.notes_wa_sent_at || x.notes_received_at! > x.notes_wa_sent_at)) {
    let claim = db.from('sessions').update({ notes_wa_sent_at: new Date().toISOString() }).eq('id', s.id)
    claim = s.notes_wa_sent_at ? claim.eq('notes_wa_sent_at', s.notes_wa_sent_at) : claim.is('notes_wa_sent_at', null)
    const { data: claimed } = await claim.select('id')
    if (!claimed?.length) continue
    const since = s.notes_wa_sent_at ?? '1970-01-01'
    const fresh = (s.notes ?? '').slice(s.notes_sent_upto).replace(/\[\d{4}-\d\d-\d\d \d\d:\d\d\]\s*/g, '').trim()
    await db.from('sessions').update({ notes_sent_upto: (s.notes ?? '').length }).eq('id', s.id)
    const { data: allFiles } = await db.from('files').select('original_name, storage_path, mime_type, size').eq('session_id', s.id).eq('from_tutor', true).gt('uploaded_at', since)
    // A notebook goes to the student only if it is verifiably this session's; anything else is held and the admin is told.
    const { pass: files, held } = await vetTutorFiles(db, s.id, allFiles ?? [])
    for (const h of held) await notifyAdmin(db, `⚠️ A returned file was NOT sent to the student: "${h.file.original_name}" (${h.reason}). Session ${s.id.slice(0, 8)}. Please check it in Drive and send it by hand if it is right.`)
    const links = [...(files ?? []).map((f) => `• ${f.original_name}: ${driveLink(f.storage_path.slice(6))}`), ...(fresh && s.notes_drive_id ? [`• Notes file: ${driveLink(s.notes_drive_id)}`] : [])]
    if (!fresh && !links.length) continue
    const [{ data: st }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, email, phone').eq('id', s.student_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = subject?.title ?? 'your'
    const body = [fresh, links.length ? `📎 ${links.join('\n')}` : ''].filter(Boolean).join('\n\n')
    const { data: recapCfg } = await db.from('assistant_state').select('key, value').in('key', ['course_recap_link_enabled', 'course_recap_url'])
    const recapEnabled = recapCfg?.find((r) => r.key === 'course_recap_link_enabled')?.value === 'true'
    const recapUrl = recapCfg?.find((r) => r.key === 'course_recap_url')?.value?.trim() || 'https://axiomacademyeg.com/courses'
    const courseLine = recapEnabled ? `\n\nكورس مسجل ممكن يفيدك: ${recapUrl}` : ''
    const to = toWa(st?.phone ?? null)
    const sent = to ? await sendSessionUpdate(db, to, 'student', `📝 ملاحظات المدرّس عن حصة ${title}:\n\n${body}\n\nموجودة كمان في حسابك: https://axiomacademyeg.com/dashboard/sessions${courseLine}`,
      [{ name: 'session_notes_ready', params: [title, body] }]) : { id: null }
    if (s.is_group) await notifyGroupNotes(db, s, title, body).catch(() => 0)
    if (!sent.id) await notifyAdmin(db, `⚠️ Notes for ${st?.full_name ?? 'a student'} (${title}) could not be sent on WhatsApp — email and app still have them.`)
    if (st?.email && env('RESEND_API_KEY')) {
      const html = emailShell({ cmd: 'session --notes', kicker: 'Notes from your tutor', title: escHtml(subject?.title ?? 'Your session'),
        body: links.length ? `${(files ?? []).map((f) => `<a href="${escHtml(driveLink(f.storage_path.slice(6)))}" style="color:#C6F432">${escHtml(f.original_name)}</a>`).concat(fresh && s.notes_drive_id ? [`<a href="${escHtml(driveLink(s.notes_drive_id))}" style="color:#C6F432">Notes file</a>`] : []).join('<br>')}` : 'Your tutor sent notes for this session.',
        box: fresh ? escHtml(fresh) : undefined,
        cta: { href: 'https://axiomacademyeg.com/dashboard/sessions', label: 'Open my sessions' }, ar: 'أرسل مدرّسك ملاحظات حصتك، وتجدها أيضًا في التطبيق ضمن جلساتي.' })
      await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [st.email], subject: `Notes from your tutor: ${subject?.title ?? 'your session'}`, html }) }).catch(() => {})
      await db.from('sessions').update({ notes_emailed_at: new Date().toISOString() }).eq('id', s.id)
    }
  }
}

