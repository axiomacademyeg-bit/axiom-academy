import { assertEquals } from 'jsr:@std/assert@1'
import { canMove, parsePrices, priceFor, receiptPathOk, reminderDue } from '../functions/_shared/group-pay.ts'

Deno.test('prices: only 2..5 with a positive number count, blanks are ignored', () => {
  const p = parsePrices([{ key: 'group_price_2', value: '180' }, { key: 'group_price_3', value: '' }, { key: 'group_price_4', value: 'abc' }, { key: 'group_price_5', value: 120.4 }, { key: 'group_price_6', value: '99' }, { key: 'payment_instapay', value: '5' }])
  assertEquals(p, { 2: 180, 5: 120 })
  assertEquals(priceFor(p, 2), 180)
  assertEquals(priceFor(p, 3), null)
  assertEquals(priceFor(p, null), null)
})

Deno.test('payment moves: a paid seat is final, a receipt must come before verification', () => {
  assertEquals(canMove('none', 'awaiting'), true)
  assertEquals(canMove('awaiting', 'proof_submitted'), true)
  assertEquals(canMove('proof_submitted', 'paid'), true)
  assertEquals(canMove('proof_submitted', 'rejected'), true)
  assertEquals(canMove('rejected', 'proof_submitted'), true)
  assertEquals(canMove('paid', 'awaiting'), false)
  assertEquals(canMove('paid', 'rejected'), false)
  assertEquals(canMove('none', 'paid'), false)
  assertEquals(canMove('none', 'proof_submitted'), false)
})

Deno.test('receipt paths are limited to the friend and the session', () => {
  assertEquals(receiptPathOk('u1/s1/receipt.png', 'u1', 's1'), true)
  assertEquals(receiptPathOk('u2/s1/receipt.png', 'u1', 's1'), false)
  assertEquals(receiptPathOk('u1/s2/receipt.png', 'u1', 's1'), false)
  assertEquals(receiptPathOk('u1/s1/../u2/x.png', 'u1', 's1'), false)
})

Deno.test('payment reminders: one nudge after 6h, one last call under 12h before the class, nothing after it starts', () => {
  const H = 3600e3, now = Date.parse('2026-12-24T12:00:00Z')
  const at = (h: number) => new Date(now + h * H).toISOString()
  const priced = (h: number) => new Date(now - h * H).toISOString()
  assertEquals(reminderDue(now, { priceAt: priced(2), remindedAt: null, alertedAt: null }, at(48)), null)
  assertEquals(reminderDue(now, { priceAt: priced(7), remindedAt: null, alertedAt: null }, at(48)), 'first')
  assertEquals(reminderDue(now, { priceAt: priced(7), remindedAt: priced(1), alertedAt: null }, at(48)), null)
  assertEquals(reminderDue(now, { priceAt: priced(1), remindedAt: null, alertedAt: null }, at(10)), 'last')
  assertEquals(reminderDue(now, { priceAt: priced(1), remindedAt: null, alertedAt: priced(0) }, at(10)), null)
  assertEquals(reminderDue(now, { priceAt: priced(30), remindedAt: null, alertedAt: null }, at(-1)), null)
  assertEquals(reminderDue(now, { priceAt: null, remindedAt: null, alertedAt: null }, at(10)), null)
})

Deno.test('canMove: pay_later seats can be paid, uploaded, waived; never rejected directly', () => {
  for (const to of ['proof_submitted', 'paid', 'waived', 'awaiting'] as const) if (!canMove('pay_later', to)) throw new Error(`pay_later -> ${to}`)
  if (canMove('pay_later', 'rejected')) throw new Error('pay_later -> rejected must be refused')
  if (!canMove('none', 'pay_later')) throw new Error('none -> pay_later')
})
