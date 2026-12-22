// Pure rules for session disruptions: from the Zoom timeline + the open incident, what happens next.
// No database or network here, so tests and the dry-run replay use exactly the live rules.

export type Cfg = { near_end_grace_min: number; gone_min: number; no_show_min: number; reply_wait_min: number; follow_min: number; max_links: number; overrun_alert_min: number; alone_close_min: number; recording_wait_min: number; rejoin_window_min: number; absent_cancel_min: number }
export const DEFAULT_CFG: Cfg = { near_end_grace_min: 10, gone_min: 3, no_show_min: 10, reply_wait_min: 5, follow_min: 5, max_links: 2, overrun_alert_min: 30, alone_close_min: 15, recording_wait_min: 180, rejoin_window_min: 30, absent_cancel_min: 30 }
export const cfgFrom = (raw: string | null | undefined): Cfg => {
  try { return { ...DEFAULT_CFG, ...JSON.parse(raw ?? '{}') } } catch { return DEFAULT_CFG }
}

export type Role = 'tutor' | 'student' | 'other'
export type Ev = { kind: 'meeting.started' | 'meeting.ended' | 'joined' | 'left'; meeting_id: string; at: number; role?: Role; participant?: string }
export type Kind = 'early_end' | 'tutor_gone' | 'student_gone' | 'no_show' | 'near_end' | 'unidentified' | 'student_report'
export type Incident = { kind: Kind; step: string; who?: string | null; due_at: number | null; admin_alerted: boolean }
export type State = { start: number; end: number; finished: boolean; events: Ev[]; incident: Incident | null; tracking: boolean; awaiting_new?: number | null; overrun_alerted?: boolean }

export type Action =
  | { do: 'finish'; reason: string }
  | { do: 'open'; kind: Kind; step: string; who?: string; due_min: number | null }
  | { do: 'step'; kind?: Kind; step: string; due_min: number | null }
  | { do: 'resolve'; resolution: string }
  | { do: 'message'; to: 'tutor' | 'student'; what: Msg }
  | { do: 'alert_admin'; what: string }
  | { do: 'end_meeting'; reason: string }          // through the Zoom API: nobody is host, so nobody inside can end it
  | { do: 'overrun_alert' }
  | { do: 'review'; reason: string }                 // closed without the tutor confirming: the admin decides
  | { do: 'cancel_absent' }                          // the tutor never came: cancel (credit if paid), student and tutor told
export type Msg = 'ask_problem' | 'ask_reconnecting' | 'student_tutor_reconnecting' | 'student_rejoin' | 'tutor_student_left' | 'ask_student_choice'
  | 'remind_join' | 'student_checking' | 'rejoin_link' | 'which_link' | 'session_over' | 'ask_tutor_absent'

const MIN = 60000

/** Who is in the meeting now, from events sorted by when they happened (so arrival order doesn't matter). */
export function presence(events: Ev[], now: number) {
  const sorted = [...events].sort((a, b) => a.at - b.at || order(a) - order(b))
  const inRoom: Record<'tutor' | 'student', Set<string>> = { tutor: new Set(), student: new Set() }
  const goneSince: Record<'tutor' | 'student', number | null> = { tutor: null, student: null }
  const ever = { tutor: false, student: false }
  const meetings = new Map<string, { started: number | null; ended: number | null }>()
  let both = 0, bothSince: number | null = null
  const tick = (t: number) => {
    const together = inRoom.tutor.size > 0 && inRoom.student.size > 0
    if (together && bothSince === null) bothSince = t
    if (!together && bothSince !== null) { both += t - bothSince; bothSince = null }
  }
  for (const e of sorted) {
    const m = meetings.get(e.meeting_id) ?? { started: null, ended: null }
    if (e.kind === 'meeting.started') m.started = m.started === null ? e.at : Math.min(m.started, e.at)
    if (e.kind === 'meeting.ended') {
      m.ended = Math.max(m.ended ?? 0, e.at)
      if (m.started === null) m.started = e.at
      // Everyone in that meeting has left with it.
      for (const r of ['tutor', 'student'] as const) for (const p of [...inRoom[r]]) if (p.startsWith(`${e.meeting_id}|`)) { inRoom[r].delete(p); if (!inRoom[r].size) goneSince[r] = e.at }
    }
    meetings.set(e.meeting_id, m)
    if ((e.kind === 'joined' || e.kind === 'left') && (e.role === 'tutor' || e.role === 'student')) {
      const key = `${e.meeting_id}|${e.participant ?? e.role}`
      if (e.kind === 'joined') {
        // A join after its meeting ended is a late duplicate; ignore it.
        if (m.ended !== null && e.at >= m.ended) continue
        if (m.started === null) { m.started = e.at; meetings.set(e.meeting_id, m) }
        inRoom[e.role].add(key); ever[e.role] = true; goneSince[e.role] = null
      } else if (inRoom[e.role].delete(key) && !inRoom[e.role].size) goneSince[e.role] = e.at
    }
    tick(e.at)
  }
  tick(now)
  const attended = both + (bothSince !== null ? now - bothSince : 0)
  const list = [...meetings.values()]
  const live = list.some((m) => m.started !== null && m.ended === null)
  const lastEnd = list.length && !live ? Math.max(...list.map((m) => m.ended ?? 0)) : null
  return { tutorIn: inRoom.tutor.size > 0, studentIn: inRoom.student.size > 0, goneSince, ever, live, lastEnd, meetings: list.length, attendedSeconds: Math.round(attended / 1000) }
}
const order = (e: Ev) => ({ 'meeting.started': 0, joined: 1, left: 2, 'meeting.ended': 3 }[e.kind])

const ask = (): Action[] => [{ do: 'message', to: 'tutor', what: 'ask_problem' }]

/** The next actions for one booking. Called on every Zoom event and every minute by the scheduler. */
export function decide(s: State, now: number, c: Cfg = DEFAULT_CFG): Action[] {
  const p = presence(s.events, now)
  const inc = s.incident
  const ended = p.meetings > 0 && !p.live
  const together = p.live && p.tutorIn && p.studentIn
  const gone = (r: 'tutor' | 'student') => p.goneSince[r] !== null && now - p.goneSince[r]! >= c.gone_min * MIN
  const due = inc?.due_at != null && now >= inc.due_at
  // With no host, a meeting doesn't end when people leave: we end it. "Empty" = everyone who came has been gone 3 min.
  const empty = p.live && !p.tutorIn && !p.studentIn && (p.ever.tutor || p.ever.student)
    && (!p.ever.tutor || gone('tutor')) && (!p.ever.student || gone('student'))
  const afterEnd = now >= s.end - c.near_end_grace_min * MIN

  // The student reported a problem: nothing else moves until the admin resolves it (or the class is finished).
  if (inc?.kind === 'student_report' && !s.finished) return []
  if (s.finished) {
    const out: Action[] = inc ? [{ do: 'resolve', resolution: 'finished' }] : []
    if (empty) return [...out, { do: 'end_meeting', reason: 'finished_and_empty' }]
    // Finished normally but one person stays on alone well past the end: tell them, close it.
    if (p.live && !together && (p.tutorIn || p.studentIn) && now >= s.end + c.alone_close_min * MIN)
      return [...out, { do: 'message', to: p.tutorIn ? 'tutor' : 'student', what: 'session_over' }, { do: 'end_meeting', reason: 'alone_after_finish' }]
    return out
  }
  // Never end while both are inside, even past the end: one alert if it runs well over.
  if (together && now >= s.end + c.overrun_alert_min * MIN && !s.overrun_alerted) return [{ do: 'overrun_alert' }]
  // Both left near/after the scheduled end: a normal finish, then the meeting is closed.
  // Both left near/after the end: a normal finish — unless a disruption was never answered.
  const disrupted = inc && ['early_end', 'near_end', 'tutor_gone', 'student_gone'].includes(inc.kind)
  if (empty && afterEnd) return disrupted
    ? [{ do: 'end_meeting', reason: 'empty_after_end' }, { do: 'review', reason: `${inc!.kind}_unanswered` }]
    : [{ do: 'end_meeting', reason: 'empty_after_end' }, { do: 'finish', reason: 'on_time' }]
  // One person left alone long after the end (e.g. tutor gone, student waiting): tell them, close, finish.
  if (p.live && !together && (p.tutorIn || p.studentIn) && now >= s.end + c.alone_close_min * MIN) {
    const inside = p.tutorIn ? 'tutor' : 'student'
    return [{ do: 'message', to: inside, what: 'session_over' }, { do: 'end_meeting', reason: `alone_${inside}` }, { do: 'review', reason: inside === 'student' ? 'tutor_never_returned' : 'student_never_returned' }]
  }

  if (inc) {
    switch (inc.kind) {
      case 'tutor_gone':
        if (p.tutorIn) return [{ do: 'resolve', resolution: 'tutor_back' }]
        if (ended || due) return [{ do: 'step', kind: 'early_end', step: 'asked', due_min: c.reply_wait_min }, ...ask()]
        return []
      case 'student_gone':
        if (p.studentIn) return [{ do: 'resolve', resolution: 'student_back' }]
        if (ended && inc.step === 'waiting') return [{ do: 'step', kind: 'early_end', step: 'asked', due_min: c.reply_wait_min }, ...ask()]
        if (due && inc.step === 'waiting') return [{ do: 'step', step: 'choice', due_min: c.reply_wait_min }, { do: 'message', to: 'tutor', what: 'ask_student_choice' }]
        if (due && inc.step === 'choice') return [{ do: 'step', step: 'escalated', due_min: null }, { do: 'alert_admin', what: 'student_gone_no_reply' }]
        return []
      case 'no_show':
        if (inc.step.startsWith('relink')) {
          if (p.live) return [{ do: 'resolve', resolution: 'joined' }]
          if (due && inc.step === 'relink_reminded') return [{ do: 'step', step: 'relink_alerted', due_min: null }, { do: 'alert_admin', what: 'new_link_unused' }]
          return []
        }
        if (p.ever.tutor && p.ever.student) return [{ do: 'resolve', resolution: 'joined' }]
        // The student is there and the tutor isn't: the student chooses (wait / cancel); no tutor by start + absent_cancel_min → cancelled with a credit.
        if (due && inc.step === 'reminded' && inc.who === 'tutor') return [{ do: 'step', step: 'alerted', due_min: Math.max(1, Math.ceil((s.start + c.absent_cancel_min * MIN - now) / MIN)) },
          { do: 'alert_admin', what: 'no_show_tutor' }, { do: 'message', to: 'student', what: 'ask_tutor_absent' }]
        if (due && inc.step === 'reminded') return [{ do: 'step', step: 'alerted', due_min: null }, { do: 'alert_admin', what: `no_show_${inc.who}` }]
        if (due && inc.who === 'tutor' && (inc.step === 'alerted' || inc.step === 'student_waiting')) return [{ do: 'step', step: 'absent_cancelled', due_min: null }, { do: 'cancel_absent' }]
        return []
      case 'unidentified':
        // Presence can't be trusted, but a meeting that ends is still a meeting-level fact.
        if (ended) return p.lastEnd! >= s.end - c.near_end_grace_min * MIN ? [{ do: 'finish', reason: 'on_time' }]
          : [{ do: 'step', kind: 'early_end', step: 'asked', due_min: c.reply_wait_min }, ...ask()]
        return []
      case 'early_end':
      case 'near_end':
        if (together) return [{ do: 'resolve', resolution: 'resumed' }]
        if (due && inc.step === 'asked') return [{ do: 'step', step: 'escalated', due_min: null }, { do: 'alert_admin', what: `${inc.kind}_no_reply` }, { do: 'message', to: 'student', what: 'student_checking' }]
        return []
    }
  }

  // No incident open. A replacement link was sent: wait for people to use it, then remind once.
  if (s.awaiting_new != null && !p.live) {
    if (now - s.awaiting_new >= c.follow_min * MIN) return [{ do: 'open', kind: 'no_show', step: 'relink_reminded', who: 'both', due_min: c.follow_min }, { do: 'message', to: 'tutor', what: 'remind_join' }, { do: 'message', to: 'student', what: 'remind_join' }]
    return []
  }
  if (ended) {
    // The meeting closed before the class even started (someone testing the link): nothing to ask about yet.
    if (p.lastEnd! < s.start && !p.ever.tutor && !p.ever.student) return []
    if (p.lastEnd! >= s.end - c.near_end_grace_min * MIN) return [{ do: 'finish', reason: 'on_time' }]
    return [{ do: 'open', kind: 'early_end', step: 'asked', due_min: c.reply_wait_min }, ...ask()]
  }
  // Without Zoom participant events we can't see anyone, so never call it a no-show.
  if (!s.tracking || now < s.start) return []
  // Someone joined whom we can't tell apart: no no-show or drop messages from this data, one admin alert instead.
  const unknown = s.events.some((e) => e.kind === 'joined' && e.role === 'other')
  const wouldAct = (now >= s.start + c.no_show_min * MIN && now < s.end && (!p.ever.tutor || !p.ever.student))
    || (p.live && ((p.ever.tutor && !p.tutorIn && gone('tutor')) || (p.ever.student && !p.studentIn && gone('student'))))
  if (unknown && wouldAct) return [{ do: 'open', kind: 'unidentified', step: 'alerted', due_min: null }, { do: 'alert_admin', what: 'unidentified' }]
  if (now >= s.start + c.no_show_min * MIN && now < s.end && (!p.ever.tutor || !p.ever.student)) {
    const who = !p.ever.tutor && !p.ever.student ? 'both' : !p.ever.tutor ? 'tutor' : 'student'
    const remind: Action[] = who === 'both' ? [{ do: 'message', to: 'tutor', what: 'remind_join' }, { do: 'message', to: 'student', what: 'remind_join' }] : [{ do: 'message', to: who, what: 'remind_join' }]
    return [{ do: 'open', kind: 'no_show', step: 'reminded', who, due_min: c.follow_min }, ...remind]
  }
  if (!p.live) return []
  if (p.ever.tutor && p.ever.student && !p.tutorIn && !p.studentIn && gone('tutor') && gone('student'))
    return [{ do: 'open', kind: 'early_end', step: 'asked', due_min: c.reply_wait_min }, ...ask()]
  // Someone leaving in the last NEAR_END_GRACE_MINUTES (or later) is a normal finish: no question, no link.
  const leftLate = (r: 'tutor' | 'student') => p.ever[r] && !(r === 'tutor' ? p.tutorIn : p.studentIn) && gone(r) && p.goneSince[r]! >= s.end - c.near_end_grace_min * MIN
  if (leftLate('tutor') || leftLate('student')) return [{ do: 'finish', reason: 'left_near_end' }]
  if (!p.tutorIn && p.studentIn && p.ever.tutor && gone('tutor'))
    return [{ do: 'open', kind: 'tutor_gone', step: 'waiting', due_min: c.follow_min }, { do: 'message', to: 'tutor', what: 'ask_reconnecting' }, { do: 'message', to: 'student', what: 'student_tutor_reconnecting' }]
  if (p.tutorIn && !p.studentIn && p.ever.student && gone('student'))
    return [{ do: 'open', kind: 'student_gone', step: 'waiting', due_min: c.follow_min }, { do: 'message', to: 'student', what: 'student_rejoin' }, { do: 'message', to: 'tutor', what: 'tutor_student_left' }]
  return []
}

/** The tutor's answer to our question, or an unprompted problem report. */
export type Reply = 'problem' | 'finished' | 'wait' | null
export function readTutorReply(text: string, incident: Incident | null): Reply {
  const t = text.trim().toLowerCase()
  const n = t.match(/^[1-3١-٣](?![0-9٠-٩])/)?.[0]?.replace(/[١-٣]/, (d) => String('١٢٣'.indexOf(d) + 1))
  if (incident?.kind === 'student_gone' && incident.step === 'choice') {
    if (n === '1' || /استن|انتظر|wait/.test(t)) return 'wait'
    if (n === '2' || PROBLEM.test(t)) return 'problem'
    if (n === '3' || DONE.test(t)) return 'finished'
    return null
  }
  if (incident && ['early_end', 'near_end', 'tutor_gone'].includes(incident.kind)) {
    if (n === '1' || PROBLEM.test(t) || /راجع|reconnect|coming back|ثواني|لحظة/.test(t)) return 'problem'
    if (n === '2' || DONE.test(t)) return 'finished'
    return null
  }
  return PROBLEM.test(t) ? 'problem' : null
}
const PROBLEM = /مشكل|النت (?:فصل|وقع|قطع|ضعيف)|(?:ات)?فصلت|اتفصل|الانترنت|الإنترنت|رابط جديد|لينك جديد|انقطع|زوم (?:وقع|قفل)|problem|issue|disconnect|dropped|new link|crash|kicked/
const DONE = /خلص|نهيت|انتهت|انتهي|انتهى|finished|done|ended|over/

/** Match a Zoom display name to the booking's tutor or student. */
export function roleOf(name: string | null | undefined, email: string | null | undefined, tutor: { name?: string | null; email?: string | null }, student: { name?: string | null; email?: string | null }): Role {
  const e = (email ?? '').toLowerCase()
  if (e && tutor.email && e === tutor.email.toLowerCase()) return 'tutor'
  if (e && student.email && e === student.email.toLowerCase()) return 'student'
  const words = (s: string | null | undefined) => new Set(norm(s).split(' ').filter((w) => w.length > 1))
  const n = words(name)
  if (!n.size) return 'other'
  const score = (who: string | null | undefined) => [...words(who)].filter((w) => n.has(w)).length
  const t = score(tutor.name), st = score(student.name)
  return t > st ? 'tutor' : st > t ? 'student' : 'other'
}
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ًͯ-ٟ]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()

/** One Zoom delivery → our event (null if not one we track). The key makes resends harmless. */
export function fromZoom(evt: any): (Ev & { key: string; name: string | null; email: string | null; registrant: string | null }) | null {
  const o = evt?.payload?.object ?? {}
  const p = o.participant ?? {}
  const kind = ({ 'meeting.started': 'meeting.started', 'meeting.ended': 'meeting.ended', 'meeting.participant_joined': 'joined', 'meeting.participant_left': 'left' } as const)[evt?.event as string]
  if (!kind || !o.id) return null
  const at = Date.parse(kind === 'joined' ? p.join_time : kind === 'left' ? p.leave_time : kind === 'meeting.started' ? o.start_time : o.end_time) || Number(evt.event_ts) || Date.now()
  const who = p.participant_uuid ?? p.user_id ?? p.id ?? p.user_name ?? ''
  return { kind, meeting_id: String(o.id), at, participant: who ? String(who) : undefined, name: p.user_name ?? null, email: p.email ?? null, registrant: p.registrant_id ?? p.customer_key ?? null,
    key: `${kind}|${o.uuid ?? o.id}|${who}|${new Date(at).toISOString()}` }
}

/** What each side reads. Tutor-facing text never names the academy; nobody gets the other side's number. */
export function messageText(what: Msg, to: 'tutor' | 'student', i: { title: string; code: string; link: string | null }) {
  const link = i.link ? `\n${i.link}` : ''
  switch (what) {
    case 'ask_problem': return `⚠️ حصة ${i.title} (${i.code}) انتهت قبل موعدها.\nهل حصلت مشكلة؟\n1️⃣ مشكلة — ابعتلي رابط جديد\n2️⃣ الحصة خلصت\nرد برقم 1 أو 2.`
    case 'ask_reconnecting': return `يبدو إنك خرجت من حصة ${i.title} (${i.code}) والطالب لسه موجود. هترجع؟ نفس الرابط:${link}\nلو في مشكلة رد بـ 1 وهبعتلك رابط جديد، أو 2 لو الحصة خلصت.`
    case 'student_tutor_reconnecting': return `المدرّس بيعيد الاتصال بحصة ${i.title}، خليك في الاجتماع من فضلك 🙏`
    case 'student_rejoin': return `يبدو إنك خرجت من حصة ${i.title}. ادخل تاني من نفس الرابط:${link}`
    case 'tutor_student_left': return `الطالب خرج من حصة ${i.title} (${i.code})، بعتناله الرابط عشان يرجع. خليك في الاجتماع من فضلك.`
    case 'ask_student_choice': return `الطالب لسه مارجعش لحصة ${i.title} (${i.code}). تحب:\n1️⃣ تستنى شوية\n2️⃣ رابط جديد\n3️⃣ ننهي الحصة\nرد برقم.`
    case 'ask_tutor_absent': return `😔 آسفين، المدرّس لسه ما دخلش حصة ${i.title}. بنكلّمه دلوقتي. تحب تستنى شوية ولا نلغي الحصة؟ لو ما دخلش خلال ربع ساعة هنلغيها تلقائي ومش هتخسر حاجة.\n1️⃣ هستنى\n2️⃣ إلغاء الحصة\nرد برقم.`
    case 'remind_join': return `⏰ حصة ${i.title}${to === 'tutor' ? ` (${i.code})` : ''} بدأت ولسه ماانضمّتش. الرابط:${link}`
    case 'student_checking': return `حصل انقطاع في حصة ${i.title}، بنتابع مع المدرّس وهنرجعلك في أقرب وقت 🙏`
    case 'session_over': return to === 'student' ? `انتهت حصة ${i.title}. هيوصلك التسجيل والملاحظات قريبًا 🙏` : `حصة ${i.title} (${i.code}) انتهت وتم إغلاق الاجتماع. ابعت الملاحظات هنا لو عندك.`
    case 'which_link': return `تقصد رابط تسجيل حصة ${i.title}، ولا عايز ترجع للحصة نفسها؟ اكتب «التسجيل» أو «ادخل تاني».`
    case 'rejoin_link': return `🔗 رابط حصة ${i.title} — ادخل منه دلوقتي:${link}`
  }
}

/** Admin alert: booking code, what happened, what was done. */
export const ADMIN_TEXT: Record<string, [string, string]> = {
  early_end_no_reply: ['The meeting ended early and the tutor did not answer within the wait time.', 'Told the student we are checking.'],
  near_end_no_reply: ['The tutor reported a problem near the end and did not choose within the wait time.', 'Told the student we are checking.'],
  student_gone_no_reply: ['The student left and did not come back; the tutor did not choose what to do.', 'Rejoin link sent to the student.'],
  no_show_tutor: ['The tutor has not joined (the student is there).', 'Reminded the tutor with the link and asked the student: wait, or cancel. If the tutor is still not in 30 min after the start, the class is cancelled automatically (credit if paid).'],
  no_show_student: ['The student has not joined.', 'Reminded the student with the link. Session is NOT marked finished.'],
  no_show_both: ['Neither the tutor nor the student has joined.', 'Reminded both with the link. Session is NOT marked finished.'],
  new_link_unused: ['A replacement link was sent but nobody has joined it.', 'Reminded both with the new link.'],
  max_links: ['The session was disrupted again after the maximum number of replacement links.', 'Stopped sending links. Flagged for possible make-up time.'],
  overrun: ['Both are still in the meeting well past the scheduled end.', 'Nothing ended — the meeting stays open while both are inside.'],
  needs_review: ['Closed automatically after a disruption — the tutor never confirmed it finished.', 'Meeting ended. No notes request sent. Open the booking in the CRM and choose: make-up session, treat as finished, or cancel.'],
  recording_late: ['A meeting ended but its recording has not arrived.', 'Please check Zoom → Recordings.'],
  link_failed: ['A replacement link was needed but Zoom could not create it.', 'Nothing sent — please send a link manually.'],
  link_concurrency: ['A replacement link was needed but Zoom refused: too many meetings running on the account at once.', 'Nothing sent — please send a link manually (or end another meeting).'],
  unidentified: ['Someone joined Zoom whom I could not match to the tutor or the student, so I cannot tell who is in the meeting.', 'No no-show or drop messages sent. Please check the meeting.'],
}

/** "Let me back in" / "the link doesn't work" / a connection problem — Arabic or English. Plain "problem" alone is not enough
 *  (students and tutors say that about the material), so it must come with Zoom, the link or the connection. */
export function wantsRejoin(text: string) {
  return rejoinIntent(text) !== null && rejoinIntent(text) !== 'materials'
}

/** rejoin = get back into the meeting; link = "send me the link" with nothing else (could mean the recording);
 *  materials = about the recording / notes / files — the receptionist's job, never a new meeting. */
export function rejoinIntent(text: string): 'rejoin' | 'link' | 'materials' | null {
  const t = text.trim().toLowerCase()
  if (/تسجيل|التسجيل|الريكورد|ملاحظات|الملاحظات|النوتس|نوتس|الملفات|ملفات|الملف|recording|record|notes|files?\b|slides|سلايد/.test(t)) return 'materials'
  const bareLink = /^(?:(?:ممكن|لو سمحت|please|pls)\s*)?(?:ابعت|ارسل|أرسل|ابعث|send)(?:لي|لى|ني)?\s*(?:me\s*)?(?:ال|the\s*)?(?:رابط|لينك|link)\s*(?:please|pls|plz|لو سمحت|من فضلك)?[\s.!?؟🙏]*$/.test(t)
  if (bareLink) return 'link'
  if (/rejoin|re-join|join again|let me (?:back )?in|can'?t (?:join|enter|get in)|send (?:me )?(?:the )?link|new link|link (?:is ?n[o']t|doesn'?t|not) work|ادخل تاني|أدخل تاني|اخش تاني|ادخل مرة|رجعني|دخلني|(?:ابعت|ارسل|أرسل|ابعث)(?:لي|لى)? (?:ال)?(?:رابط|لينك)|رابط جديد|لينك جديد|(?:ال)?(?:رابط|لينك) (?:مش|ما|مو) ?(?:شغال|يشتغل|بيفتح|يفتح)|مش عارف ا?دخل|ما ?اقدر ا?دخل|ما ?أقدر أ?دخل|ابغى ادخل|ابي ادخل|عايز ادخل|النت (?:فصل|وقع|قطع)|انقطع (?:الاتصال|النت)|طردني|طلعني من|disconnected|got kicked|dropped (?:out|off)/.test(t)) return 'rejoin'
  return /مشكل|problem|issue/.test(t) && /زوم|zoom|رابط|لينك|link|النت|انترنت|إنترنت|internet|connection|اتصال|الصوت|audio|الكاميرا|camera/.test(t) ? 'rejoin' : null
}
