import { availabilityStatus, firstNameOnly, hasTaught, isProblemKind, overlaps, sanitizeAvailability, tutorState } from '../functions/_shared/tutor-view.ts'
import { asksForDashboard } from '../functions/_shared/tutor-access.ts'
import { cleanNotesText, mergeDashboardNotes, parseDashboardNotes, sanitizeUploadName, TUTOR_MAX_FILE_BYTES } from '../functions/_shared/session-notes.ts'
import { hardFilter } from '../functions/_shared/relay.ts'
import { ruleCheck } from '../functions/_shared/outbound-review.ts'
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`) }
const now = Date.now(), soon = new Date(now + 86400000).toISOString(), ago = new Date(now - 86400000).toISOString()
const s = (x = {}) => ({ status: 'requested', starts_at: soon, duration: 60, schedule_state: 'negotiating', ...x })
const c = (x = {}) => ({ state: 'open', expected_party: 'tutor', ...x })

Deno.test('what the tutor is asked to do follows the negotiation', () => {
  eq(tutorState(s(), c(), 'offer', now), 'respond', 'new offer')
  eq(tutorState(s(), c(), 'reject', now), 'suggest', 'student turned the time down')
  eq(tutorState(s(), c({ student_consented: true }), 'propose', now), 'respond', 'student counter-offer')
  eq(tutorState(s(), c({ expected_party: 'student' }), 'propose', now), 'waiting_student', 'student turn')
  eq(tutorState(s(), c({ state: 'agreed' }), 'accept', now), 'waiting_admin', 'agreed still needs the admin')
  eq(tutorState(s(), c({ state: 'needs_admin' }), 'reject', now), 'with_admin', 'escalated')
  eq(tutorState(s({ status: 'scheduled', schedule_state: 'confirmed' }), null, null, now), 'confirmed', 'confirmed')
  eq(tutorState(s({ status: 'scheduled', schedule_state: 'confirmed', starts_at: ago }), null, null, now), 'past', 'finished')
  eq(tutorState(s({ lifecycle_state: 'TUTOR_OFFERED', offer_expires_at: ago }), c(), 'offer', now), 'expired', 'deadline passed')
  eq(tutorState(s({ status: 'cancelled' }), c(), 'offer', now), 'cancelled', 'cancelled')
})
Deno.test('back-to-back sessions do not clash, overlapping ones do', () => {
  eq(overlaps(0, 60, 3600000, 60), false, 'back to back')
  eq(overlaps(0, 60, 1800000, 60), true, 'overlap')
})
Deno.test('only a bare dashboard request sends a link', () => {
  for (const t of ['dashboard', 'Dashboard!', 'داشبورد', ' الداشبورد ']) eq(asksForDashboard(t), true, t)
  for (const t of ['the dashboard shows the wrong time', 'ok', '']) eq(asksForDashboard(t), false, t)
})
Deno.test('dashboard notes preserve WhatsApp notes and never duplicate on update', () => {
  const wa = '[2026-12-19 18:00] Covered chapter 2 on WhatsApp'
  const first = mergeDashboardNotes(wa, { covered: 'Derivatives', practise: 'Ex 1-5', next: 'Integrals' })
  if (!first?.includes(wa)) throw new Error('WhatsApp note lost')
  const updated = mergeDashboardNotes(first, { covered: 'Derivatives + Chain Rule', practise: 'Ex 1-8', next: 'Integrals' })
  const count = (updated?.match(/\[Dashboard\]/g) ?? []).length
  eq(count, 1, 'dashboard marker count')
  if (!updated?.includes(wa)) throw new Error('WhatsApp note lost after update')
  const parsed = parseDashboardNotes(updated)
  eq(parsed.whatsapp, wa, 'parsed whatsapp')
  eq(parsed.covered, 'Derivatives + Chain Rule', 'parsed covered')
  eq(parsed.practise, 'Ex 1-8', 'parsed practise')
  eq(parsed.next, 'Integrals', 'parsed next')
  const cleared = mergeDashboardNotes(updated, { covered: '', practise: '', next: '' })
  eq(cleared, wa, 'clearing dashboard notes keeps WhatsApp notes')
})
Deno.test('upload filename sanitizer strips contact details and enforces types', () => {
  const clean = (t: string) => hardFilter(t).text
  const ok = sanitizeUploadName('folder/Summary 01012345678 notes.pdf', clean)
  if (!ok) throw new Error('valid pdf rejected')
  if (ok.name.includes('01012345678')) throw new Error(`phone leaked in filename: ${ok.name}`)
  eq(ok.ext, 'pdf', 'extension preserved')
  eq(sanitizeUploadName('malware.exe', clean), null, 'exe rejected')
  eq(sanitizeUploadName('noext', clean), null, 'no extension rejected')
  eq(TUTOR_MAX_FILE_BYTES, 20 * 1024 * 1024, '20 MB limit')
})
Deno.test('availability hints report free, busy, or not_set accurately', () => {
  eq(availabilityStatus(null, '2026-12-21T12:00:00Z', 60), 'not_set', 'null availability')
  // 2026-12-21 is Monday (day 1), 12:00Z = 14:00 Africa/Cairo (UTC+2)
  const avail = sanitizeAvailability({ timezone: 'Africa/Cairo', weekly: [{ day: 1, start: '13:00', end: '18:00' }], days_off: ['2026-12-28'] })
  if (!avail) throw new Error('valid availability rejected')
  eq(availabilityStatus(avail, '2026-12-21T12:00:00Z', 60), 'free', 'inside Monday window')
  eq(availabilityStatus(avail, '2026-12-21T15:30:00Z', 60), 'busy', 'runs past end of window')
  eq(availabilityStatus(avail, '2026-12-28T12:00:00Z', 60), 'busy', 'day off overrides weekly')
  eq(availabilityStatus(avail, '2026-12-22T12:00:00Z', 60), 'busy', 'Tuesday not set in weekly')
  eq(sanitizeAvailability({ weekly: [{ day: 1, start: '18:00', end: '18:00' }] }), null, 'zero-length slot rejected')
})
Deno.test('taught students check, first-name filter, and problem kinds', () => {
  eq(hasTaught({ tutor_id: 't1', status: 'completed', starts_at: ago, duration: 60 }, 't1', now), true, 'completed by tutor')
  eq(hasTaught({ tutor_id: 't2', status: 'completed', starts_at: ago, duration: 60 }, 't1', now), false, 'another tutor')
  eq(hasTaught({ tutor_id: 't1', status: 'requested', starts_at: soon, duration: 60 }, 't1', now), false, 'not yet taught')
  eq(hasTaught({ tutor_id: 't1', status: 'cancelled', starts_at: ago, duration: 60 }, 't1', now), false, 'cancelled')
  const clean = (t: string) => hardFilter(t).text
  eq(firstNameOnly('Omar El-Sayed 01012345678', clean), 'Omar', 'surname and phone never returned')
  eq(isProblemKind('student_absent'), true, 'student_absent')
  eq(isProblemKind('connection'), true, 'connection')
  eq(isProblemKind('other'), true, 'other')
  eq(isProblemKind('delete_session'), false, 'unknown problem rejected')
})
Deno.test('cleanNotesText keeps leading WhatsApp timestamps while filtering contact details', () => {
  const clean = (t: string) => hardFilter(t).text
  const kept = cleanNotesText('[2026-12-17 18:00] Covered Chapter 1 on WhatsApp', clean)
  eq(kept, '[2026-12-17 18:00] Covered Chapter 1 on WhatsApp', 'leading timestamp preserved')
  const filtered = cleanNotesText('[2026-12-17 18:00] Call 01012345678 or test@example.com https://t.me/group', clean)
  if (!filtered.startsWith('[2026-12-17 18:00] ')) throw new Error(`timestamp corrupted: ${filtered}`)
  if (filtered.includes('01012345678')) throw new Error(`phone leaked: ${filtered}`)
  if (filtered.includes('test@example.com')) throw new Error(`email leaked: ${filtered}`)
  if (filtered.includes('t.me/group')) throw new Error(`link leaked: ${filtered}`)
  const both = cleanNotesText('[2026-12-17 18:00] Great session\n\n[Dashboard]\nCovered: Integrals 01012345678', clean)
  if (!both.includes('[2026-12-17 18:00] Great session')) throw new Error(`WA block lost: ${both}`)
  if (both.includes('01012345678')) throw new Error(`phone leaked in dashboard block: ${both}`)
})
Deno.test('outbound ruleCheck ignores safe URL tokens while still blocking real foreign prices to tutors', () => {
  const facts = { role: 'tutor' as const, line: 'academy' as const, otherPhones: ['201272122235'], tutorCosts: [] }
  const offerWithToken = 'Session request\nAccept: https://axiomacademyeg.com/tutor/enter#kE4-uG3BhDCF0tbXPDRz5R8chiY3_9p2Gnk05tTOgH0\nMaterials: https://drive.google.com/drive/folders/1KCdUpIFj1_wQ-FnQvWhaT2hA7Y_O_2Qs'
  eq(ruleCheck(offerWithToken, facts), null, 'token containing 3BhD must not trigger foreign-money hold')
  eq(ruleCheck('Price: 75 AED', facts), 'shows a non-EGP amount (student price) to a tutor', 'real AED price blocked')
  eq(ruleCheck('BHD 12 for the session', facts), 'shows a non-EGP amount (student price) to a tutor', 'real BHD price blocked')
})

Deno.test('overnight availability slots are accepted and cover after-midnight starts', () => {
  const avail = sanitizeAvailability({ timezone: 'UTC', weekly: [{ day: 1, start: '22:00', end: '02:00' }], days_off: [] })
  if (!avail) throw new Error('overnight slot rejected')
  eq(availabilityStatus(avail, '2026-12-21T23:00:00Z', 60), 'free', 'Monday 23:00')
  eq(availabilityStatus(avail, '2026-12-22T00:30:00Z', 60), 'free', 'Tuesday 00:30 (after midnight)')
  eq(availabilityStatus(avail, '2026-12-22T01:30:00Z', 60), 'busy', 'runs past 02:00')
})
