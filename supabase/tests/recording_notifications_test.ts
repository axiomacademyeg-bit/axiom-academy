import {
  AUTO_COMPLETE_GRACE_MS,
  FAIL_ALERT_ATTEMPTS,
  MAX_NOTIFY_ATTEMPTS,
  NOTIFY_LOCK_MS,
  notifyReadyRecordings,
  planSessionFinalization,
  RECORDING_AVAIL_TEXT,
  RECORDING_TEMPLATE,
  recordingReadyEmailHtml,
  recordingReadyTemplate,
  recordingReadyWaBody,
  SESSIONS_URL,
  STUCK_MS,
  transferAlertReason,
} from '../functions/_shared/recording-notifications.ts'

const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`) }

Deno.test('recording-ready WhatsApp message and template fallback are grammatical and safe', () => {
  const body = recordingReadyWaBody('Thermodynamics', 'S-1015')
  if (!body.includes(SESSIONS_URL)) throw new Error('missing Sessions URL')
  if (/zoom\.us|drive\.google\.com|docs\.google\.com/i.test(body)) throw new Error(`leaked external link: ${body}`)
  const tpl = recordingReadyTemplate('Thermodynamics')
  eq(tpl[0].name, RECORDING_TEMPLATE, 'uses approved session_recording_ready template')
  eq(tpl[0].params.length, 3, 'three params matching Meta template')
  eq(tpl[0].params[1], RECORDING_AVAIL_TEXT, 'grammatical text for "until {{2}}"')
  eq(tpl[0].params[2], SESSIONS_URL, 'param 3 is Sessions URL')
})

Deno.test('recording-ready email uses formal Arabic + English and points only to Sessions page', () => {
  const html = recordingReadyEmailHtml('Salma', 'Thermodynamics')
  if (!html.includes(SESSIONS_URL)) throw new Error('missing Sessions URL')
  if (/zoom\.us|drive\.google\.com|docs\.google\.com/i.test(html)) throw new Error('leaked external link in email')
  if (!html.includes('مرحبًا Salma')) throw new Error('missing formal Arabic greeting')
})

Deno.test('notifyReadyRecordings enforces 2-min atomic lock, caps retries at 5, and alerts once', async () => {
  const row: Record<string, any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
    id: 's1', ref: 1015, student_id: 'u1', subject_id: 'sub1',
    recording_drive_id: 'drv1', recording_ready_notified_at: null,
    recording_notify_lock_at: null, recording_notify_attempts: 0,
  }
  const alerted: string[] = []
  const state = new Map<string, string>()

  const fakeDb = {
    from(table: string) {
      if (table === 'sessions') {
        return {
          select: () => ({
            not: () => ({
              is: () => ({
                lt: (_c: string, max: number) => ({
                  limit: () => Promise.resolve({
                    data: !row.recording_ready_notified_at && row.recording_notify_attempts < max ? [{ ...row }] : [],
                  }),
                }),
              }),
            }),
          }),
          update: (vals: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
            const apply = () => Object.assign(row, vals)
            return {
              eq: () => ({
                is: () => ({
                  or: (expr: string) => ({
                    select: () => {
                      const cutoff = expr.split('.lt.')[1]
                      const free = !row.recording_ready_notified_at && (!row.recording_notify_lock_at || row.recording_notify_lock_at < cutoff)
                      if (!free) return Promise.resolve({ data: [] })
                      apply()
                      return Promise.resolve({ data: [{ id: row.id }] })
                    },
                  }),
                }),
                then: (res: (v: unknown) => void) => { apply(); res({ error: null }) },
              }),
            }
          },
        }
      }
      if (table === 'profiles') return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { full_name: 'Salma Test', phone: '+201272122235', email: 'salma@test.local' } }) }) }) }
      if (table === 'subjects') return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { title: 'Thermo' } }) }) }) }
      if (table === 'assistant_state') {
        return {
          select: () => ({ eq: (_c: string, k: string) => ({ maybeSingle: () => Promise.resolve({ data: state.has(k) ? { key: k } : null }) }) }),
          upsert: (r: { key: string; value: string }) => { state.set(r.key, r.value); return Promise.resolve({ error: null }) },
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  } as any // eslint-disable-line @typescript-eslint/no-explicit-any

  const t0 = Date.parse('2026-12-20T18:00:00Z')
  // Active lock blocks concurrent tick
  row.recording_notify_lock_at = new Date(t0 - 30_000).toISOString()
  const rLocked = await notifyReadyRecordings(fakeDb, { now: t0, sendWa: async () => ({ id: 'w' }), sendEmail: async () => true, push: async () => 0, alertAdmin: async () => {} })
  eq(rLocked.skipped, 1, 'concurrent tick skipped while lock is active')
  eq(rLocked.sent, 0, 'no duplicate send during lock')

  // Lock expired -> allowed to run; fail 5 times -> stops and alerts once on attempt 5
  row.recording_notify_lock_at = new Date(t0 - NOTIFY_LOCK_MS - 1000).toISOString()
  for (let i = 1; i <= MAX_NOTIFY_ATTEMPTS; i++) {
    const r = await notifyReadyRecordings(fakeDb, { now: t0 + i * 1000, sendWa: async () => ({ id: null }), sendEmail: async () => false, push: async () => 0, alertAdmin: async (_d, m) => { alerted.push(m) } })
    eq(r.failed, 1, `attempt ${i} recorded failure`)
    eq(row.recording_notify_lock_at, null, `lock released after failure ${i}`)
    eq(row.recording_ready_notified_at, null, `not marked notified after failure ${i}`)
    eq(alerted.length, i < MAX_NOTIFY_ATTEMPTS ? 0 : 1, `alert only at attempt ${MAX_NOTIFY_ATTEMPTS}`)
  }

  // Attempt 6 should NOT run at all (capped at 5)
  const rCapped = await notifyReadyRecordings(fakeDb, { now: t0 + 99999, sendWa: async () => ({ id: 'w' }), sendEmail: async () => true, push: async () => 0, alertAdmin: async (_d, m) => { alerted.push(m) } })
  eq(rCapped.sent, 0, 'stopped retrying after 5 attempts')
  eq(alerted.length, 1, 'alert not repeated after cap')

  // Fresh row succeeds -> notified + lock cleared
  row.recording_notify_attempts = 0
  const rOk = await notifyReadyRecordings(fakeDb, { now: t0 + 200000, sendWa: async () => ({ id: 'wamid.ok' }), sendEmail: async () => false, push: async () => 0, alertAdmin: async () => {} })
  eq(rOk.sent, 1, 'sent when WA succeeds')
  eq(row.recording_notify_lock_at, null, 'lock cleared on success')
  if (!row.recording_ready_notified_at) throw new Error('expected recording_ready_notified_at to be set')
})

Deno.test('stuck detection uses updated_at (not created_at)', () => {
  const now = Date.parse('2026-12-20T18:00:00Z')
  const active = { status: 'pending', attempts: 0, created_at: new Date(now - 2 * 3600e3).toISOString(), updated_at: new Date(now - 2 * 60e3).toISOString(), stuck_alerted_at: null, failed_alerted_at: null }
  eq(transferAlertReason(active, now), null, 'actively progressing transfer must NOT alert stuck')
  const stuck = { ...active, updated_at: new Date(now - STUCK_MS - 1000).toISOString() }
  eq(transferAlertReason(stuck, now), 'stuck', 'updated_at >30m ago alerts stuck')
  eq(transferAlertReason({ ...stuck, stuck_alerted_at: new Date(now).toISOString() }, now), null, 'does not repeat stuck')
  eq(transferAlertReason({ ...active, attempts: FAIL_ALERT_ATTEMPTS }, now), 'failed', '3 attempts alerts failed')
})

Deno.test('planSessionFinalization never completes without Zoom activity and alerts once', () => {
  const start = Date.parse('2026-12-20T16:00:00Z')
  const schedEnd = start + 60 * 60e3
  const base = { starts_at: new Date(start).toISOString(), duration: 60, status: 'scheduled', finished_at: null, no_activity_alerted_at: null }

  eq(planSessionFinalization({ ...base, status: 'cancelled' }, [], false, false, schedEnd + 2 * 3600e3), null, 'cancelled untouched')
  eq(planSessionFinalization({ ...base, status: 'no_show' }, [], false, false, schedEnd + 2 * 3600e3), null, 'no_show untouched')
  eq(planSessionFinalization(base, [], true, true, schedEnd + 2 * 3600e3), null, 'open incident untouched')

  // NO meeting started_at and NO Zoom events -> alert_no_activity (NOT completed!)
  eq(planSessionFinalization(base, [], false, false, schedEnd + AUTO_COMPLETE_GRACE_MS + 1000)?.action, 'alert_no_activity', 'zero activity alerts admin')
  eq(planSessionFinalization({ ...base, no_activity_alerted_at: new Date(schedEnd).toISOString() }, [], false, false, schedEnd + 2 * 3600e3), null, 'no_activity alert not repeated')

  // Early end -> uses real ended_at
  const earlyEnd = start + 20 * 60e3
  const resEarly = planSessionFinalization(base, [{ started_at: base.starts_at, ended_at: new Date(earlyEnd).toISOString() }], false, true, earlyEnd + AUTO_COMPLETE_GRACE_MS + 1000)
  eq(resEarly?.action, 'complete', 'early end completes')
  if (resEarly?.action === 'complete') eq(resEarly.finished_at, new Date(earlyEnd).toISOString(), 'uses real early ended_at')

  // Replaced Zoom link still running -> untouched
  const replaced = [
    { started_at: base.starts_at, ended_at: new Date(start + 25 * 60e3).toISOString() },
    { started_at: new Date(start + 27 * 60e3).toISOString(), ended_at: null },
  ]
  eq(planSessionFinalization(base, replaced, false, true, schedEnd + 2 * 3600e3), null, 'active replacement meeting untouched')

  // Zoom events exist without meeting.ended -> completes at scheduled end after grace
  const resEvents = planSessionFinalization(base, [], false, true, schedEnd + AUTO_COMPLETE_GRACE_MS + 1000)
  eq(resEvents?.action, 'complete', 'completes when Zoom events recorded')
})
