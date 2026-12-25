// Fixtures carry only the columns these figures read, hence the `as never` casts.
import { assertEquals, assertFalse, assertGreaterOrEqual, assertNotEquals } from 'jsr:@std/assert@1'
import {
  cairoDateKey,
  cairoMidnight,
  chartSeries,
  dailyContacts,
  heldBars,
  latestEvents,
  moneyDisplay,
  monthBounds,
  peakOf,
  statsForMonth,
  todaySessions,
  zoomPeaks,
} from '../../src/portal/admin/overview-bento.ts'

const lead = (id: string, at: string, source = 'whatsapp') => ({ id, created_at: at, updated_at: at, source, name: id, phone: null, email: null, country: null, subject: null, message: null, status: 'new' as const, assigned_to: null, notes: null })
const session = (id: string, at: string, extra: Record<string, unknown> = {}) => ({
  id, created_at: at, updated_at: at, student_id: 'student', tutor_id: null, subject_id: null, starts_at: at, duration: 60, status: 'scheduled' as const, zoom_link: null, zoom_meeting_id: null, recording_ready_at: null, recording_url: null, notes: null, request_note: null, student_timezone: null, schedule_state: 'confirmed' as const, ...extra,
})

Deno.test('Cairo month edges and midnight survive the DST calendar changes', () => {
  const april = cairoMidnight(2026, 4, 1)
  const may = cairoMidnight(2026, 5, 1)
  assertEquals(cairoDateKey(april), '2026-04-01')
  assertEquals(cairoDateKey(may - 1), '2026-04-30')
  assertEquals(monthBounds('2026-12')[1], cairoMidnight(2027, 1, 1))
  assertEquals(cairoDateKey('2026-04-24T20:59:00Z'), '2026-04-24')
  assertEquals(cairoDateKey('2026-04-24T21:00:00Z'), '2026-04-25')
  assertNotEquals(cairoMidnight(2026, 4, 24) - cairoMidnight(2026, 4, 23), 24 * 60 * 60 * 1000)
  assertNotEquals(cairoDateKey('2026-10-29T21:00:00Z'), cairoDateKey('2026-10-30T21:00:00Z'))
})

Deno.test('month stats, daily buckets and charts exclude test and cancelled classes', () => {
  const data = {
    leads: [lead('l1', '2026-12-01T00:00:00Z'), lead('l2', '2026-12-31T21:59:00Z', 'website'), lead('outside', '2027-01-01T00:00:00Z')],
    profiles: [],
    sessions: [
      session('real', '2026-12-10T10:00:00Z', { payment_state: 'paid', payment_amount: 100, payment_currency: 'EGP', paid_at: '2026-12-10T09:00:00Z', status: 'completed' }),
      session('cancelled', '2026-12-11T10:00:00Z', { status: 'cancelled' }),
      session('test', '2026-12-12T10:00:00Z', { is_test: true, payment_state: 'paid', payment_amount: 900, paid_at: '2026-12-12T09:00:00Z', status: 'completed' }),
    ],
    payments: [],
  }
  const stats = statsForMonth(data as never, '2026-12', '2026-12-31T22:00:00Z')
  assertEquals(stats.contacts.length, 2)
  assertEquals(stats.held.length, 1)
  assertEquals(stats.paid.length, 1)
  assertEquals(stats.revenue, { EGP: 100 })
  assertEquals(dailyContacts(data as never, '2026-12', '2026-12-31T22:00:00Z').reduce((n, x) => n + x.value, 0), 2)
  assertEquals(chartSeries(data as never, '1M', '2026-12-31T22:00:00Z').reduce((n, x) => n + x.paid, 0), 1)
})

Deno.test('empty data is stable and hidden money never contains the value', () => {
  const empty = { leads: [], profiles: [], sessions: [], payments: [] }
  assertEquals(statsForMonth(empty as never, '2026-12', '2026-12-25T12:00:00Z').contacts.length, 0)
  assertEquals(todaySessions([], '2026-12-25T12:00:00Z'), [])
  assertEquals(heldBars([], '2026-12-25T12:00:00Z').every((x) => x.value === 0), true)
  assertEquals(moneyDisplay('EGP 100', false), '••••••')
  assertFalse(moneyDisplay('EGP 100', false).includes('100'))
})

Deno.test('Zoom peak uses one busy set for today, tomorrow and seven days', () => {
  const busy = [
    { s: '2026-12-25T08:00:00Z', e: '2026-12-25T10:00:00Z' },
    { s: '2026-12-25T08:30:00Z', e: '2026-12-25T09:30:00Z' },
    { s: '2026-12-26T08:00:00Z', e: '2026-12-26T09:00:00Z' },
  ]
  const peaks = zoomPeaks(busy, 0, '2026-12-25T06:00:00Z')
  assertEquals(peaks.map((x) => x.peak), [2, 1, 2])
  assertEquals(peakOf([], 0), 0)
  assertGreaterOrEqual(peaks[2].classes, peaks[0].classes)
})

Deno.test('latest activity is merged by time and ignores test sessions', () => {
  const data = {
    leads: [lead('l1', '2026-12-25T10:00:00Z')], profiles: [], payments: [],
    sessions: [session('real', '2026-12-25T11:00:00Z'), session('test', '2026-12-25T12:00:00Z', { is_test: true })],
  }
  const events = latestEvents(data as never, '2026-12-25T13:00:00Z')
  assertEquals(events.some((x) => x.id.includes('test')), false)
  assertEquals(events[0].kind, 'request')
})


Deno.test('the payments line counts exactly what the monthly figure counts', () => {
  const data = {
    leads: [], profiles: [],
    payments: [
      { id: 'p1', status: 'paid', amount: 50, currency: 'EGP', student_id: 's', session_id: null, paid_at: '2026-12-05T10:00:00Z' },
      { id: 'p2', status: 'pending', amount: 70, currency: 'EGP', student_id: 's', session_id: null, paid_at: null },
    ],
    sessions: [
      session('paid', '2026-12-10T10:00:00Z', { payment_state: 'paid', payment_amount: 100, payment_currency: 'EGP', paid_at: '2026-12-10T09:00:00Z' }),
      session('no-amount', '2026-12-11T10:00:00Z', { payment_state: 'paid', payment_amount: null, paid_at: '2026-12-11T09:00:00Z' }),
    ],
  }
  const now = '2026-12-25T12:00:00Z'
  const month = statsForMonth(data as never, '2026-12', now)
  assertEquals(month.paid.length, 2)
  assertEquals(month.revenue, { EGP: 150 })
  assertEquals(chartSeries(data as never, '1Y', now).at(-1)?.paid, 2)
})
