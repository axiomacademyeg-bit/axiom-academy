import { assertEquals } from 'jsr:@std/assert@1'
import { decide, risky, ruleCheck, type Facts } from '../functions/_shared/outbound-review.ts'

const tutor: Facts = { role: 'tutor', line: 'tutoring', otherPhones: ['201000000001'], tutorCosts: [] }
const student: Facts = { role: 'student', line: 'tutoring', otherPhones: ['201000000026'], tutorCosts: [500] }
const stranger: Facts = { role: 'unknown', line: 'tutoring', otherPhones: ['201000000026'], tutorCosts: [] }
const pass = async () => ({ verdict: 'pass', reason: '' })
const down = async () => null

Deno.test("a student's fixed quote and payment link skip the AI, but not for tutors or the exact rules", async () => {
  const hold = async () => ({ verdict: 'hold', reason: 'Price talk with tutor' })
  const quote = '📝 *A-1013* · Physics assignment\nالسعر: *200 AED*\nتحب نكمل؟ [موافق | السعر غير مناسب]'
  const link = '💳 رابط الدفع لطلب *A-1013*\nالمبلغ: *200 AED*\nhttps://pay.ziina.com/x/150'
  assertEquals(await decide(quote, student, hold), null)
  assertEquals(await decide(`[assignment_relay] Physics | A13 | team | ${quote.replace(/\s+/g, ' ')}`, student, hold), null)
  assertEquals(await decide(link, student, down), null)
  assertEquals(await decide(quote, tutor, pass), 'shows a non-EGP amount (student price) to a tutor')
  assertEquals(await decide('Your price is 200 AED and the tutor is cheap', student, hold), 'Price talk with tutor')
})

Deno.test("the admin's own words and the decline reply reach a student, but exact rules still apply", async () => {
  const hold = async () => ({ verdict: 'hold', reason: 'Price negotiation with student' })
  const team = '💬 Support team · Physics assignment (#A13)\n\nكم السعر اللي يناسبك؟\n\n↩️ Reply to this message to answer.'
  assertEquals(await decide(team, student, hold), null)
  assertEquals(await decide('[assignment_relay] Physics | A13 | Support team | كم السعر اللي يناسبك؟', student, hold), null)
  assertEquals(await decide('تمام، هنراجع السعر لطلب *A-1013* ونرجعلك في أقرب وقت.', student, hold), null)
  assertEquals(await decide('💬 Support team · X\n\nThe tutor wants 500 EGP', student, pass), "shows the tutor's cost to a student")
  assertEquals(await decide('💬 Your tutor · X\n\nhi', student, hold), 'Price negotiation with student')
})

Deno.test('a tutor never sees a student phone, the academy or a student price', () => {
  assertEquals(ruleCheck('Call 201000000001', tutor), "contains a student's phone number")
  assertEquals(ruleCheck('Welcome to Axiom Academy', tutor), 'names the academy to a tutor')
  assertEquals(ruleCheck('The student pays 200 AED', tutor), 'shows a non-EGP amount (student price) to a tutor')
  assertEquals(ruleCheck('الطالب دفع ٢٠٠ درهم', tutor), 'shows a non-EGP amount (student price) to a tutor')
})

Deno.test('normal tutor messages pass: own EGP pay, dates and links', () => {
  assertEquals(ruleCheck('سعرك لطلب A-1013: 500 EGP', tutor), null)
  assertEquals(ruleCheck('Due 2026-11-14 23:00 https://drive.google.com/drive/folders/1eZxE16', tutor), null)
})

Deno.test("a student never sees the tutor's cost or phone, but sees their own price", () => {
  assertEquals(ruleCheck('The tutor wants 500 EGP', student), "shows the tutor's cost to a student")
  assertEquals(ruleCheck('المدرس عايز ٥٠٠ جنيه', student), "shows the tutor's cost to a student")
  assertEquals(ruleCheck('Tutor number 201000000026', student), "contains a tutor's phone number")
  assertEquals(ruleCheck('The price is 500 AED: https://pay.ziina.com/x', student), null)
})

Deno.test('the academy stays hidden from unverified numbers on the Tutoring line only', () => {
  assertEquals(ruleCheck('Axiom Academy here', stranger), 'names the academy to an unverified number')
  assertEquals(ruleCheck('Axiom Academy here', student), null)
  assertEquals(ruleCheck('Axiom Academy here', { ...stranger, line: 'academy' }), null)
})

Deno.test('rules stop a message before the AI is asked', async () => {
  let asked = false
  await decide('The tutor wants 500 EGP', student, async () => { asked = true; return { verdict: 'pass', reason: '' } })
  assertEquals(asked, false)
})

Deno.test('the AI can hold, and its pass lets a message go', async () => {
  assertEquals(await decide('Guaranteed A+', student, async () => ({ verdict: 'hold', reason: 'promises a grade' })), 'promises a grade')
  assertEquals(await decide('أهلاً', student, pass), null)
})

Deno.test('if the AI is down, only risky messages wait', async () => {
  assertEquals(await decide('أهلاً بيك', student, down), null)
  assertEquals(await decide('Your session link https://us02web.zoom.us/j/123', student, down), null)
  assertEquals(typeof await decide('The price is 200 AED', student, down), 'string')
  assertEquals(typeof await decide('Pay at https://pay.ziina.com/x', student, down), 'string')
  assertEquals(risky('See you at 7 pm'), false)
})

Deno.test('a held message never reaches WhatsApp and the admin gets it instead', async () => {
  const old = globalThis.fetch
  const prevReview = Deno.env.get('OUTBOUND_REVIEW')
  Deno.env.delete('OUTBOUND_REVIEW')
  const sentTo: string[] = []
  Deno.env.set('SUPABASE_URL', 'https://db.test'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'k'); Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/rest/v1/profiles')) {
      return json(url.includes('role=eq.admin')
        ? [{ phone: '201111111421' }]
        : [{ id: 'a', role: 'admin', phone: '201111111421' }, { id: 't', role: 'tutor', phone: '201000000026' }, { id: 's', role: 'student', phone: '201000000001' }])
    }
    if (url.includes('graph.facebook.com')) {
      sentTo.push(JSON.parse(String(init?.body)).to)
      return json({ messages: [{ id: 'wamid' }] })
    }
    return json([])
  }) as typeof fetch
  try {
    const { waPost } = await import('../functions/_shared/relay.ts')
    const held = await waPost({ to: '201000000026', type: 'text', text: { body: 'The student number is 201000000001' } })
    assertEquals(held.id, null)
    assertEquals(sentTo, ['201111111421'])
    await waPost({ to: '201111111421', type: 'text', text: { body: 'Admin sees 201000000001 and 200 AED' } })
    assertEquals(sentTo.length, 2)
  } finally {
    globalThis.fetch = old
    for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'WHATSAPP_PHONE_ID']) Deno.env.delete(k)
    if (prevReview !== undefined) Deno.env.set('OUTBOUND_REVIEW', prevReview)
  }
})

Deno.test('the tutor session rate never reaches a student', () => {
  const student = { role: 'student' as const, line: 'academy' as const, otherPhones: [], tutorCosts: [] }
  assertEquals(ruleCheck('المدرس بياخد 600 جنيه', student), "shows the tutor's cost to a student")
  assertEquals(ruleCheck('الساعة 150 درهم', student), null)
})
