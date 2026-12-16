import { hashEmail, hashPhone } from '../functions/_shared/meta-capi.ts'
import { isQuietHour, localClock } from '../functions/_shared/exam-reminders.ts'

function assertEquals<T>(actual: T, expected: T, msg = `expected ${String(expected)}, got ${String(actual)}`) {
  if (actual !== expected) throw new Error(msg)
}

Deno.test('meta-capi: normalizes and SHA-256 hashes email and phone per Meta spec', async () => {
  const e1 = await hashEmail('  Student@QU.edu.qa ')
  const e2 = await hashEmail('student@qu.edu.qa')
  assertEquals(e1, e2)
  assertEquals(e1?.length, 64)
  assertEquals(await hashEmail('invalid-email'), null)

  const p1 = await hashPhone('201100359496')
  const p2 = await hashPhone('00201100359496')
  assertEquals(p1, p2)
  assertEquals(p1?.length, 64)
  assertEquals(await hashPhone('05512345'), null)
})

Deno.test('exam-reminders: respects student timezone and quiet hours (22:00 to 08:00)', () => {
  assertEquals(isQuietHour(22), true)
  assertEquals(isQuietHour(23), true)
  assertEquals(isQuietHour(3), true)
  assertEquals(isQuietHour(7), true)
  assertEquals(isQuietHour(8), false)
  assertEquals(isQuietHour(14), false)
  assertEquals(isQuietHour(21), false)

  // 2026-11-08T10:00:00Z is 13:00 in Asia/Qatar (UTC+3)
  const clock = localClock('Asia/Qatar', Date.parse('2026-11-08T10:00:00Z'))
  assertEquals(clock.hour, 13)
  assertEquals(clock.dateIso, '2026-11-08')
  assertEquals(isQuietHour(clock.hour), false)
})
