import { assert, assertEquals } from 'jsr:@std/assert@1'
import { dayLoads, loadLine, nearestFree, peakDuring, slotFree } from '../functions/_shared/zoom-capacity.ts'

const M = 60000, BUF = 10 * M
// 2027-03-10 12:00 Cairo (UTC+2) = 10:00Z
const noon = Date.parse('2027-03-10T10:00:00Z')
const win = (startMin: number, mins = 60) => ({ s: noon + startMin * M, e: noon + (startMin + mins) * M })

Deno.test('one class at the same hour fills a single licence', () => {
  assertEquals(peakDuring(win(0), [win(0)], BUF), 1)
  assertEquals(slotFree(win(0), [win(0)], 1, BUF), false)
  assertEquals(slotFree(win(0), [win(0)], 2, BUF), true)
})

Deno.test('back to back needs the buffer; 15 min apart fits on one licence', () => {
  assertEquals(slotFree(win(60), [win(0)], 1, BUF), false) // starts the minute the other ends
  assertEquals(slotFree(win(75), [win(0)], 1, BUF), true)
  assertEquals(slotFree(win(-75), [win(0)], 1, BUF), true)
})

Deno.test('two classes that do not overlap each other count as one at a time', () => {
  // b1 12:00-13:00, b2 13:15-14:15; slot 13:00-13:20 touches both but they can share one host
  assertEquals(peakDuring(win(60, 20), [win(0), win(75)], BUF), 1)
  assertEquals(peakDuring(win(0), [win(0), win(10)], BUF), 2)
})

Deno.test('nearest free times stay on the same Cairo day, closest first', () => {
  const busy = [win(0), win(30)]
  const out = nearestFree(win(0), busy, 1, BUF, 3, 0)
  assertEquals(out.length, 3)
  for (const s of out) assert(slotFree({ s, e: s + 60 * M }, busy, 1, BUF))
  const d = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(ms))
  for (const s of out) assertEquals(d(s), '2027-03-10')
  assert(Math.abs(out[0] - noon) <= Math.abs(out[2] - noon))
  // nothing before notBefore
  assertEquals(nearestFree(win(0), busy, 1, BUF, 3, noon + 24 * 3600e3), [])
})

Deno.test('day loads: classes and peak per Cairo day', () => {
  const l = dayLoads([win(0), win(30), win(180), win(24 * 60)], BUF)
  assertEquals(l.map((x) => [x.day, x.classes, x.peak]), [['2027-03-10', 3, 2], ['2027-03-11', 1, 1]])
})

Deno.test('booking card line', () => {
  assertEquals(loadLine({ capacity: 1, peak: 0, free: true, suggestions: [] }), 'فاضي')
  const busy = loadLine({ capacity: 1, peak: 1, free: false, suggestions: [noon + 120 * M] })
  assert(busy.startsWith('زحمة: 1 حصة'))
  assert(busy.includes('أقرب مواعيد فاضية'))
})
