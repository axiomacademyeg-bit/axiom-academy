import { emailShell } from './email-shell.ts'
import { hasAdminApproval, requireAdminApproval } from './session-approval.ts'
// Session disruptions, live side: Zoom events in, rules from disruption-core.ts, messages/links/alerts out.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { ADMIN_TEXT, rejoinIntent, wantsRejoin, cfgFrom, decide, fromZoom, messageText, presence, readTutorReply, roleOf, type Action, type Cfg, type Ev, type Incident, type Msg } from './disruption-core.ts'
import { notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { zoomToken } from './sessions.ts'
import { askAdmin, askChoices } from './session-buttons.ts'
import { endMeeting, meetingLive, meetingTopic, personalLinks, tutorJoinUrl } from './zoom-links.ts'
import { markTrialStarted } from './session-payment.ts'
import { adminCard, type CardRow } from './admin-card.ts'
import { activeHosts, pickZoomHost, type Host } from './zoom-capacity.ts'

const MIN = 60000
export async function disruptionCfg(db: SupabaseClient): Promise<Cfg> {
  const { data } = await db.from('assistant_state').select('value').eq('key', 'session_disruption_config').maybeSingle()
  return cfgFrom(data?.value)
}

type Loaded = Awaited<ReturnType<typeof load>>
async function load(db: SupabaseClient, sessionId: string) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  if (!s) return null
  const [{ data: events }, { data: inc }, { data: meetings }, { data: tutor }, { data: student }, { data: subject }, { data: seen }] = await Promise.all([
    // Only this time's meetings: events from before a reschedule must not end or judge the new class.
    db.from('session_events').select('kind, meeting_id, at, role, participant').eq('session_id', sessionId).in('kind', ['meeting.started', 'meeting.ended', 'joined', 'left'])
      .gte('at', new Date(Date.parse(s.starts_at ?? new Date(0).toISOString()) - 60 * 60_000).toISOString()),
    db.from('session_incidents').select('*').eq('session_id', sessionId).eq('status', 'open').maybeSingle(),
    db.from('session_meetings').select('*').eq('session_id', sessionId).order('part'),
    s.tutor_id ? db.from('profiles').select('full_name, email, phone').eq('id', s.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('profiles').select('full_name, email, phone').eq('id', s.student_id).maybeSingle(),
    s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from('assistant_state').select('value').eq('key', 'zoom_participant_events').maybeSingle(),
  ])
  const evs: Ev[] = (events ?? []).map((e) => ({ kind: e.kind, meeting_id: e.meeting_id, at: Date.parse(e.at), role: e.role ?? undefined, participant: e.participant ?? undefined }))
  const incident: Incident | null = inc ? { kind: inc.kind, step: inc.step, who: inc.who, due_at: inc.due_at ? Date.parse(inc.due_at) : null, admin_alerted: Boolean(inc.admin_alerted_at) } : null
  const newest = (meetings ?? []).at(-1)
  const lastStarted = (meetings ?? []).filter((m) => m.started_at).at(-1)
  const awaiting = newest && newest.part > 1 && !newest.started_at && newest !== lastStarted ? Date.parse(newest.created_at) : null
  return { s, evs, inc, incident, meetings: meetings ?? [], tutor, student, title: subject?.title ?? 'Tutoring', tracking: Boolean(seen?.value), awaiting,
    code: s.ref ? `S-${s.ref}` : `S-${String(s.id).slice(0, 6)}` }
}

/** Re-check one booking now: on every Zoom event and every minute from the scheduler. */
export async function evaluate(db: SupabaseClient, sessionId: string, now = Date.now()) {
  const L = await load(db, sessionId)
  if (!L || !hasAdminApproval(L.s) || L.s.status === 'cancelled' || !L.s.starts_at) return []
  if (L.s.is_trial && (L.s.trial_student_choice === 'stop' || (L.s.trial_continue_paused_at && L.s.payment_state !== 'paid'))) return []
  const cfg = await disruptionCfg(db)
  const start = Date.parse(L.s.starts_at), end = start + (L.s.duration ?? 60) * MIN
  const actions = decide({ start, end, finished: Boolean(L.s.finished_at), events: L.evs, incident: L.incident, tracking: L.tracking, awaiting_new: L.awaiting, overrun_alerted: Boolean(L.s.overrun_alerted_at) }, now, cfg)
  const attended = presence(L.evs, now).attendedSeconds
  if (L.evs.length && attended !== L.s.attended_seconds) await db.from('sessions').update({ attended_seconds: attended }).eq('id', sessionId)
  await apply(db, L, actions, now)
  return actions
}

async function apply(db: SupabaseClient, L: NonNullable<Loaded>, actions: Action[], now: number) {
  let incId: number | null = L.inc?.id ?? null
  let step: string | null = L.inc?.step ?? null
  for (const a of actions) {
    if (a.do === 'open') {
      const { data, error } = await db.from('session_incidents').insert({ session_id: L.s.id, kind: a.kind, step: a.step, who: a.who ?? null, due_at: a.due_min != null ? new Date(now + a.due_min * MIN).toISOString() : null }).select('id').single()
      if (error || !data) return                                         // another run opened it first
      incId = data.id
      step = a.step
    } else if (a.do === 'step') {
      // Only the run that moves the step on sends what comes with it.
      const { data } = await db.from('session_incidents').update({ step: a.step, ...(a.kind ? { kind: a.kind } : {}), due_at: a.due_min != null ? new Date(now + a.due_min * MIN).toISOString() : null })
        .eq('id', incId!).eq('step', L.inc!.step).eq('kind', L.inc!.kind).eq('status', 'open').select('id')
      if (!data?.length) return
      step = a.step
    } else if (a.do === 'resolve') {
      await resolve(db, L.s.id, a.resolution)
    } else if (a.do === 'finish') {
      await finishSession(db, L.s.id, 'zoom')
    } else if (a.do === 'message') {
      // Questions to the tutor carry buttons tied to this incident and step; the numbered text stays as fallback.
      const kind = a.to === 'tutor' && ['ask_problem', 'ask_reconnecting'].includes(a.what) ? 'early_end' : a.to === 'tutor' && a.what === 'ask_student_choice' ? 'student_choice' : a.to === 'student' && a.what === 'student_rejoin' ? 'student_problem' : a.to === 'student' && a.what === 'ask_tutor_absent' ? 'tutor_absent' : null
      const number = kind ? waNumber((a.to === 'tutor' ? L.tutor : L.student)?.phone) : null
      const asked = kind && number && incId ? await askChoices(db, { to: number, party: a.to, kind, sessionId: L.s.id, ref: { incident_id: incId, step },
        body: messageText(a.what, a.to, { title: L.title, code: L.code, link: a.to === 'tutor' ? tutorJoinUrl(L.s) : (L.s.student_join_url ?? L.s.zoom_link) }).replace(/\n?رد برقم.*$/s, '').trim(),
        templateParams: [L.title, L.code], expiresMin: 120 }).catch(() => ({ id: null })) : { id: null }
      if (!asked.id) await tell(db, L, a.to, a.what)
    } else if (a.do === 'alert_admin') {
      await alertOnce(db, L, incId, a.what)
    } else if (a.do === 'end_meeting') {
      await endOpenMeetings(db, L.s.id, a.reason)
    } else if (a.do === 'review') {
      await closeForReview(db, L, a.reason, now)
    } else if (a.do === 'cancel_absent') {
      await cancelTutorAbsent(db, L.s.id)
    } else if (a.do === 'overrun_alert') {
      const { data } = await db.from('sessions').update({ overrun_alerted_at: new Date().toISOString() }).eq('id', L.s.id).is('overrun_alerted_at', null).select('id')
      if (data?.length) await notifyAdmin(db, adminText(L, 'overrun'))
    }
    await logEvent(db, L.s.id, 'action', `${incId ?? 0}|${a.do}|${'what' in a ? a.what : 'step' in a ? a.step : 'resolution' in a ? a.resolution : ''}|${Math.floor(now / MIN)}`, a)
  }
}

async function logEvent(db: SupabaseClient, sessionId: string, kind: string, key: string, detail: unknown) {
  await db.from('session_events').upsert({ dedupe_key: `${kind}|${sessionId}|${key}`, session_id: sessionId, kind, role: 'system', at: new Date().toISOString(), detail }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
}

async function resolve(db: SupabaseClient, sessionId: string, resolution: string) {
  await db.from('session_incidents').update({ status: 'resolved', resolution, resolved_at: new Date().toISOString(), due_at: null }).eq('session_id', sessionId).eq('status', 'open')
}

const flat = (s: string) => s.replace(/\s*\n+\s*/g, ' · ').replace(/\s{4,}/g, ' ').slice(0, 900)

async function send(db: SupabaseClient, L: NonNullable<Loaded>, to: 'tutor' | 'student', body: string) {
  if (!hasAdminApproval(L.s)) return { id: null, error: 'admin_approval_required' }
  const number = waNumber((to === 'tutor' ? L.tutor : L.student)?.phone)
  if (!number) return { id: null, error: 'no_number' }
  return sendSessionUpdate(db, number, to, body, [{ name: 'session_live_update', params: [L.title, flat(body)] }])
}

async function tell(db: SupabaseClient, L: NonNullable<Loaded>, to: 'tutor' | 'student', what: Msg) {
  const link = to === 'tutor' ? tutorJoinUrl(L.s) : L.s.zoom_link
  const sent = await send(db, L, to, messageText(what, to, { title: L.title, code: L.code, link }))
  if (!sent.id) console.warn('[disruption] message not delivered', L.code, to, what, sent.error)
  return sent
}

async function alertOnce(db: SupabaseClient, L: NonNullable<Loaded>, incId: number | null, what: string) {
  if (incId) {
    const { data } = await db.from('session_incidents').update({ admin_alerted_at: new Date().toISOString() }).eq('id', incId).is('admin_alerted_at', null).select('id')
    if (!data?.length) return
  }
  await notifyAdmin(db, adminText(L, what))
}
const adminText = (L: NonNullable<Loaded>, what: string, extra = '') => {
  const [happened, done] = ADMIN_TEXT[what] ?? [what, '—']
  const more = extra.split('\n').map((l) => l.trim()).filter(Boolean)
  return adminCard({ icon: '🚨', title: L.title, code: L.code, link: `https://axiomacademyeg.com/admin/sessions?open=${L.s.id}`,
    rows: [['الطالب', L.student?.full_name], ['المدرّس', L.tutor?.full_name], ['اللي حصل', happened], ['اللي اتعمل', done], ...more.map((m): CardRow => ['تفاصيل', m])] })
}

/** Zoom delivery → stored event → re-check. Duplicates are stored once; order doesn't matter. */
export async function ingestZoom(db: SupabaseClient, evt: unknown) {
  const e = fromZoom(evt)
  if (!e) return { matched: false }
  let { data: m } = await db.from('session_meetings').select('session_id, started_at, ended_at').eq('meeting_id', e.meeting_id).maybeSingle()
  if (!m) {
    const { data: s } = await db.from('sessions').select('id, zoom_link, zoom_passcode').eq('zoom_meeting_id', e.meeting_id).maybeSingle()
    if (!s) return { matched: false }
    await db.from('session_meetings').upsert({ meeting_id: e.meeting_id, session_id: s.id, part: 1, join_url: s.zoom_link, passcode: s.zoom_passcode }, { onConflict: 'meeting_id', ignoreDuplicates: true })
    m = { session_id: s.id, started_at: null, ended_at: null }
  }
  let role: string | null = null
  if (e.kind === 'joined' || e.kind === 'left') {
    const { data: s } = await db.from('sessions').select('tutor_id, student_id').eq('id', m.session_id).single()
    const { data: people } = await db.from('profiles').select('id, full_name, email').in('id', [s!.tutor_id, s!.student_id].filter(Boolean))
    const p = (id: string | null) => (people ?? []).find((x) => x.id === id)
    // A participant keeps the role they were first given (the same person's leave may carry less detail).
    const { data: known } = e.participant ? await db.from('session_events').select('role').eq('session_id', m.session_id).eq('participant', e.participant).in('role', ['tutor', 'student']).limit(1) : { data: null }
    const { data: reg } = e.registrant ? await db.from('session_meetings').select('tutor_registrant_id, student_registrant_id').eq('meeting_id', e.meeting_id).maybeSingle() : { data: null }
    const byKey = reg && e.registrant === reg.tutor_registrant_id ? 'tutor' : reg && e.registrant === reg.student_registrant_id ? 'student' : null
    // Personal link (registrant id) first; a name match only as a fallback.
    role = byKey ?? known?.[0]?.role ?? roleOf(e.name, e.email, { name: p(s!.tutor_id)?.full_name, email: p(s!.tutor_id)?.email }, { name: p(s!.student_id)?.full_name, email: p(s!.student_id)?.email })
    // Group class: a friend (joined through the shared link) counts on the student side, not as an unknown person.
    if (role === 'other') {
      const { data: seats } = await db.from('session_participants').select('student_id').eq('session_id', m.session_id).neq('student_id', s!.student_id)
      const ids = (seats ?? []).map((x) => x.student_id as string)
      if (ids.length) {
        const { data: friends } = await db.from('profiles').select('full_name, email').in('id', ids)
        const tutorP = { name: p(s!.tutor_id)?.full_name, email: p(s!.tutor_id)?.email }
        if ((friends ?? []).some((f) => roleOf(e.name, e.email, tutorP, { name: f.full_name, email: f.email }) === 'student')) role = 'student'
      }
    }
    await db.from('assistant_state').upsert({ key: 'zoom_participant_events', value: new Date().toISOString(), updated_at: new Date().toISOString() })
  }
  const at = new Date(e.at).toISOString()
  await db.from('session_events').upsert({ dedupe_key: e.key, session_id: m.session_id, meeting_id: e.meeting_id, kind: e.kind, role, participant: e.participant ?? null, at, detail: { name: e.name } }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  if (e.kind === 'meeting.started' && (!m.started_at || at < m.started_at)) await db.from('session_meetings').update({ started_at: at }).eq('meeting_id', e.meeting_id)
  if (e.kind === 'joined' && !m.started_at) await db.from('session_meetings').update({ started_at: at }).eq('meeting_id', e.meeting_id).is('started_at', null)
  if (e.kind === 'meeting.started' || e.kind === 'joined') await markTrialStarted(db, m.session_id)
  if (e.kind === 'joined' && role === 'tutor') await db.from('sessions').update({ tutor_joined_at: at, lifecycle_state: 'LIVE_IN_PROGRESS' }).eq('id', m.session_id)
  if (e.kind === 'joined' && role === 'student') await db.from('sessions').update({ student_joined_at: at, lifecycle_state: 'LIVE_IN_PROGRESS' }).eq('id', m.session_id)
  if (e.kind === 'meeting.ended' && (!m.ended_at || at > m.ended_at)) await db.from('session_meetings').update({ ended_at: at }).eq('meeting_id', e.meeting_id)
  await evaluate(db, m.session_id)
  return { matched: true, session_id: m.session_id, role }
}

/** Mark finished once, whoever notices first (tutor's "finished", or Zoom ending on time); then the notes flow. */
export async function finishSession(db: SupabaseClient, sessionId: string, by: 'tutor' | 'zoom') {
  const { data } = await db.from('sessions').update({ finished_at: new Date().toISOString() }).eq('id', sessionId).is('finished_at', null).select('id, status, tutor_id, subject_id')
  if (!data?.length) return false
  const s = data[0]
  if (s.status === 'scheduled') await db.from('sessions').update({ status: 'completed', lifecycle_state: 'COMPLETED' }).eq('id', sessionId).eq('status', 'scheduled')
  await resolve(db, sessionId, 'finished')
  const { data: live } = await db.from('session_meetings').select('meeting_id').eq('session_id', sessionId).not('started_at', 'is', null).is('ended_at', null).limit(1)
  await logEvent(db, sessionId, 'finished', by, { by, meeting_live: Boolean(live?.length) })
  // The tutor said finished: nobody inside is host, so we close the meeting — telling a student still inside first.
  if (by === 'tutor' && live?.length) {
    const L = await load(db, sessionId)
    if (L && presence(L.evs, Date.now()).studentIn) await tell(db, L, 'student', 'session_over')
    await endOpenMeetings(db, sessionId, 'tutor_finished')
  }
  if (by === 'zoom' && s.tutor_id && await claimNotesAsk(db, sessionId)) {
    const { data: t } = await db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle()
    const to = waNumber(t?.phone)
    const { data: subject } = s.subject_id ? await db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : { data: null }
    if (to) await notesRequest(db, sessionId, to, subject?.title ?? 'tutoring')
  }
  await studentMenu(db, sessionId)
  return true
}

/** Notes request with buttons (Upload notes · Report a problem); plain text if buttons can't go. */
export async function notesRequest(db: SupabaseClient, sessionId: string, to: string, givenTitle?: string) {
  let title = givenTitle ?? ''
  if (!title) {
    const { data: x } = await db.from('sessions').select('subject_id').eq('id', sessionId).maybeSingle()
    const { data: subj } = x?.subject_id ? await db.from('subjects').select('title').eq('id', x.subject_id).maybeSingle() : { data: null }
    title = subj?.title ?? 'tutoring'
  }
  const ask = 'Please tap Upload notes, then send the session notes here — text, photos or files. They are checked before reaching the student.'
  const { data: s } = await db.from('sessions').select('ref').eq('id', sessionId).maybeSingle()
  const asked = await askChoices(db, { to, party: 'tutor', kind: 'tutor_end', sessionId, body: `👍 Thank you! ${ask}`, templateParams: [title, s?.ref ? `S-${s.ref}` : 'session'], expiresMin: 24 * 60 }).catch(() => ({ id: null }))
  if (!asked.id) await sendSessionUpdate(db, to, 'tutor', `👍 Thank you! ${ask}`, [{ name: 'session_live_update', params: [title, ask] }])
}

/** After a normal finish the student gets one menu: Notes · Recording · Ask the tutor · Book another session. */
async function studentMenu(db: SupabaseClient, sessionId: string) {
  const { data: had } = await db.from('wa_questions').select('id').eq('session_id', sessionId).eq('kind', 'student_menu').limit(1)
  if (had?.length) return
  const { data: s } = await db.from('sessions').select('student_id, subject_id').eq('id', sessionId).maybeSingle()
  const [{ data: st }, { data: subject }] = await Promise.all([
    db.from('profiles').select('phone').eq('id', s?.student_id).maybeSingle(),
    s?.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const to = waNumber(st?.phone)
  if (!to) return
  const title = subject?.title ?? 'الحصة'
  await askChoices(db, { to, party: 'student', kind: 'student_menu', sessionId, body: `✅ انتهت حصة ${title}. محتاج حاجة؟\nYour session has ended — need anything?`, templateParams: [title], expiresMin: 7 * 24 * 60 })
    .catch((e) => console.error('[buttons] student menu', e))
}

/** A tutor's WhatsApp message during or right after a session: an answer to our question, or a problem report.
 *  Returns a reply to send ('' = handled, nothing to add), or null if the message isn't about a disruption. */
export async function tutorDisruptionReply(db: SupabaseClient, sessionId: string, text: string): Promise<string | null> {
  const L = await load(db, sessionId)
  if (!L) return null
  // After a normal finish, only an explicit "let me back in" / connection problem reopens it.
  if (L.s.finished_at) return wantsRejoin(text) ? rejoinRequest(db, sessionId, 'tutor', rejoinIntent(text)) : null
  const reply = readTutorReply(text, L.incident)
  if (!reply) return null
  const cfg = await disruptionCfg(db)
  const start = Date.parse(L.s.starts_at), end = start + (L.s.duration ?? 60) * MIN, now = Date.now()
  if (reply === 'finished') {
    await finishSession(db, sessionId, 'tutor')
    // Notes request once, with Upload notes / Report a problem buttons.
    const to = waNumber(L.tutor?.phone)
    if (to && await claimNotesAsk(db, sessionId)) { await notesRequest(db, sessionId, to); return '' }
    return '👍 Thank you!'
  }
  if (reply === 'wait') {
    await db.from('session_incidents').update({ step: 'waiting', due_at: new Date(now + cfg.follow_min * MIN).toISOString() }).eq('session_id', sessionId).eq('status', 'open')
    return `👍 تمام، هنستنى ${cfg.follow_min} دقايق كمان.`
  }
  // A problem: outside a live session window it's not ours to handle.
  if (!L.incident && (now < start - 15 * MIN || now > end + 30 * MIN)) return null
  // In the last NEAR_END_GRACE_MINUTES: the existing link if the meeting is open, otherwise a new one (no question).
  if (!L.incident && now >= end - cfg.near_end_grace_min * MIN) return rejoinRequest(db, sessionId, 'tutor', rejoinIntent(text) ?? 'rejoin')
  const r = await replacementLink(db, sessionId, cfg)
  return r === 'sent' ? '' : r === 'busy' ? '⏳ الرابط الجديد في الطريق.' : r === 'limit' ? 'وصلنا للحد الأقصى من الروابط البديلة لهذه الحصة — فريقنا هيتواصل معاك.' : '⚠️ معرفتش أعمل رابط جديد دلوقتي — فريقنا هيبعتلك رابط حالًا.'
}

/** A new Zoom meeting for the same booking, sent to both sides. One at a time; capped per booking. */
export async function replacementLink(db: SupabaseClient, sessionId: string, cfg: Cfg): Promise<'sent' | 'busy' | 'limit' | 'failed'> {
  const L = await load(db, sessionId)
  if (L?.s.is_trial && (L.s.trial_student_choice === 'stop' || L.s.trial_continue_paused_at)) return 'busy'
  if (!L || !hasAdminApproval(L.s)) return 'failed'
  const n = L.s.replacement_links ?? 0
  if (n >= cfg.max_links) {
    const { data } = await db.from('sessions').update({ makeup_flag: true }).eq('id', sessionId).eq('makeup_flag', false).select('id')
    await resolve(db, sessionId, 'max_links')
    if (data?.length) await notifyAdmin(db, adminText(L, 'max_links'))
    return 'limit'
  }
  // Zoom still shows both in the old meeting (resumed, or the drop isn't reported yet): never end it then.
  const p = presence(L.evs, Date.now())
  const together = p.live && p.tutorIn && p.studentIn
  const stale = new Date(Date.now() - 2 * MIN).toISOString()
  const { data: claim } = await db.from('sessions').update({ replacing_at: new Date().toISOString() }).eq('id', sessionId).eq('replacement_links', n)
    .or(`replacing_at.is.null,replacing_at.lt.${stale}`).select('id')
  if (!claim?.length) return 'busy'
  const end = Date.parse(L.s.starts_at) + (L.s.duration ?? 60) * MIN
  let link: string, meetingId: string, passcode: string | null, token: string
  let newHost: Host | null = null
  // Another booking running on the same Zoom account right now (Zoom limits meetings at once).
  const { data: running } = await db.from('session_meetings').select('session_id, sessions!inner(ref)').not('started_at', 'is', null).is('ended_at', null).neq('session_id', sessionId).limit(3)
  const clash = (running ?? []).map(x => {
    const joined = x.sessions as unknown as { ref?: number } | { ref?: number }[]
    return `S-${(Array.isArray(joined) ? joined[0] : joined)?.ref ?? '?'}`
  }).join(', ')
  try {
    await requireAdminApproval(db, sessionId)
    token = await zoomToken()
    // The old meeting is still open on its host, so the new one goes on another host that is free now.
    let current: Host | null = null
    try { // advisory: a failed capacity check keeps the old behaviour (main account)
      const h = await activeHosts(db), hosts = Array.isArray(h) ? h : []
      current = hosts.find((x) => x.id === L.s.zoom_host_id) ?? hosts[0] ?? null
      const other = hosts.find((x) => x.id !== current?.id)
      if (other) { const p = await pickZoomHost(db, sessionId, new Date().toISOString(), Math.max(20, Math.ceil((end - Date.now()) / MIN)), other.id); if (p.free && p.host && p.host.id !== current?.id) newHost = p.host }
    } catch (e) { console.error('[zoom] capacity check', e) }
    const r = await fetch(`https://api.zoom.us/v2/users/${encodeURIComponent((newHost ?? current)?.zoom_user_id ?? 'me')}/meetings`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({
      topic: meetingTopic(L.title), type: 2, start_time: new Date().toISOString(), timezone: 'UTC',
      duration: Math.max(20, Math.ceil((end - Date.now()) / MIN) + 10),
      settings: { join_before_host: true, jbh_time: 0, waiting_room: false, mute_upon_entry: true, auto_recording: 'cloud', meeting_authentication: false },
    }) })
    const m = await r.json()
    if (!m.join_url) throw new Error(`${m.code ?? r.status}: ${m.message ?? ''}`)
    link = m.join_url; meetingId = String(m.id); passcode = m.password ?? null
  } catch (e) {
    await db.from('sessions').update({ replacing_at: null }).eq('id', sessionId)
    const msg = String((e as Error).message ?? e)
    const concurrency = /concurren|simultaneous|at the same time|3161/i.test(msg)
    await notifyAdmin(db, adminText(L, concurrency ? 'link_concurrency' : 'link_failed', `\nZoom: ${msg.slice(0, 200)}${clash ? `\nAlso running on the account now: ${clash}` : ''}`))
    return 'failed'
  }
  const old = L.s.zoom_meeting_id as string | null
  const part = Math.max(1, ...L.meetings.map((m) => m.part)) + 1
  await db.from('session_meetings').insert({ meeting_id: meetingId, session_id: sessionId, part, join_url: link, passcode })
  const ids = await db.from('sessions').select('tutor_id, student_id').eq('id', sessionId).single()
  const { data: people } = await db.from('profiles').select('id, full_name, email').in('id', [ids.data?.tutor_id, ids.data?.student_id].filter(Boolean))
  const mine = await personalLinks(db, token, meetingId, sessionId, part, link, (people ?? []).find((x) => x.id === ids.data?.tutor_id) ?? null, (people ?? []).find((x) => x.id === ids.data?.student_id) ?? null).catch(() => ({ tutor: null, student: null }))
  await db.from('sessions').update({ zoom_link: mine.student ?? link, tutor_zoom_link: mine.tutor, student_join_url: mine.student ?? link, tutor_join_url: mine.tutor ?? link, zoom_meeting_id: meetingId, zoom_passcode: passcode, replacement_links: n + 1, replacing_at: null, ...(newHost ? { zoom_host_id: newHost.id } : {}) }).eq('id', sessionId)
  await resolve(db, sessionId, 'new_link')
  await logEvent(db, sessionId, 'new_link', String(part), { part, meeting_id: meetingId })
  const details = (url: string) => `${url}\nرقم الاجتماع: ${meetingId}${passcode ? `\nرمز الدخول: ${passcode}` : ''}`
  const failed: string[] = []
  for (const to of ['tutor', 'student'] as const) {
    const sent = await send(db, L, to, `🔗 رابط جديد لحصة ${L.title}${to === 'tutor' ? ` (${L.code})` : ''} — ادخل منه دلوقتي:\n${details(mine[to] ?? link)}`)
    if (!sent.id) failed.push(to)
  }
  if (failed.length) await notifyAdmin(db, `⚠️ *${L.code}* · new Zoom link could NOT be delivered on WhatsApp to the ${failed.join(' and ')}. The old meeting was left open. Please send it yourself:\n${link}${passcode ? `\nPasscode: ${passcode}` : ''}`)
  // Only now — new meeting created and both messages accepted — end the old one, unless both are still in it.
  else if (!together && old && await meetingLive(token, old).catch(() => false)) {
    if (!(await endMeeting(token, old).catch(() => false))) console.warn('[disruption] could not end old meeting', L.code)
  }
  return 'sent'
}

/** Every minute: re-check bookings that are running or just ended, and deliver multi-part recordings. */
export async function disruptionTick(db: SupabaseClient) {
  const now = Date.now()
  const { data: live } = await db.from('sessions').select('id').in('status', ['scheduled', 'completed']).is('finished_at', null)
    .lte('starts_at', new Date(now + 5 * MIN).toISOString()).gte('starts_at', new Date(now - 6 * 3600e3).toISOString())
  for (const s of live ?? []) { try { await evaluate(db, s.id, now) } catch (e) { console.error('[disruption] evaluate', s.id, e) } }
  // Finished bookings whose meeting Zoom still has open (nobody is host, so it never closes on its own).
  const { data: done } = await db.from('session_meetings').select('session_id').not('started_at', 'is', null).is('ended_at', null).gte('created_at', new Date(now - 86400e3).toISOString())
  for (const s of new Set((done ?? []).map((x) => x.session_id))) { if (!(live ?? []).some((x) => x.id === s)) try { await evaluate(db, s, now) } catch (e) { console.error('[disruption] evaluate open meeting', s, e) } }
  try { await lateRecordings(db, await disruptionCfg(db), now) } catch (e) { console.error('[disruption] late recordings', e) }
  const { data: rec } = await db.from('sessions').select('id').is('recording_wa_sent_at', null).gt('replacement_links', 0).gte('starts_at', new Date(now - 3 * 86400e3).toISOString())
  for (const s of rec ?? []) { try { await deliverRecordings(db, s.id) } catch (e) { console.error('[disruption] recordings', s.id, e) } }
}

/** Recordings of a booking with several meetings go out together, in order, once all are processed. */
export async function deliverRecordings(db: SupabaseClient, sessionId: string, now = Date.now()) {
  const { data: s } = await db.from('sessions').select('id, student_id, subject_id, starts_at, duration, recording_wa_sent_at, recording_ready_at, finished_at').eq('id', sessionId).single()
  if (!s || s.recording_wa_sent_at) return false
  const { data: meetings } = await db.from('session_meetings').select('part, started_at, ended_at, recording_url').eq('session_id', sessionId).order('part')
  const parts = recordingParts(meetings ?? [], Date.parse(s.starts_at) + (s.duration ?? 60) * MIN, now)
  if (!parts) return false
  const { data: claimed } = await db.from('sessions').update({ recording_wa_sent_at: new Date().toISOString() }).eq('id', sessionId).is('recording_wa_sent_at', null).select('id')
  if (!claimed?.length) return false
  const [{ data: st }, { data: subject }] = await Promise.all([
    db.from('profiles').select('phone, email, full_name').eq('id', s.student_id).maybeSingle(),
    s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const title = subject?.title ?? 'your'
  if (st?.email) await emailRecordings(st.email, st.full_name, title, parts).catch((e) => console.error('[recordings] email', e))
  const to = waNumber(st?.phone)
  if (!to) return false
  const list = parts.length === 1 ? parts[0].url : parts.map((p, i) => `الجزء ${i + 1}: ${p.url}`).join('\n')
  const sent = await sendSessionUpdate(db, to, 'student', `📹 تسجيل حصة ${title} جاهز${parts.length > 1 ? ` (${parts.length} أجزاء)` : ''}، ومتاح لمدة 48 ساعة.\n${list}`,
    [{ name: 'session_recording_ready', params: [title, '48 hours', parts.map((p, i) => `Part ${i + 1}: ${p.url}`).join(' · ')] }])
  if (!sent.id) await notifyAdmin(db, `⚠️ Recordings ready but WhatsApp to the student failed: ${sessionId}\n${list}`)
  return true
}

/** Ordered recordings when every meeting that ran has one (or is clearly not going to get one). */
export function recordingParts(meetings: { part: number; started_at: string | null; ended_at: string | null; recording_url: string | null }[], end: number, now: number) {
  const ran = meetings.filter((m) => m.started_at || m.recording_url)
  const waiting = meetings.some((m) =>
    (m.started_at && !m.recording_url && !(m.ended_at && now - Date.parse(m.ended_at) > 3 * 3600e3)) ||       // still processing
    (!m.started_at && !m.recording_url && now < end + 15 * MIN))                                               // a link not used yet
  if (waiting) return null
  const parts = ran.filter((m) => m.recording_url).sort((a, b) => a.part - b.part).map((m) => ({ part: m.part, url: m.recording_url! }))
  return parts.length ? parts : null
}

/** One email with every part, in order. */
async function emailRecordings(email: string, name: string | null, title: string, parts: { part: number; url: string }[]) {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) return
  const e = (x: string) => x.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
  const html = emailShell({ cmd: 'recording --ready', kicker: 'Recording ready', title: e(title),
    body: `Hi ${e((name ?? '').split(' ')[0] || 'there')}, ${parts.length > 1 ? `your session was recorded in ${parts.length} parts. Watch them in order.` : 'the recording of your session is ready.'} Available for <b style="color:#C6F432">48 hours</b>.`,
    cta: parts.map((p, i) => ({ href: e(p.url), label: parts.length > 1 ? `Part ${i + 1}` : 'Watch recording' })),
    ar: `تسجيل حصتك جاهز${parts.length > 1 ? ` على ${parts.length} أجزاء بالترتيب` : ''} ومتاح لمدة 48 ساعة.`, foot: 'also in the app under My sessions → Past.' })
  await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [email], subject: `Recording ready: ${title}`, html }) })
}

/** End every meeting of this booking that Zoom still has open. Ending (not deleting) lets Zoom process the recording.
 *  Also logs a meeting.ended on our timeline in case Zoom's event is late. */
/** The tutor never joined: cancel (reason tutor_absent → credit if paid, apology to the student), close the meeting, tell the tutor. */
export async function cancelTutorAbsent(db: SupabaseClient, sessionId: string) {
  const { data } = await db.from('sessions').update({ status: 'cancelled', cancel_reason: 'tutor_absent', lifecycle_state: 'CANCELLED' })
    .eq('id', sessionId).eq('status', 'scheduled').is('finished_at', null).select('id, tutor_id, subject_id, ref, is_test')
  const s = data?.[0]
  if (!s) return false
  await resolve(db, sessionId, 'tutor_absent_cancelled')
  await endOpenMeetings(db, sessionId, 'tutor_absent').catch((e) => console.error('[absent] end meeting', e))
  await (await import('./session-cancel.ts')).handleCancellations(db).catch((e) => console.error('[absent] cancel flow', e))
  if (s.tutor_id && !s.is_test) {
    const [{ data: t }, { data: sub }] = await Promise.all([
      db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const to = waNumber(t?.phone)
    const title = sub?.title ?? 'الحصة'
    const msg = `⚠️ حصة ${title} (S-${s.ref ?? '?'}) اتلغت لأنك ما دخلتش خلال 30 دقيقة من ميعادها، والطالب اتعوّض. لو حصل ظرف كلّم الإدارة.`
    if (to) await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch(() => {})
  }
  return true
}

export async function endOpenMeetings(db: SupabaseClient, sessionId: string, reason: string) {
  const { data: open } = await db.from('session_meetings').select('meeting_id').eq('session_id', sessionId).is('ended_at', null)
  if (!open?.length) return 0
  let token: string
  try { token = await zoomToken() } catch { return 0 }
  let n = 0
  for (const m of open) {
    if (!(await meetingLive(token, m.meeting_id).catch(() => false))) continue
    if (!(await endMeeting(token, m.meeting_id).catch(() => false))) { console.warn('[disruption] end failed', m.meeting_id); continue }
    const at = new Date().toISOString()
    await db.from('session_meetings').update({ ended_at: at }).eq('meeting_id', m.meeting_id).is('ended_at', null)
    await db.from('session_events').upsert({ dedupe_key: `meeting.ended|${m.meeting_id}|api`, session_id: sessionId, meeting_id: m.meeting_id, kind: 'meeting.ended', role: 'system', at, detail: { by: 'api', reason } }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
    n++
  }
  return n
}

/** A meeting that ran and ended, but no recording after the configured wait: one alert per meeting. */
export async function lateRecordings(db: SupabaseClient, cfg: Cfg, now = Date.now()) {
  const { data } = await db.from('session_meetings').select('meeting_id, part, session_id, ended_at').not('started_at', 'is', null).is('recording_url', null)
    .is('recording_alerted_at', null).lt('ended_at', new Date(now - cfg.recording_wait_min * MIN).toISOString()).gt('ended_at', new Date(now - 3 * 86400e3).toISOString())
  for (const m of data ?? []) {
    const { data: claimed } = await db.from('session_meetings').update({ recording_alerted_at: new Date().toISOString() }).eq('meeting_id', m.meeting_id).is('recording_alerted_at', null).select('meeting_id')
    if (!claimed?.length) continue
    const L = await load(db, m.session_id)
    if (L) await notifyAdmin(db, adminText(L, 'recording_late', `\nMeeting ${m.meeting_id} (part ${m.part}) ended ${Math.round((now - Date.parse(m.ended_at)) / MIN)} min ago.`))
  }
}

/** Before sessions start: meetings still open on the Zoom account. Ends those whose booking is confirmed finished
 *  and empty; alerts once about anything else that could block (Zoom limits meetings running at once). */
export async function clearStaleMeetings(db: SupabaseClient, now = Date.now()) {
  let token: string
  try { token = await zoomToken() } catch { return }
  const r = await fetch('https://api.zoom.us/v2/users/me/meetings?type=live&page_size=30', { headers: { Authorization: `Bearer ${token}` } })
  if (!r.ok) {
    const d = await r.json().catch(() => ({}))
    await db.from('assistant_state').upsert({ key: 'zoom_live_check', value: `${r.status} ${d.message ?? ''}`.slice(0, 300), updated_at: new Date().toISOString() })
    return
  }
  const live = ((await r.json()).meetings ?? []) as { id: number; topic?: string }[]
  for (const z of live) {
    const id = String(z.id)
    const { data: m } = await db.from('session_meetings').select('session_id, part').eq('meeting_id', id).maybeSingle()
    const L = m ? await load(db, m.session_id) : null
    const p = L ? presence(L.evs, now) : null
    const end = L ? Date.parse(L.s.starts_at) + (L.s.duration ?? 60) * MIN : 0
    if (L?.s.finished_at && p && !p.tutorIn && !p.studentIn) { await endOpenMeetings(db, L.s.id, 'stale_before_next'); continue }
    if (L && now < end + 15 * MIN) continue                                      // its own session is still on
    const key = `zoom_stale_${id}`
    const { data: seen } = await db.from('assistant_state').select('key').eq('key', key).maybeSingle()
    if (seen) continue
    await db.from('assistant_state').upsert({ key, value: new Date().toISOString(), updated_at: new Date().toISOString() })
    await notifyAdmin(db, `⚠️ A Zoom meeting is still open on the account and could block the next session: ${L ? `*${L.code}* (${L.title}${L.s.finished_at ? ', finished but someone is still inside' : ', not marked finished'})` : `meeting ${id} — not one of ours`}.\nI did not end it. End it in Zoom if it's no longer needed.`)
  }
}

/** Closed without the tutor confirming: not a normal finish. No notes request; the admin chooses in the CRM. */
async function closeForReview(db: SupabaseClient, L: NonNullable<Loaded>, reason: string, now: number) {
  const attended = presence(L.evs, now).attendedSeconds
  const { data } = await db.from('sessions').update({ finished_at: new Date(now).toISOString(), status: 'needs_review', review_reason: reason, attended_seconds: attended })
    .eq('id', L.s.id).is('finished_at', null).select('id')
  if (!data?.length) return
  await resolve(db, L.s.id, 'needs_review')
  await logEvent(db, L.s.id, 'finished', 'needs_review', { reason, attended_seconds: attended })
  await notifyAdmin(db, adminText(L, 'needs_review', `\nReason: ${reason.replace(/_/g, ' ')} · attended together ${Math.round(attended / 60)} of ${L.s.duration} min.`))
  await askAdmin(db, 'admin_review', `${L.code} needs your review — choose:`, L.s.id, [L.code, `${reason.replace(/_/g, ' ')}, attended ${Math.round(attended / 60)} of ${L.s.duration} min`]).catch((e) => console.error('[buttons] review', e))
}

/** The admin's decision on a "needs review" session. "finished" starts the normal notes flow. */
export async function reviewSession(db: SupabaseClient, sessionId: string, choice: 'makeup' | 'finished' | 'cancelled') {
  const status = choice === 'cancelled' ? 'cancelled' : 'completed'
  const { data } = await db.from('sessions').update({ status, review_choice: choice, reviewed_at: new Date().toISOString(), ...(choice === 'makeup' ? { makeup_flag: true } : {}) })
    .eq('id', sessionId).eq('status', 'needs_review').select('id, tutor_id, subject_id')
  if (!data?.length) return { ok: false, error: 'not_awaiting_review' }
  if (choice === 'finished' && data[0].tutor_id && await claimNotesAsk(db, sessionId)) {
    const [{ data: t }, { data: subject }] = await Promise.all([
      db.from('profiles').select('phone').eq('id', data[0].tutor_id).maybeSingle(),
      data[0].subject_id ? db.from('subjects').select('title').eq('id', data[0].subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const to = waNumber(t?.phone)
    if (to) await notesRequest(db, sessionId, to, subject?.title ?? 'tutoring')
  }
  if (choice === 'finished') await studentMenu(db, sessionId)
  await logEvent(db, sessionId, 'review', choice, { choice })
  return { ok: true }
}

/** The notes request goes out once per booking, however the session ends (or ends again after a rejoin). */
export async function claimNotesAsk(db: SupabaseClient, sessionId: string) {
  const { data } = await db.from('sessions').update({ notes_asked_at: new Date().toISOString() }).eq('id', sessionId).is('notes_asked_at', null).select('id')
  return Boolean(data?.length)
}

const REJOIN_REPLY = { busy: '⏳ الرابط الجديد في الطريق.', limit: 'وصلنا للحد الأقصى من الروابط البديلة لهذه الحصة — فريقنا هيتواصل معاك.', failed: '⚠️ معرفتش أعمل رابط جديد دلوقتي — فريقنا هيبعتلك رابط حالًا.' }

/** Tutor or student asks to get back in (near the end, or after a normal finish).
 *  Meeting still open → their own existing link. Ended → a new meeting for both (limit applies), and the
 *  session counts as running again until it finishes again; the notes request is never sent twice. */
export async function rejoinRequest(db: SupabaseClient, sessionId: string, who: 'tutor' | 'student', intent: 'rejoin' | 'link' | 'materials' | null = 'rejoin'): Promise<string | null> {
  if (intent === 'materials' || intent === null) return null
  const L = await load(db, sessionId)
  if (!L || !hasAdminApproval(L.s) || !['scheduled', 'completed'].includes(L.s.status)) return null
  if (L.s.is_trial && (L.s.trial_student_choice === 'stop' || L.s.trial_continue_paused_at)) return 'Please wait for the team before continuing this session.'
  const end = Date.parse(L.s.starts_at) + (L.s.duration ?? 60) * MIN, now = Date.now()
  // Only within REJOIN_WINDOW after the scheduled end; later it's an ordinary message for the receptionist.
  if (now < Date.parse(L.s.starts_at) - 15 * MIN || now > end + (await disruptionCfg(db)).rejoin_window_min * MIN) return null
  // "Send me the link" after the session: the recording, or back in? Ask, do nothing yet.
  if (intent === 'link' && L.s.finished_at) return messageText('which_link', who, { title: L.title, code: L.code, link: null })
  await logEvent(db, sessionId, 'rejoin', `${who}|${Math.floor(now / MIN)}`, { who })
  if (presence(L.evs, now).live) {
    const sent = await tell(db, L, who, 'rejoin_link')
    return sent.id ? '' : null
  }
  if (L.s.finished_at) await db.from('sessions').update({ finished_at: null, status: 'scheduled' }).eq('id', sessionId).eq('status', 'completed')
  const r = await replacementLink(db, sessionId, await disruptionCfg(db))
  return r === 'sent' ? '' : REJOIN_REPLY[r]
}

/** A student's WhatsApp message asking to get back into today's session (either line). Returns true if handled. */
export async function studentRejoin(db: SupabaseClient, number: string, text: string) {
  if (!wantsRejoin(text)) return false
  const d = number.replace(/\D/g, '')
  const { data: people } = await db.from('profiles').select('id, phone').eq('role', 'student').not('phone', 'is', null)
  const me = (people ?? []).filter((p) => { const x = String(p.phone).replace(/\D/g, '').replace(/^0+/, ''); return x === d || (x.length >= 9 && d.endsWith(x)) })
  if (me.length !== 1) return false
  const now = Date.now()
  const { data: list } = await db.from('sessions').select('id, starts_at, duration').eq('student_id', me[0].id).in('status', ['scheduled', 'completed'])
    .gte('starts_at', new Date(now - 6 * 3600e3).toISOString()).lte('starts_at', new Date(now + 15 * MIN).toISOString()).order('starts_at', { ascending: false }).limit(3)
  const window = (await disruptionCfg(db)).rejoin_window_min
  const s = (list ?? []).find((x) => now <= Date.parse(x.starts_at) + (x.duration ?? 60) * MIN + window * MIN)
  if (!s) return false
  const reply = await rejoinRequest(db, s.id, 'student', rejoinIntent(text))
  if (reply === null) return false
  if (reply) {
    const L = await load(db, s.id)
    if (L) await send(db, L, 'student', reply)
  }
  return true
}
