import { assert, assertEquals } from 'jsr:@std/assert@1'
import { adminText, cleanTracks, studentText, PORTAL_URL, TRACKS } from '../functions/capstone/messages.ts'

const p = { id: '11111111-2222-3333-4444-555555555555', ref: 'CAP-7F3A2', title: 'Line follower robot', name: 'Mariam Adel', phone: '+201001112233', university: 'GUC', faculty: 'Mechatronics', idea: 'A PID robot with an STM32 board', tracks: ['pcb', 'mechanical'], deadline: '2027-05-20', quote_egp: 4500, deposit_egp: 2000 }

Deno.test('cleanTracks keeps only known tracks, once each', () => {
  assertEquals(cleanTracks(['pcb', 'pcb', 'laser', 'software', 3]), ['pcb', 'software'])
  assertEquals(cleanTracks('pcb'), [])
  assertEquals(TRACKS.length, 4)
})

Deno.test('new site request card has the facts and the admin link', () => {
  const t = adminText('new_site', p)
  assert(t.startsWith('🛠️ *Capstone Lab: طلب جديد من الموقع* · CAP-7F3A2'))
  for (const s of ['Mariam Adel', '+201001112233', 'GUC · Mechatronics', 'تصنيع PCB، ميكانيكال وCNC', '2027-05-20', 'https://axiomacademyeg.com/admin/capstone?open=' + p.id]) assert(t.includes(s), s)
})

Deno.test('empty facts are dropped from the card', () => {
  const t = adminText('new_portal', { id: p.id, ref: p.ref, title: 'X' })
  assert(!t.includes('الرقم'))
  assert(!t.includes('التسليم'))
})

Deno.test('quote text shows price and deposit in EGP with the portal link', () => {
  const t = studentText('quoted', p)
  assert(t.includes('4,500 ج.م'))
  assert(t.includes('المقدم 2,000 ج.م'))
  assert(t.endsWith(PORTAL_URL))
})

Deno.test('student texts never promise to do the project for the student', () => {
  for (const e of ['received', 'quoted', 'step', 'ready', 'delivered', 'staff_message', 'declined'] as const) {
    const t = studentText(e, p, 'Gerber check')
    assert(!/نعمل(لك)? المشروع|we do your project/i.test(t), e)
    assert(t.includes('CAP-7F3A2'), e)
  }
})

Deno.test('long student messages are shortened on the admin card', () => {
  const t = adminText('student_message', p, 'x'.repeat(1000))
  assert(t.includes('…'))
  assert(t.length < 700)
})
