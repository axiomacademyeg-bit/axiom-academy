import { decide, fromZoom, presence, readTutorReply, roleOf, type Ev } from '../functions/_shared/disruption-core.ts'
import { Sim } from '../functions/_shared/disruption-sim.ts'
import { recordingParts } from '../functions/_shared/session-disruption.ts'
import { parseCommand } from '../functions/_shared/chat-mode.ts'
function assert(value: unknown, message = 'assertion failed') { if (!value) throw new Error(message) }
const eq = (a: unknown, b: unknown, m = '') => assert(JSON.stringify(a) === JSON.stringify(b), `${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)

const T0 = Date.parse('2026-11-06T16:00:00Z'), M = 60000
const at = (min: number) => T0 + min * M
const sim = () => new Sim(T0, at(60))
const join = (role: 'tutor' | 'student', min: number, meeting = 'm1'): Ev => ({ kind: 'joined', meeting_id: meeting, at: at(min), role, participant: role })
const left = (role: 'tutor' | 'student', min: number, meeting = 'm1'): Ev => ({ kind: 'left', meeting_id: meeting, at: at(min), role, participant: role })
const started = (min: number, meeting = 'm1'): Ev => ({ kind: 'meeting.started', meeting_id: meeting, at: at(min) })
const ended = (min: number, meeting = 'm1'): Ev => ({ kind: 'meeting.ended', meeting_id: meeting, at: at(min) })
const lines = (s: Sim) => s.out.map((o) => o.line)
const running = (s: Sim) => { s.zoom(started(0)); s.zoom(join('tutor', 0)); s.zoom(join('student', 1)) }

Deno.test('1. Early end → ask the tutor; "problem" → new link with no second question', () => {
  const s = sim(); running(s)
  s.zoom(left('student', 30)); s.zoom(left('tutor', 30)); s.zoom(ended(30))
  eq(s.incident?.kind, 'early_end'); assert(lines(s).includes('tutor: ask_problem'))
  eq(s.tutorSays('1', at(31)), 'sent'); assert(lines(s).includes('tutor+student: new link 1'))
  eq(s.incident, null)
})

Deno.test('1. Early end → "finished" → no link, notes flow', () => {
  const s = sim(); running(s); s.zoom(ended(30))
  eq(s.tutorSays('2', at(31)), 'finished'); assert(s.finished); assert(!lines(s).some((l) => l.includes('new link')))
})

Deno.test('1. Early end, no reply in 5 min → one admin alert + student told we are checking', () => {
  const s = sim(); running(s); s.zoom(ended(30))
  s.tick(at(33)); assert(!lines(s).some((l) => l.startsWith('admin')))
  s.tick(at(35)); s.tick(at(36)); s.tick(at(40))
  eq(lines(s).filter((l) => l.startsWith('admin')), ['admin: early_end_no_reply'])
  assert(lines(s).includes('student: student_checking'))
})

Deno.test('2. Tutor drops, student stays → ask tutor + reassure student; back in time → cancelled', () => {
  const s = sim(); running(s); s.zoom(left('tutor', 20))
  s.tick(at(22)); eq(s.incident, null, 'not before 3 min')
  s.tick(at(23)); eq(s.incident?.kind, 'tutor_gone')
  assert(lines(s).includes('tutor: ask_reconnecting') && lines(s).includes('student: student_tutor_reconnecting'))
  s.zoom(join('tutor', 25)); eq(s.incident, null)
  s.tick(at(40)); assert(!lines(s).includes('tutor: ask_problem'), 'pending follow-up cancelled')
})

Deno.test('2. Tutor not back after 5 more min → scenario 1 question', () => {
  const s = sim(); running(s); s.zoom(left('tutor', 20)); s.tick(at(23))
  s.tick(at(28)); eq(s.incident?.kind, 'early_end'); assert(lines(s).includes('tutor: ask_problem'))
})

Deno.test('3. Student drops → same link to student, tutor told; not back → tutor chooses wait/new link/end', () => {
  const s = sim(); running(s); s.zoom(left('student', 20)); s.tick(at(23))
  eq(s.incident?.kind, 'student_gone'); assert(lines(s).includes('student: student_rejoin') && lines(s).includes('tutor: tutor_student_left'))
  s.tick(at(28)); eq(s.incident?.step, 'choice'); assert(lines(s).includes('tutor: ask_student_choice'))
  eq(s.tutorSays('1', at(29)), 'wait'); eq(s.incident?.step, 'waiting')
  s.tick(at(34)); eq(s.incident?.step, 'choice')
  eq(s.tutorSays('3', at(35)), 'finished'); assert(s.finished)
})

Deno.test('3. Student back → cancelled; choice 2 → new link', () => {
  const a = sim(); running(a); a.zoom(left('student', 20)); a.tick(at(23)); a.zoom(join('student', 24)); eq(a.incident, null)
  const b = sim(); running(b); b.zoom(left('student', 20)); b.tick(at(23)); b.tick(at(28)); eq(b.tutorSays('2', at(29)), 'sent')
})

Deno.test('4. Both drop → wait PARTICIPANT_GONE, then ask the tutor', () => {
  const s = sim(); running(s); s.zoom(left('tutor', 20)); s.zoom(left('student', 20))
  s.tick(at(22)); eq(s.incident, null)
  s.tick(at(23)); eq(s.incident?.kind, 'early_end'); assert(lines(s).includes('tutor: ask_problem'))
})

Deno.test('5. No-show → remind the missing person, then admin; never auto-finished', () => {
  const s = sim(); s.zoom(started(0)); s.zoom(join('tutor', 0))
  s.tick(at(9)); eq(s.incident, null)
  s.tick(at(10)); eq(s.incident?.kind, 'no_show'); assert(lines(s).includes('student: remind_join'))
  s.tick(at(15)); assert(lines(s).includes('admin: no_show_student')); assert(!s.finished)
  s.zoom(join('student', 16)); eq(s.incident, null)
})

Deno.test('5. No Zoom participant events at all → never a false no-show', () => {
  const s = new Sim(T0, at(60), undefined, false)
  s.tick(at(20)); eq(s.out, [])
})

Deno.test('6. Ends on time → normal finish + notes request; no problem question; no double ask after "نهيت"', () => {
  const s = sim(); running(s); s.zoom(ended(55))
  assert(s.finished); eq(lines(s), ['tutor: send notes'])
  const t = sim(); running(t); eq(t.tutorSays('نهيت الحصة', at(58)), 'finished'); t.zoom(ended(60))
  eq(lines(t).filter((l) => l.includes('notes')), [], 'tutor already said it: no second notes request')
  assert(lines(t).includes('student: session_over') && lines(t).some((l) => l.startsWith('zoom: end')), 'student told, meeting closed')
})

Deno.test('7. Tutor says "finished" while the student is still in → trusted', () => {
  const s = sim(); running(s)
  eq(s.tutorSays('خلصت', at(40)), 'finished'); s.zoom(ended(45)); eq(s.incident, null); assert(!lines(s).includes('tutor: ask_problem'))
})

Deno.test('8. Problem in the last 10 min (meeting still open) → existing link, no question, no new meeting', () => {
  const s = sim(); running(s)
  eq(s.tutorSays('النت فصل عندي', at(52)), 'existing_link'); assert(!lines(s).some((l) => l.includes('new link') || l.includes('ask')))
  const early = sim(); running(early); eq(early.tutorSays('النت فصل عندي', at(20)), 'sent', 'mid-session: link straight away')
})

Deno.test('9. After 2 replacement links → no more links, admin once, make-up flag', () => {
  const s = sim(); running(s)
  eq(s.tutorSays('مشكلة', at(10)), 'sent'); eq(s.tutorSays('مشكلة', at(20)), 'sent')
  eq(s.tutorSays('مشكلة', at(30)), 'limit'); eq(s.tutorSays('مشكلة', at(31)), 'limit')
  assert(s.makeup); eq(lines(s).filter((l) => l === 'admin: max_links').length, 1)
})

Deno.test('Replacement link unused → remind both, then admin', () => {
  const s = sim(); running(s); s.zoom(ended(20)); s.tutorSays('1', at(21))
  s.tick(at(24)); eq(s.incident, null, 'waiting for the new meeting')
  s.tick(at(26)); eq(s.incident?.step, 'relink_reminded')
  s.tick(at(31)); assert(lines(s).includes('admin: new_link_unused'))
})

Deno.test('Replacement meeting runs to time → finish; attended time adds up across meetings', () => {
  const s = sim(); running(s); s.zoom(left('tutor', 20)); s.zoom(left('student', 20)); s.zoom(ended(20)); s.tutorSays('1', at(21))
  s.zoom(started(22, 'new1')); s.zoom(join('tutor', 22, 'new1')); s.zoom(join('student', 23, 'new1'))
  s.zoom(ended(60, 'new1')); assert(s.finished)
  eq(presence(s.events, at(60)).attendedSeconds, (19 + 37) * 60)
})

Deno.test('Duplicate and out-of-order events give the same result', () => {
  const evs = [started(0), join('tutor', 0), join('student', 1), left('student', 20), join('student', 22), ended(58)]
  const inOrder = presence(evs, at(60))
  const shuffled = presence([evs[5], evs[3], evs[1], evs[4], evs[0], evs[2], evs[3], evs[1]], at(60))
  eq(shuffled, inOrder)
  assert(inOrder.lastEnd === at(58) && !inOrder.live && inOrder.attendedSeconds === (19 + 36) * 60)
  // A "left" that arrives before its "joined" still leaves the person out.
  const late = presence([started(0), join('tutor', 0), left('student', 20), join('student', 1)], at(25))
  assert(late.tutorIn && !late.studentIn)
})

Deno.test('Zoom payloads map to stable keys; a resend has the same key', () => {
  const evt = { event: 'meeting.participant_left', event_ts: 1, payload: { object: { id: 812, uuid: 'u==', participant: { user_name: 'Sara A', participant_uuid: 'p1', leave_time: '2026-11-06T16:20:00Z' } } } }
  const a = fromZoom(evt)!, b = fromZoom(structuredClone(evt))!
  eq(a.kind, 'left'); eq(a.at, at(20)); eq(a.key, b.key)
  eq(fromZoom({ event: 'meeting.updated', payload: { object: { id: 1 } } }), null)
})

Deno.test('Zoom names map to tutor / student', () => {
  const tutor = { name: 'Mohamed Hassan', email: 't@x.com' }, student = { name: 'Yasmine Al-Ali', email: 's@x.com' }
  eq(roleOf('mohamed', null, tutor, student), 'tutor')
  eq(roleOf('Yasmine’s iPhone', null, tutor, student), 'student')
  eq(roleOf('Guest', 's@x.com', tutor, student), 'student')
  eq(roleOf('iPhone', null, tutor, student), 'other')
  eq(roleOf('ياسمين', null, tutor, { name: 'ياسمين علي' }), 'student')
})

Deno.test('Tutor replies are read correctly and notes are not mistaken for problems', () => {
  const asked = { kind: 'early_end' as const, step: 'asked', due_at: 0, admin_alerted: false }
  eq(readTutorReply('1', asked), 'problem'); eq(readTutorReply('٢', asked), 'finished'); eq(readTutorReply('الحصة خلصت', asked), 'finished')
  eq(readTutorReply('النت وقع', null), 'problem'); eq(readTutorReply('need a new link', null), 'problem')
  eq(readTutorReply('خلصنا الفصل التاني وحلينا تمارين ٣ و٤', null), null)
  eq(readTutorReply('Covered entropy; finish Q5 at home', null), null)
})

Deno.test('10. Recordings across meetings: wait for all, then part 1, part 2 in order', () => {
  const end = at(60)
  const m1 = { part: 1, started_at: '2026-11-06T16:00:00Z', ended_at: '2026-11-06T16:20:00Z', recording_url: 'r1' }
  const m2 = { part: 2, started_at: '2026-11-06T16:22:00Z', ended_at: '2026-11-06T17:00:00Z', recording_url: null }
  eq(recordingParts([m1, m2], end, at(65)), null, 'part 2 still processing')
  eq(recordingParts([m2, { ...m1 }].map((m) => m.part === 2 ? { ...m, recording_url: 'r2' } : m), end, at(70)), [{ part: 1, url: 'r1' }, { part: 2, url: 'r2' }])
  eq(recordingParts([m1, { part: 2, started_at: null, ended_at: null, recording_url: null }], end, at(80)), [{ part: 1, url: 'r1' }], 'unused link is skipped after the session')
})

Deno.test('Chat commands', () => {
  eq(parseCommand('#bot'), { mode: 'bot', target: '' })
  eq(parseCommand('#stop Yasmine'), { mode: 'stop', target: 'Yasmine' })
  eq(parseCommand('# BOT +974 5555 1234'), { mode: 'bot', target: '+974 5555 1234' })
  eq(parseCommand('please #stop'), null)
})

Deno.test('A meeting that closes before the class starts (nobody identified) opens no early-end question', () => {
  const s = sim()
  s.zoom({ kind: 'meeting.started', meeting_id: 'm1', at: at(-3) }); s.zoom({ kind: 'joined', meeting_id: 'm1', at: at(-3), role: 'other', participant: 'x' })
  s.zoom({ kind: 'left', meeting_id: 'm1', at: at(-3) + 20000, role: 'other', participant: 'x' }); s.zoom({ kind: 'meeting.ended', meeting_id: 'm1', at: at(-3) + 20000 })
  eq(s.incident, null); assert(!lines(s).includes('tutor: ask_problem'))
})

Deno.test('A student-reported problem holds the class: no no-show, no finish, until it is finished or resolved', () => {
  const inc = { kind: 'student_report' as const, step: 'reported', who: 'student', due_at: null, admin_alerted: true }
  const st = (finished: boolean, events: Ev[] = []) => ({ start: at(0), end: at(60), finished, events, incident: inc, tracking: true })
  eq(decide(st(false), at(20)), [])                                   // nobody joined, 20 min in: still held
  eq(decide(st(false, [started(0), join('tutor', 0), left('tutor', 5), ended(5)]), at(70)), [])  // even an empty ended meeting does not auto-finish
  eq(decide(st(true), at(70)).some((a) => a.do === 'resolve'), true)  // finished: the report closes
})

Deno.test('33. Tutor never joins, student waiting → +10 remind, +15 student asked (wait/cancel) + admin, +30 cancelled with credit', () => {
  const s = sim(); s.zoom(started(0)); s.zoom(join('student', 1))
  s.tick(at(10)); eq(s.incident?.who, 'tutor'); assert(lines(s).includes('tutor: remind_join'))
  s.tick(at(15)); assert(lines(s).includes('student: ask_tutor_absent')); assert(lines(s).includes('admin: no_show_tutor')); eq(s.incident?.step, 'alerted')
  s.tick(at(29)); assert(!lines(s).includes('system: cancelled tutor_absent'), 'cancelled too early')
  s.tick(at(30)); assert(lines(s).includes('system: cancelled tutor_absent'), 'not cancelled at +30')
})

Deno.test('33. Tutor joins late (+20) → nothing is cancelled', () => {
  const s = sim(); s.zoom(started(0)); s.zoom(join('student', 1))
  s.tick(at(15)); s.zoom(join('tutor', 20)); s.tick(at(31))
  assert(!lines(s).includes('system: cancelled tutor_absent')); eq(s.incident, null)
})

Deno.test('33. Student missing (tutor there) → admin alerted, never auto-cancelled', () => {
  const s = sim(); s.zoom(started(0)); s.zoom(join('tutor', 1))
  s.tick(at(15)); s.tick(at(40))
  assert(lines(s).includes('admin: no_show_student')); assert(!lines(s).some((l) => l.includes('ask_tutor_absent') || l.includes('cancelled')))
})
