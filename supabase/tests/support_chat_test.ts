import { deskOpen, nightText } from '../functions/_shared/desk.ts'
import { decide, kindOf } from '../functions/_shared/support.ts'
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`) }
const ai = (verdict: string, extra = {}) => () => Promise.resolve({ verdict, redacted: '', reason: 'x', needs_reply: true, ...extra } as never)
const at = (h: number) => Date.parse(`2026-12-19T${String(h).padStart(2, '0')}:30:00+02:00`)

Deno.test('a phone number never crosses, even when the AI says clean', async () => {
  const d = await decide('كلمني على 01119691421 نشرح', undefined, false, ai('clean'))
  eq(d.hold, null, 'delivered'); eq(d.text?.includes('01119691421'), false, 'number removed')
})
Deno.test('a contact detail inside a recording or a file waits for an admin', async () => {
  eq(Boolean((await decide('my number is 01119691421', undefined, true, ai('clean'))).hold), true, 'voice')
  eq(Boolean((await decide('see this', { bytes: new Uint8Array([1]), mime: 'image/png', name: 'a.png' }, false, ai('redact'))).hold), true, 'image')
})
Deno.test('no AI answer means hold, and a hold keeps its reason', async () => {
  eq(Boolean((await decide('how do I solve this?', undefined, false, () => Promise.resolve(null))).hold), true, 'AI down')
  eq((await decide('بكام الحصة؟', undefined, false, ai('hold', { reason: 'price' }))).hold, 'price', 'held')
})
Deno.test('thanks does not start the reply clock, an attachment does', async () => {
  eq((await decide('شكرا', undefined, false, ai('clean', { needs_reply: false }))).needsReply, false, 'thanks')
  eq((await decide(null, { bytes: new Uint8Array([1]), mime: 'image/png', name: 'a.png' }, false, ai('clean', { needs_reply: false }))).needsReply, true, 'photo')
})
Deno.test('file types', () => {
  eq(kindOf('audio/mp4'), 'voice', 'voice'); eq(kindOf('image/jpeg'), 'image', 'image'); eq(kindOf('application/pdf'), 'file', 'pdf'); eq(kindOf('application/zip'), null, 'zip'); eq(kindOf('text/html'), null, 'html')
})
Deno.test('working hours in Cairo, also past midnight', () => {
  const day = { open: 10, close: 24, wait_min: 10 }, late = { open: 10, close: 2, wait_min: 10 }
  eq(deskOpen(day, at(9)), false, '9:30'); eq(deskOpen(day, at(10)), true, '10:30'); eq(deskOpen(day, at(23)), true, '23:30'); eq(deskOpen(day, at(0)), false, '00:30')
  eq(deskOpen(late, at(1)), true, 'late 01:30'); eq(deskOpen(late, at(3)), false, 'late 03:30')
  eq(nightText(day).includes('10 الصبح لـ 12 بالليل'), true, nightText(day))
})
