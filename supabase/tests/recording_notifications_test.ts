import {
  FAIL_ALERT_ATTEMPTS,
  recordingReadyEmailHtml,
  recordingReadyWaBody,
  SESSIONS_URL,
  STUCK_MS,
  transferAlertReason,
} from '../functions/_shared/recording-notifications.ts'

const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`) }

Deno.test('recording-ready WhatsApp message points only to Sessions page (no Zoom or Drive links)', () => {
  const body = recordingReadyWaBody('Thermodynamics', 'S-1015')
  if (!body.includes(SESSIONS_URL)) throw new Error('missing Sessions URL')
  if (!body.includes('Thermodynamics') || !body.includes('S-1015')) throw new Error('missing subject or code')
  if (/zoom\.us|drive\.google\.com|docs\.google\.com/i.test(body)) throw new Error(`leaked external link: ${body}`)
})

Deno.test('recording-ready email uses formal Arabic + English and points only to Sessions page', () => {
  const html = recordingReadyEmailHtml('Salma', 'Thermodynamics')
  if (!html.includes(SESSIONS_URL)) throw new Error('missing Sessions URL')
  if (/zoom\.us|drive\.google\.com|docs\.google\.com/i.test(html)) throw new Error('leaked external link in email')
  if (!html.includes('مرحبًا Salma')) throw new Error('missing formal Arabic greeting')
})

Deno.test('recording transfer alerts fire once for stuck >30m or failed >=3 attempts', () => {
  const now = Date.parse('2026-12-20T18:00:00Z')
  const fresh = { status: 'pending', attempts: 0, created_at: new Date(now - 5 * 60e3).toISOString(), stuck_alerted_at: null, failed_alerted_at: null }
  eq(transferAlertReason(fresh, now), null, 'fresh pending transfer should not alert')

  const stuck = { ...fresh, created_at: new Date(now - STUCK_MS - 1000).toISOString() }
  eq(transferAlertReason(stuck, now), 'stuck', 'pending >30m should alert stuck')
  eq(transferAlertReason({ ...stuck, stuck_alerted_at: new Date(now).toISOString() }, now), null, 'already alerted stuck should not repeat')

  const failed = { ...fresh, attempts: FAIL_ALERT_ATTEMPTS }
  eq(transferAlertReason(failed, now), 'failed', '3 attempts should alert failed')
  eq(transferAlertReason({ ...failed, failed_alerted_at: new Date(now).toISOString() }, now), null, 'already alerted failed should not repeat')

  const done = { status: 'done', attempts: 5, created_at: new Date(now - 2 * 3600e3).toISOString(), stuck_alerted_at: null, failed_alerted_at: null }
  eq(transferAlertReason(done, now), null, 'done transfer never alerts')
})
