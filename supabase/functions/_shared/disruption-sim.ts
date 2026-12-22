// In-memory run of the disruption rules: used by the tests and the dry-run replay. Sends nothing.
import { FINISHED } from './session-notes.ts'
import { decide, messageText, presence, rejoinIntent, wantsRejoin, readTutorReply, DEFAULT_CFG, type Action, type Cfg, type Ev, type Incident } from './disruption-core.ts'

export type Sent = { at: number; line: string }
export class Sim {
  events: Ev[] = []
  incident: Incident | null = null
  finished = false
  links = 0
  makeup = false
  awaiting: number | null = null
  overrun = false
  notesAsked = false
  review: string | null = null
  ended: string[] = []
  out: Sent[] = []
  constructor(public start: number, public end: number, public cfg: Cfg = DEFAULT_CFG, public tracking = true) {}

  /** Same as a Zoom delivery: duplicates (same key) are ignored, order doesn't matter. */
  private seen = new Set<string>()
  zoom(e: Ev, now = e.at) {
    const key = `${e.kind}|${e.meeting_id}|${e.participant ?? e.role ?? ''}|${e.at}`
    if (!this.seen.has(key)) { this.seen.add(key); this.events.push(e) }
    if (this.awaiting && e.meeting_id.startsWith('new') && (e.kind === 'joined' || e.kind === 'meeting.started')) this.awaiting = null
    return this.tick(now)
  }

  tick(now: number) {
    const actions = decide({ start: this.start, end: this.end, finished: this.finished, events: this.events, incident: this.incident, tracking: this.tracking, awaiting_new: this.awaiting, overrun_alerted: this.overrun }, now, this.cfg)
    this.apply(actions, now)
    return actions
  }

  /** The tutor's WhatsApp reply (mirrors tutorDisruptionReply). */
  tutorSays(text: string, now: number) {
    if (this.finished) return wantsRejoin(text) ? this.rejoin('tutor', now, rejoinIntent(text)) : FINISHED.test(text.trim()) ? 'already' : null
    const r = readTutorReply(text, this.incident)
    // The webhook sends a plain "finished" with no incident to the notes path, which also finishes.
    if (!r && FINISHED.test(text.trim())) return this.finish('tutor', now)
    if (r === 'finished') return this.finish('tutor', now)
    if (r === 'wait') { this.incident = { ...this.incident!, step: 'waiting', due_at: now + this.cfg.follow_min * 60000 }; return 'wait' }
    if (r === 'problem') {
      if (now >= this.end - this.cfg.near_end_grace_min * 60000) return this.rejoin('tutor', now)
      return this.newLink(now)
    }
    return null
  }

  /** Mirrors rejoinRequest: open meeting → existing link to the asker; ended → reopen + new link for both. */
  rejoin(who: 'tutor' | 'student', now: number, intent: ReturnType<typeof rejoinIntent> = 'rejoin') {
    if (intent === 'materials' || intent === null || now > this.end + this.cfg.rejoin_window_min * 60000) return null
    if (intent === 'link' && this.finished) { this.out.push({ at: now, line: `${who}: which_link` }); return 'asked_which' }
    if (presence(this.events, now).live) { this.out.push({ at: now, line: `${who}: rejoin_link` }); return 'existing_link' }
    this.finished = false
    return this.newLink(now)
  }

  newLink(now: number) {
    if (this.links >= this.cfg.max_links) {
      if (!this.makeup) { this.makeup = true; this.out.push({ at: now, line: 'admin: max_links' }) }
      this.incident = null
      return 'limit'
    }
    this.links++
    this.awaiting = now
    this.incident = null
    this.out.push({ at: now, line: `tutor+student: new link ${this.links}` })
    return 'sent'
  }

  /** Our API call ends every open meeting; Zoom then reports meeting.ended. */
  endLive(now: number, reason: string) {
    const started = new Set(this.events.filter((e) => e.kind === 'meeting.started' || e.kind === 'joined').map((e) => e.meeting_id))
    const done = new Set(this.events.filter((e) => e.kind === 'meeting.ended').map((e) => e.meeting_id))
    for (const id of started) if (!done.has(id)) { this.events.push({ kind: 'meeting.ended', meeting_id: id, at: now }); this.ended.push(id); this.out.push({ at: now, line: `zoom: end ${id} (${reason})` }) }
  }

  finish(by: string, now: number) {
    if (this.finished) return 'already'
    this.finished = true
    this.incident = null
    // The tutor said finished: tell a student still inside, then close the meeting (nobody inside is host).
    if (by === 'tutor') {
      const inside = this.events.length && presence(this.events, now)
      if (inside && inside.live) { if (inside.studentIn) this.out.push({ at: now, line: 'student: session_over' }); this.endLive(now, 'tutor_finished') }
    }
    if (by === 'zoom' && !this.notesAsked) this.out.push({ at: now, line: 'tutor: send notes' })
    this.notesAsked = true
    return 'finished'
  }

  private apply(actions: Action[], now: number) {
    for (const a of actions) {
      if (a.do === 'open') this.incident = { kind: a.kind, step: a.step, who: a.who ?? null, due_at: a.due_min != null ? now + a.due_min * 60000 : null, admin_alerted: false }
      else if (a.do === 'step') this.incident = { ...this.incident!, step: a.step, kind: a.kind ?? this.incident!.kind, due_at: a.due_min != null ? now + a.due_min * 60000 : null }
      else if (a.do === 'resolve') this.incident = null
      else if (a.do === 'finish') this.finish('zoom', now)
      else if (a.do === 'review') { if (!this.finished) { this.finished = true; this.review = a.reason; this.incident = null; this.out.push({ at: now, line: `admin: needs_review (${a.reason})` }) } }
      else if (a.do === 'cancel_absent') { if (!this.finished) { this.finished = true; this.incident = null; this.out.push({ at: now, line: 'system: cancelled tutor_absent' }) } }
      else if (a.do === 'overrun_alert') { if (!this.overrun) { this.overrun = true; this.out.push({ at: now, line: 'admin: overrun' }) } }
      else if (a.do === 'end_meeting') this.endLive(now, a.reason)
      else if (a.do === 'message') this.out.push({ at: now, line: `${a.to}: ${a.what}` })
      else if (a.do === 'alert_admin') {
        if (this.incident?.admin_alerted) continue
        if (this.incident) this.incident.admin_alerted = true
        this.out.push({ at: now, line: `admin: ${a.what}` })
      }
    }
  }
}
