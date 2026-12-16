import { assertEquals } from 'jsr:@std/assert@1'
import { isRepeat, routeAlert } from '../functions/_shared/admin-alerts.ts'

Deno.test('progress and small talk stay out of WhatsApp', () => {
  for (const t of ['👍 A-1013: the student accepted 180 AED.', '✅ A-1013: the tutor accepted "T". I asked for their price.', '💬 A-1013 · tutor: "مساء الخير"', '📥 Axiom: 3 file(s) from Ali for *A-1013*\nlink']) {
    assertEquals(routeAlert(t).level, 'record', t)
  }
})

Deno.test('what needs the owner always goes, with no repeat control on decisions', () => {
  for (const t of ['💰 A-1013: tutor asks 500 EGP.', '🤝 A-1013: student declined 180 AED.', '🧾 A-1013: receipt, 180 AED.', '📅 *New booking S-1*', '⏰ *Deadline passed* — A-1013', 'x\n👉 Reply *yes* to confirm']) {
    assertEquals(routeAlert(t), { level: 'send', key: null }, t)
  }
})

Deno.test('help, reminder and unknown-number alerts for one chat share a key', () => {
  const keys = ['🙋 Tutoring 201000000001: refund', '⏰ 201000000001 (Tutoring) wrote 15+ min ago', '📩 *Tutoring:* 201000000001 wrote: "x"'].map((t) => routeAlert(t).key)
  assertEquals(new Set(keys).size, 1)
  assertEquals(keys[0], 'chat:201000000001')
})

Deno.test('a blocked message alerts once per message, not per retry', () => {
  const held = (why: string, body: string) => `🛑 *Message held by the reviewer* (not sent)\nTo: student +965\nWhy: ${why}\n\n${body}\nmore`
  assertEquals(routeAlert(held('a', '📝 *A-1*')).key, routeAlert(held('b', '📝 *A-1*')).key)
  assertEquals(routeAlert(held('a', '📝 *A-1*')).key === routeAlert(held('a', 'other')).key, false)
})

Deno.test('repeats stay quiet until the owner writes or the window ends', () => {
  const now = Date.parse('2026-11-07T12:00:00Z')
  assertEquals(isRepeat(null, null, now), false)
  assertEquals(isRepeat('2026-11-07T11:00:00Z', null, now), true)
  assertEquals(isRepeat('2026-11-07T11:00:00Z', '2026-11-07T11:30:00Z', now), false)
  assertEquals(isRepeat('2026-11-07T11:00:00Z', '2026-11-07T10:30:00Z', now), true)
  assertEquals(isRepeat('2026-11-07T09:00:00Z', null, now), false)
})
