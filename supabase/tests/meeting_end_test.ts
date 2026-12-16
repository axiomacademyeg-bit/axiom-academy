import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { decide, presence, type Ev } from '../functions/_shared/disruption-core.ts'
import { Sim } from '../functions/_shared/disruption-sim.ts'
import { firstName, meetingTopic, NO_REGISTRANT_EMAILS, registrantEmail } from '../functions/_shared/zoom-links.ts'
function assert(value: unknown, message = 'assertion failed') { if (!value) throw new Error(message) }
const eq = (a: unknown, b: unknown, m = '') => assert(JSON.stringify(a) === JSON.stringify(b), `${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)
const T0 = Date.parse('2026-11-06T16:00:00Z'), M = 60000, at = (n: number) => T0 + n * M
const ev = (kind: Ev['kind'], min: number, role?: 'tutor' | 'student'): Ev => ({ kind, meeting_id: 'm1', at: at(min), role, participant: role })
const running = () => { const s = new Sim(T0, at(60)); s.zoom(ev('meeting.started', 0)); s.zoom(ev('joined', 0, 'tutor')); s.zoom(ev('joined', 1, 'student')); return s }
const lines = (s: Sim) => s.out.map((o) => o.line)
const zoomEnded = (s: Sim) => !presence(s.events, at(999)).live

Deno.test('Both leave at minute 10 (no meeting.ended from Zoom) → ask the tutor; "2" → finished and the meeting is ended by us', () => {
  const s = running(); s.zoom(ev('left', 10, 'tutor')); s.zoom(ev('left', 10, 'student'))
  s.tick(at(12)); eq(s.incident, null, 'not before 3 min')
  s.tick(at(13)); eq(s.incident?.kind, 'early_end'); assert(!zoomEnded(s), 'meeting still open while we wait')
  eq(s.tutorSays('2', at(14)), 'finished'); assert(zoomEnded(s), 'ended through the API')
  assert(!lines(s).includes('student: session_over'), 'student already gone: nothing to tell')
})

Deno.test('Tutor leaves, student stays, tutor replies 2 → student told first, then the meeting is ended', () => {
  const s = running(); s.zoom(ev('left', 10, 'tutor')); s.tick(at(13))
  eq(s.incident?.kind, 'tutor_gone')
  eq(s.tutorSays('2', at(14)), 'finished')
  const l = lines(s); assert(l.indexOf('student: session_over') >= 0 && l.indexOf('student: session_over') < l.findIndex((x) => x.startsWith('zoom: end')), 'told, then ended')
  assert(zoomEnded(s))
})

Deno.test('"نهيت الحصة" while both inside → trusted: student told, meeting ended', () => {
  const s = running(); eq(s.tutorSays('نهيت الحصة', at(40)), 'finished'); assert(lines(s).includes('student: session_over') && zoomEnded(s))
})

Deno.test('Both leave after the scheduled end → normal finish and the meeting is ended', () => {
  const s = running(); s.zoom(ev('left', 58, 'tutor')); s.zoom(ev('left', 58, 'student'))
  s.tick(at(61)); assert(s.finished && zoomEnded(s)); eq(lines(s).filter((l) => l.includes('ask_problem')), [])
})

Deno.test('Running over: never ended while both are inside; one alert', () => {
  const s = running()
  for (let m = 60; m <= 120; m++) s.tick(at(m))
  assert(!zoomEnded(s) && !s.finished); eq(lines(s).filter((l) => l === 'admin: overrun').length, 1)
})

Deno.test('Tutor left, student waits, nobody answers → reaches a clear end (student told, closed, finished)', () => {
  const s = running(); s.zoom(ev('left', 20, 'tutor'))
  for (let m = 21; m <= 80; m++) s.tick(at(m))
  assert(lines(s).includes('admin: early_end_no_reply'), 'admin alerted on the way')
  assert(s.finished && zoomEnded(s) && lines(s).includes('student: session_over'), 'closed after end + 15 min')
  eq(s.review, 'tutor_never_returned', 'not a normal finish')
  assert(!lines(s).includes('tutor: send notes'), 'no automatic notes request')
})

Deno.test('Finished but Zoom still has an empty meeting open → we end it', () => {
  const evs = [ev('meeting.started', 0), ev('joined', 0, 'tutor'), ev('joined', 1, 'student'), ev('left', 55, 'tutor'), ev('left', 55, 'student')]
  eq(decide({ start: T0, end: at(60), finished: true, events: evs, incident: null, tracking: true }, at(59)).map((a) => a.do), ['end_meeting'])
  eq(decide({ start: T0, end: at(60), finished: true, events: evs.slice(0, 4), incident: null, tracking: true }, at(59)).map((a) => a.do), [], 'student still inside: left open')
})

Deno.test('Zoom privacy: neutral topic, first names, reserved emails, no registrant emails', () => {
  eq(meetingTopic('Fluid Mechanics'), 'Fluid Mechanics session')
  eq(meetingTopic('Axiom Academy Maths'), 'Maths session'); eq(meetingTopic(null), 'Tutoring session')
  eq(firstName('Yasmine Al-Ali', 'student'), 'Yasmine'); eq(firstName(null, 'tutor'), 'Tutor')
  const e = registrantEmail('tutor', 'a1b2c3d4-0000-1111-2222-333344445555')
  assert(e.endsWith('@example.com') && !/axiom/i.test(e), e)
  eq([NO_REGISTRANT_EMAILS.registrants_confirmation_email, NO_REGISTRANT_EMAILS.registrants_email_notification], [false, false])
})

Deno.test('A recording that has not arrived after the wait → one alert with the booking code', async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const writes: string[] = []
  let claimed = 0
  const db = { from(table: string) {
    let op = 'select'
    const chain: any = new Proxy({}, { get(_t, k: string) {
      const done = () => Promise.resolve({ error: null, data:
        table === 'session_meetings' && op === 'select' ? [{ meeting_id: 'Z1', part: 1, session_id: 's', ended_at: new Date(Date.now() - 200 * M).toISOString() }]
        : table === 'session_meetings' && op === 'update' ? (claimed++ ? [] : [{ meeting_id: 'Z1' }])
        : table === 'sessions' ? { id: 's', ref: 1077, starts_at: new Date().toISOString(), duration: 60, student_id: 'st', tutor_id: null, subject_id: null }
        : table === 'profiles' ? (op === 'select' ? [{ phone: '+201999999999' }] : null) : op === 'select' ? [] : null })
      if (k === 'then') return (a: any, b: any) => done().then(a, b)
      if (k === 'single' || k === 'maybeSingle') return () => done()
      if (['insert', 'update', 'upsert'].includes(k)) return () => { op = k; return chain }
      return () => chain
    } })
    return chain
  } } as unknown as SupabaseClient
  const orig = globalThis.fetch
  globalThis.fetch = (async (_u: string, init?: RequestInit) => { writes.push(String(init?.body)); return Response.json({ messages: [{ id: 'w' }] }) }) as typeof fetch
  try {
    const { lateRecordings } = await import('../functions/_shared/session-disruption.ts')
    const { DEFAULT_CFG } = await import('../functions/_shared/disruption-core.ts')
    await lateRecordings(db, DEFAULT_CFG); await lateRecordings(db, DEFAULT_CFG)
    eq(writes.filter((w) => w.includes('messaging_product') && w.includes('S-1077') && w.includes('recording has not arrived')).length, 1)
  } finally { globalThis.fetch = orig }
})

Deno.test('Both left early, nobody answered → closed at the end as "needs review", no notes request', () => {
  const s = running(); s.zoom(ev('left', 20, 'tutor')); s.zoom(ev('left', 20, 'student'))
  for (let m = 21; m <= 55; m++) s.tick(at(m))
  assert(zoomEnded(s)); eq(s.review, 'early_end_unanswered')
  eq(lines(s).filter((l) => l.startsWith('admin: needs_review')).length, 1)
  assert(!lines(s).includes('tutor: send notes'))
})

Deno.test('Unchanged: normal finish and tutor-confirmed finish are not "needs review"', () => {
  const a = running(); a.zoom(ev('left', 58, 'tutor')); a.zoom(ev('left', 58, 'student')); a.tick(at(61))
  assert(a.finished && a.review === null && lines(a).includes('tutor: send notes'))
  const b = running(); b.zoom(ev('left', 10, 'tutor')); b.tick(at(13)); b.tutorSays('2', at(14))
  assert(b.finished && b.review === null)
})

Deno.test('Admin review: "treat as finished" starts the notes flow; make-up and cancel do not', async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  for (const choice of ['finished', 'makeup', 'cancelled'] as const) {
    const updates: Record<string, unknown>[] = []
    const db = { from(table: string) {
      let op = 'select'
      const chain: any = new Proxy({}, { get(_t, k: string) {
        const done = () => Promise.resolve({ error: null, data: table === 'sessions' && op === 'update' ? [{ id: 's', tutor_id: 'tu', subject_id: null }]
          : table === 'profiles' ? { phone: '+201000000001' } : table === 'whatsapp_inbox' ? [{ id: 1 }] : op === 'select' ? [] : null })
        if (k === 'then') return (a: any, b: any) => done().then(a, b)
        if (k === 'single' || k === 'maybeSingle') return () => done()
        if (['insert', 'update', 'upsert'].includes(k)) return (row: Record<string, unknown>) => { op = k; if (table === 'sessions') updates.push(row); return chain }
        return () => chain
      } })
      return chain
    } } as unknown as SupabaseClient
    const sent: string[] = []
    const orig = globalThis.fetch
    globalThis.fetch = (async (_u: string, init?: RequestInit) => { sent.push(String(init?.body)); return Response.json({ messages: [{ id: 'w' }] }) }) as typeof fetch
    try {
      const { reviewSession } = await import('../functions/_shared/session-disruption.ts')
      eq((await reviewSession(db, 's', choice)).ok, true)
      eq(updates[0].status, choice === 'cancelled' ? 'cancelled' : 'completed')
      eq(sent.some((b) => b.includes('session notes')), choice === 'finished', choice)
    } finally { globalThis.fetch = orig }
  }
})

Deno.test('Grace: meeting ends 8 min early with no request → normal finish, notes once, no question, no review', () => {
  const s = running(); s.zoom(ev('left', 52, 'tutor')); s.zoom(ev('left', 52, 'student')); s.zoom(ev('meeting.ended', 52))
  for (let m = 53; m <= 90; m++) s.tick(at(m))
  assert(s.finished && s.review === null)
  eq(lines(s).filter((l) => l === 'tutor: send notes').length, 1)
  assert(!lines(s).some((l) => l.includes('ask_problem') || l.includes('new link')))
})

Deno.test('Grace: only one person leaves 8 min early with no request → normal finish, no reconnect messages', () => {
  const s = running(); s.zoom(ev('left', 52, 'tutor'))
  for (let m = 53; m <= 90; m++) s.tick(at(m))
  assert(s.finished && s.review === null); eq(lines(s).filter((l) => l === 'tutor: send notes').length, 1)
  assert(!lines(s).some((l) => l.includes('reconnecting') || l.includes('ask_problem') || l.includes('new link')))
  assert(zoomEnded(s), 'student left alone is told and the meeting closed after end + 15')
})

Deno.test('Grace: student asks to rejoin in the last 10 min → existing link while open; new link for both once ended', () => {
  const open = running(); open.zoom(ev('left', 53, 'student'))
  eq(open.rejoin('student', at(54)), 'existing_link'); assert(lines(open).includes('student: rejoin_link')); eq(open.links, 0)
  const closed = running(); closed.zoom(ev('left', 52, 'tutor')); closed.zoom(ev('left', 52, 'student')); closed.zoom(ev('meeting.ended', 52))
  closed.tick(at(53)); assert(closed.finished)
  eq(closed.rejoin('student', at(55)), 'sent'); assert(!closed.finished, 'running again'); eq(closed.links, 1)
})

Deno.test('Grace: tutor asks to rejoin after the notes request → new link; notes request not sent twice', () => {
  const s = running(); s.zoom(ev('left', 55, 'tutor')); s.zoom(ev('left', 55, 'student')); s.zoom(ev('meeting.ended', 55))
  s.tick(at(56)); eq(lines(s).filter((l) => l === 'tutor: send notes').length, 1)
  eq(s.tutorSays("I got disconnected, can I rejoin?", at(57)), 'sent')
  s.zoom({ kind: 'meeting.started', meeting_id: 'new1', at: at(58) }); s.zoom({ kind: 'joined', meeting_id: 'new1', at: at(58), role: 'tutor', participant: 't2' })
  s.zoom({ kind: 'joined', meeting_id: 'new1', at: at(58), role: 'student', participant: 's2' }); s.zoom({ kind: 'meeting.ended', meeting_id: 'new1', at: at(64) })
  for (let m = 65; m <= 70; m++) s.tick(at(m))
  assert(s.finished); eq(lines(s).filter((l) => l === 'tutor: send notes').length, 1, 'once only')
})

Deno.test('Grace boundary: meeting ends 15 min early → still the disruption flow', () => {
  const s = running(); s.zoom(ev('left', 45, 'tutor')); s.zoom(ev('left', 45, 'student')); s.zoom(ev('meeting.ended', 45))
  eq(s.incident?.kind, 'early_end'); assert(lines(s).includes('tutor: ask_problem') && !s.finished)
})

Deno.test('Rejoin wording: Arabic and English requests, not ordinary chat about the material', async () => {
  const { wantsRejoin } = await import('../functions/_shared/disruption-core.ts')
  for (const t of ['ممكن ادخل تاني؟', 'ابعتلي الرابط', 'الرابط مش شغال', 'النت فصل', 'عندي مشكلة في الزوم', 'can I rejoin?', 'I got disconnected', 'the link is not working', 'problem with zoom audio']) assert(wantsRejoin(t), t)
  for (const t of ['عندي مشكلة في السؤال الثالث', 'I have a problem with question 4', 'ارجع للفصل الثالث', 'thanks for the session']) assert(!wantsRejoin(t), t)
})

Deno.test('Rejoin window: after 30 min past the end it is not a rejoin (receptionist), no meeting', () => {
  const s = running(); s.zoom(ev('left', 58, 'tutor')); s.zoom(ev('left', 58, 'student')); s.tick(at(61))
  eq(s.rejoin('student', at(89)), 'sent', 'inside the window'); 
  const late = running(); late.zoom(ev('left', 58, 'tutor')); late.zoom(ev('left', 58, 'student')); late.tick(at(61))
  eq(late.rejoin('student', at(91)), null); eq(late.links, 0); assert(late.finished)
})

Deno.test('Recording / notes / files requests are never rejoins', async () => {
  const { rejoinIntent, wantsRejoin } = await import('../functions/_shared/disruption-core.ts')
  for (const t of ['ابعتلي رابط التسجيل', 'فين الملاحظات؟', 'send me the recording link', 'can you send the notes', 'ابعت الملفات', 'the recording link is not working']) {
    eq(rejoinIntent(t), 'materials', t); assert(!wantsRejoin(t), t)
  }
})

Deno.test('"ابعتلي الرابط" after the session finished → ask which link, nothing created', async () => {
  const { rejoinIntent } = await import('../functions/_shared/disruption-core.ts')
  eq(rejoinIntent('ابعتلي الرابط'), 'link'); eq(rejoinIntent('send me the link please'), 'link'); eq(rejoinIntent('can I rejoin?'), 'rejoin')
  const s = running(); s.zoom(ev('left', 58, 'tutor')); s.zoom(ev('left', 58, 'student')); s.tick(at(61))
  eq(s.rejoin('student', at(63), 'link'), 'asked_which'); eq(s.links, 0); assert(s.finished && lines(s).includes('student: which_link'))
  const live = running(); eq(live.rejoin('student', at(52), 'link'), 'existing_link', 'during the session it just gets the link')
})
