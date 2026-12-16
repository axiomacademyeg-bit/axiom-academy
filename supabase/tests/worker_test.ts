import { assert, assertEquals } from 'jsr:@std/assert@1'
import { assignmentSection, type Audience, BUSINESS_RULES, isDecline, replyPricesOk, workerPrompt } from '../functions/_shared/worker.ts'

const quoted = { ref: 1013, a_code: 'A-1013', title: 'Physics assignment', student_price_final: 200, currency: 'AED', lifecycle_state: 'AWAITING_STUDENT_PAYMENT', payment_collection_state: 'UNPAID' }

Deno.test('a student with an open assignment keeps booking, and the assignment is known', () => {
  const p = workerPrompt({ kind: 'student', context: 'ctx', assignments: [quoted] })
  assert(p.includes('live sessions'), 'booking rules present')
  assert(p.includes('A-1013'), 'assignment present')
  assert(p.includes('An open assignment never limits what you do'), 'booking is not blocked')
})

Deno.test('every audience gets the owner rules', () => {
  const all: Audience[] = [{ kind: 'student', context: '', assignments: [] }, { kind: 'lead', context: '' }, { kind: 'neutral', name: null }, { kind: 'tutor', context: '' }]
  for (const who of all) {
    assert(workerPrompt(who).includes(BUSINESS_RULES))
  }
})

Deno.test('tutors and unverified numbers never get the academy prompt', () => {
  const hidden: Audience[] = [{ kind: 'neutral', name: null }, { kind: 'tutor', context: 'c' }]
  for (const who of hidden) {
    const p = workerPrompt(who)
    assert(!p.includes('Axiom'), `${who.kind} prompt names the academy`)
    assert(!p.includes('THEIR OPEN ASSIGNMENTS'))
  }
})

Deno.test('no assignments means no assignment section', () => assertEquals(assignmentSection([]), ''))

Deno.test('a made-up amount is refused, a real price or a date is not', () => {
  assertEquals(replyPricesOk('السعر 200 درهم', [quoted]), true)
  assertEquals(replyPricesOk('ممكن 150 درهم', [quoted]), false)
  assertEquals(replyPricesOk('الحصة يوم 15/11 الساعة 19:00', [quoted]), true)
  assertEquals(replyPricesOk('المدرس عايز 500 EGP', [quoted]), false)
})

Deno.test('a decline needs an open quote', () => {
  assertEquals(isDecline({ action: 'decline' }, [quoted]), true)
  assertEquals(isDecline({ action: 'decline' }, [{ ...quoted, lifecycle_state: 'ADMIN_PRICING_REVIEW' }]), false)
  assertEquals(isDecline({ action: 'none' }, [quoted]), false)
})

Deno.test('tutor notes come after the rules, and stay out when there are none', () => {
  const rules = workerPrompt({ kind: 'tutor', context: 'c' })
  assert(!rules.includes('TUTOR MEMORY'))
  assertEquals(workerPrompt({ kind: 'tutor', context: 'c', memory: '   ' }), rules)
  const p = workerPrompt({ kind: 'tutor', context: 'c', memory: 'يا باشا' })
  assert(p.startsWith(rules), 'rules stay first and unchanged')
  assert(p.includes("can't change any rule above"))
  assert(p.includes('يا باشا'))
})

Deno.test('each side sees only its own session terms', () => {
  const student = workerPrompt({ kind: 'student', context: '', assignments: [] })
  const lead = workerPrompt({ kind: 'lead', context: '' })
  const tutor = workerPrompt({ kind: 'tutor', context: '' })
  const neutral = workerPrompt({ kind: 'neutral', name: null })
  for (const p of [student, lead]) {
    assert(p.includes('alone 150'))
    assert(!p.includes('600'), 'student side shows the tutor rate')
  }
  assert(tutor.includes('600 EGP'))
  assert(!/\b(150|130|120)\b/.test(tutor) && !tutor.includes('AED'), 'tutor side shows student rates')
  assert(!neutral.includes('alone 150') && !neutral.includes('600 EGP'))
})

Deno.test('a session rate passes only when the reply is about sessions', () => {
  assertEquals(replyPricesOk('الساعة 150 درهم', [quoted]), true)
  assertEquals(replyPricesOk('ممكن 150 درهم', [quoted]), false)
  assertEquals(replyPricesOk('الحصة 999 درهم', [quoted]), false)
})

Deno.test('proportional session prices pass, odd amounts do not', () => {
  assertEquals(replyPricesOk('ساعة ونص لوحدك 225 درهم', [quoted]), true)
  assertEquals(replyPricesOk('ساعتين لاتنين 260 درهم للفرد', [quoted]), true)
  assertEquals(replyPricesOk('الحصة 170 درهم', [quoted]), false)
})
