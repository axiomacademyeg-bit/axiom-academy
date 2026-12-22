/* eslint-disable @typescript-eslint/no-explicit-any -- heterogeneous PostgREST fixtures */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { decide, fromZoom, type Ev } from '../functions/_shared/disruption-core.ts'
import { matchTarget } from '../functions/_shared/chat-mode.ts'
import { zoomButton } from '../functions/_shared/zoom-links.ts'
import { Sim } from '../functions/_shared/disruption-sim.ts'
function assert(value: unknown, message = 'assertion failed') { if (!value) throw new Error(message) }
const eq = (a: unknown, b: unknown, m = '') => assert(JSON.stringify(a) === JSON.stringify(b), `${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)
const T0 = Date.parse('2026-11-06T16:00:00Z'), M = 60000, at = (n: number) => T0 + n * M

/** Chainable fake Supabase: every query resolves from `answer(table, op, filters)`; writes are recorded. */
function fakeDb(answer: (table: string, op: string, f: Record<string, unknown>) => unknown) {
  const writes: { table: string; op: string; row: unknown }[] = []
  const db = { from(table: string) {
    let op = 'select'; const f: Record<string, unknown> = {}
    const done = () => Promise.resolve({ data: answer(table, op, f) ?? null, error: null })
    const chain: any = new Proxy({}, { get(_t, k: string) {
      if (k === 'then') return (res: any, rej: any) => done().then(res, rej)
      if (k === 'single' || k === 'maybeSingle') return () => done()
      if (['insert', 'update', 'upsert', 'delete'].includes(k)) return (row: unknown) => { op = k; writes.push({ table, op: k, row }); return chain }
      return (a: string, b: unknown) => { if (typeof a === 'string') f[`${k}:${a}`] = b; return chain }
    } })
    return chain
  } } as unknown as SupabaseClient
  return { db, writes }
}

Deno.test('Fix 1: in HUMAN mode a session message still goes out and is logged', async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral'); Deno.env.set('WHATSAPP_TOKEN', 't')
  const { db, writes } = fakeDb((table, op) => table === 'chat_modes' && op === 'select' ? { human_until: new Date(Date.now() + 3600e3).toISOString() }
    : table === 'whatsapp_inbox' && op === 'select' ? [{ id: 1 }] : table === 'assistant_state' ? null : op === 'select' ? [] : null)
  const sent: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_u: string, init?: RequestInit) => { sent.push(String(init?.body)); return Response.json({ messages: [{ id: 'wamid.1' }] }) }) as typeof fetch
  try {
    const { sendSessionUpdate } = await import('../functions/_shared/session-messaging.ts')
    const r = await sendSessionUpdate(db, '201100359496', 'tutor', '👍 Thank you! Please send the session notes here', [])
    assert(r.id, 'sent despite HUMAN mode'); assert(sent.some((b) => b.includes('session notes')))
    assert(writes.some((w) => w.table === 'chat_mode_log' && (w.row as any).event === 'operational_sent'), 'logged')
  } finally { globalThis.fetch = orig }
})

Deno.test('Fix 1: pending answers, "نهيت" and notes are operational (parsed the same in HUMAN mode)', () => {
  const s = new Sim(T0, at(60)); s.zoom({ kind: 'meeting.started', meeting_id: 'm', at: at(0) }); s.zoom({ kind: 'joined', meeting_id: 'm', at: at(0), role: 'tutor', participant: 't' })
  s.zoom({ kind: 'joined', meeting_id: 'm', at: at(1), role: 'student', participant: 's' }); s.zoom({ kind: 'meeting.ended', meeting_id: 'm', at: at(20) })
  eq(s.tutorSays('2', at(21)), 'finished')
})

Deno.test('Fix 2: a personal-link registrant id is read from Zoom events', () => {
  const e = fromZoom({ event: 'meeting.participant_joined', payload: { object: { id: 9, uuid: 'u', participant: { user_name: 'iPhone', registrant_id: 'REG-T', participant_uuid: 'p', join_time: '2026-11-06T16:00:00Z' } } } })!
  eq(e.registrant, 'REG-T')
  eq(zoomButton('https://us06web.zoom.us/w/81234567890?tk=abc&pwd=x'), '81234567890?tk=abc&pwd=x')
  eq(zoomButton('https://us06web.zoom.us/j/8123?pwd=x'), '8123?pwd=x')
})

Deno.test('Fix 2: an unidentified participant → no no-show/drop messages, one admin alert', () => {
  const evs: Ev[] = [{ kind: 'meeting.started', meeting_id: 'm', at: at(0) }, { kind: 'joined', meeting_id: 'm', at: at(0), role: 'tutor', participant: 't' },
    { kind: 'joined', meeting_id: 'm', at: at(1), role: 'other', participant: 'x' }]
  const a = decide({ start: T0, end: at(60), finished: false, events: evs, incident: null, tracking: true }, at(12))
  eq(a.map((x) => x.do), ['open', 'alert_admin']); assert(!a.some((x) => x.do === 'message'))
  const s = new Sim(T0, at(60)); for (const e of evs) s.zoom(e)
  s.tick(at(12)); s.tick(at(13)); s.tick(at(20))
  eq(s.out.map((o) => o.line), ['admin: unidentified'])
  s.zoom({ kind: 'meeting.ended', meeting_id: 'm', at: at(25) }); eq(s.incident?.kind, 'early_end', 'a meeting that ends early is still asked about')
})


for (const together of [false, true]) Deno.test(`Fix 3 (${together ? 'both in old meeting' : 'old meeting empty'}): a concurrency refusal leaves the old meeting open and alerts the admin with the code`, async () => {
  Deno.env.set('ZOOM_ACCOUNT_ID', 'a'); Deno.env.set('ZOOM_CLIENT_ID', 'b'); Deno.env.set('ZOOM_CLIENT_SECRET', 'c'); Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const session = { admin_approval_status: 'APPROVED', admin_approved_by: 'admin', admin_approved_at: new Date().toISOString(), admin_approval_revision: 1, id: 'sid', ref: 1042, starts_at: new Date(Date.now() - 20 * M).toISOString(), duration: 60, replacement_links: 0, zoom_meeting_id: 'OLD', student_id: 'st', tutor_id: 'tu', subject_id: null }
  const { db } = fakeDb((table, op) => {
    if (table === 'sessions' && op === 'select') return session
    if (table === 'sessions' && op === 'update') return [{ id: 'sid' }]
    if (table === 'session_meetings' && op === 'select') return [{ session_id: 'other', sessions: { ref: 1099 } }]
    if (table === 'session_events' && op === 'select') return together ? [
      { kind: 'meeting.started', meeting_id: 'OLD', at: new Date(Date.now() - 20 * M).toISOString() },
      { kind: 'joined', meeting_id: 'OLD', at: new Date(Date.now() - 20 * M).toISOString(), role: 'tutor', participant: 't' },
      { kind: 'joined', meeting_id: 'OLD', at: new Date(Date.now() - 19 * M).toISOString(), role: 'student', participant: 's' }] : []
    if (table === 'session_events' || table === 'session_incidents') return op === 'select' ? [] : null
    if (table === 'profiles' && op === 'select') return [{ phone: '+201000000001' }]
    return op === 'select' ? null : null
  })
  const calls: string[] = [], alerts: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${u}`)
    if (u.includes('oauth/token')) return Response.json({ access_token: 'z' })
    if (u.endsWith('/meetings/OLD')) return Response.json({ status: 'started' })
    if (u.endsWith('/meetings/OLD/status')) return new Response(null, { status: 204 })
    if (u.endsWith('/users/me/meetings')) return Response.json({ code: 3161, message: 'Meeting hosting and scheduling capabilities are not allowed: concurrent meetings limit' }, { status: 400 })
    if (u.includes('graph.facebook.com')) { alerts.push(String(init?.body)); return Response.json({ messages: [{ id: 'w' }] }) }
    return Response.json({})
  }) as typeof fetch
  try {
    const { replacementLink } = await import('../functions/_shared/session-disruption.ts')
    eq(await replacementLink(db, 'sid', { near_end_grace_min: 10, gone_min: 3, no_show_min: 10, reply_wait_min: 5, follow_min: 5, max_links: 2, overrun_alert_min: 30, alone_close_min: 15, recording_wait_min: 180, rejoin_window_min: 30, absent_cancel_min: 30 }), 'failed')
    const end = calls.findIndex((c) => c.includes('/meetings/OLD/status')), create = calls.findIndex((c) => c.includes('/users/me/meetings'))
    assert(end === -1 && create >= 0, 'creation failed → old meeting left open')
    assert(alerts.some((a) => a.includes('S-1042') && a.includes('too many meetings') && a.includes('S-1099')), 'admin alert with code and clash')
  } finally { globalThis.fetch = orig }
})

Deno.test('Fix 5: ambiguous #stop asks with last 4 digits; picking works', () => {
  const people = [{ name: 'Yasmine Ali', number: '97455551234' }, { name: 'Yasmine Saad', number: '96655559876' }, { name: 'Jassim', number: '97433330000' }]
  eq(matchTarget('Yasmine', people), { choices: [{ name: 'Yasmine Ali', last4: '1234' }, { name: 'Yasmine Saad', last4: '9876' }] })
  eq(matchTarget('9876', people), { number: '96655559876' })
  eq(matchTarget('yasmine 1234', people), { number: '97455551234' })
  eq(matchTarget('jassim', [...people, { name: 'Jassim', number: '97433330000' }]), { number: '97433330000' }, 'same person twice is not ambiguous')
  eq(matchTarget('+974 5555 1234', people), { number: '97455551234' })
  eq(matchTarget('Nobody', people), { none: true })
})

Deno.test('Fix 4: one email with every recording part, in order', async () => {
  Deno.env.set('RESEND_API_KEY', 'r'); Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const { db } = fakeDb((table, op) => {
    if (table === 'sessions' && op === 'select') return { id: 's', student_id: 'st', subject_id: null, starts_at: new Date(Date.now() - 3 * 3600e3).toISOString(), duration: 60, recording_wa_sent_at: null }
    if (table === 'sessions' && op === 'update') return [{ id: 's' }]
    if (table === 'session_meetings') return [
      { part: 2, started_at: '2026-11-06T16:22:00Z', ended_at: '2026-11-06T17:00:00Z', recording_url: 'https://zoom.us/rec/TWO' },
      { part: 1, started_at: '2026-11-06T16:00:00Z', ended_at: '2026-11-06T16:20:00Z', recording_url: 'https://zoom.us/rec/ONE' }]
    if (table === 'profiles') return { phone: null, email: 'student@example.com', full_name: 'Sara' }
    return null
  })
  const mails: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (u: string, init?: RequestInit) => { if (u.includes('resend')) mails.push(String(init?.body)); return Response.json({}) }) as typeof fetch
  try {
    const { deliverRecordings } = await import('../functions/_shared/session-disruption.ts')
    await deliverRecordings(db, 's')
    eq(mails.length, 1)
    const html = JSON.parse(mails[0]).html as string
    assert(html.indexOf('rec/ONE') < html.indexOf('rec/TWO') && html.includes('Part 1') && html.includes('Part 2'), 'parts in order')
  } finally { globalThis.fetch = orig }
})

for (const scenario of ['delivered', 'delivery fails', 'both still inside'] as const) Deno.test(`Replacement order (${scenario}): the old meeting is ended only after the new one exists and both messages were accepted`, async () => {
  Deno.env.set('ZOOM_ACCOUNT_ID', 'a'); Deno.env.set('ZOOM_CLIENT_ID', 'b'); Deno.env.set('ZOOM_CLIENT_SECRET', 'c'); Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const session = { admin_approval_status: 'APPROVED', admin_approved_by: 'admin', admin_approved_at: new Date().toISOString(), admin_approval_revision: 1, id: 'sid', ref: 1050, starts_at: new Date(Date.now() - 20 * M).toISOString(), duration: 60, replacement_links: 0, zoom_meeting_id: 'OLD', student_id: 'st', tutor_id: 'tu', subject_id: null }
  const inside = scenario === 'both still inside'
  const { db } = fakeDb((table, op, f) => {
    if (table === 'sessions' && op === 'select') return session
    if (table === 'sessions' && op === 'update') return [{ id: 'sid' }]
    if (table === 'session_events' && op === 'select') return inside ? [
      { kind: 'meeting.started', meeting_id: 'OLD', at: new Date(Date.now() - 20 * M).toISOString() },
      { kind: 'joined', meeting_id: 'OLD', at: new Date(Date.now() - 20 * M).toISOString(), role: 'tutor', participant: 't' },
      { kind: 'joined', meeting_id: 'OLD', at: new Date(Date.now() - 19 * M).toISOString(), role: 'student', participant: 's' }] : []
    if (table === 'session_meetings' && op === 'select') return []
    if (table === 'whatsapp_inbox' && op === 'select') return [{ id: 1 }]
    if (table === 'profiles' && op === 'select') return f['eq:role'] ? [{ phone: '+201999999999' }] : f['in:id'] ? [{ id: 'tu', full_name: 'T', email: null }] : { phone: '+201000000001', full_name: 'T' }
    return op === 'select' ? null : null
  })
  const calls: string[] = [], wa: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${u}`)
    if (u.includes('oauth/token')) return Response.json({ access_token: 'z' })
    if (u.endsWith('/meetings/OLD')) return Response.json({ status: 'started' })
    if (u.endsWith('/meetings/OLD/status')) return new Response(null, { status: 204 })
    if (u.endsWith('/users/me/meetings')) return Response.json({ id: 999, join_url: 'https://zoom.us/j/999?pwd=p', password: 'p' })
    if (u.includes('graph.facebook.com')) {
      const body = String(init?.body); wa.push(body)
      const isLink = body.includes('رابط جديد')
      return scenario === 'delivery fails' && isLink ? Response.json({ error: { message: 'x' } }, { status: 400 }) : Response.json({ messages: [{ id: 'w' }] })
    }
    return Response.json({})
  }) as typeof fetch
  try {
    const { replacementLink } = await import('../functions/_shared/session-disruption.ts')
    eq(await replacementLink(db, 'sid', { near_end_grace_min: 10, gone_min: 3, no_show_min: 10, reply_wait_min: 5, follow_min: 5, max_links: 2, overrun_alert_min: 30, alone_close_min: 15, recording_wait_min: 180, rejoin_window_min: 30, absent_cancel_min: 30 }), 'sent')
    const create = calls.findIndex((c) => c.includes('/users/me/meetings')), end = calls.findIndex((c) => c.includes('/meetings/OLD/status'))
    const lastSend = calls.map((c, i) => c.includes('graph.facebook.com') && i).filter((i) => i !== false).at(0) as number
    if (scenario === 'delivered') assert(end > create && end > lastSend, 'ended after create and sends')
    else assert(end === -1, 'old meeting left open')
    if (scenario === 'delivery fails') assert(wa.some((b) => b.includes('S-1050') && b.includes('old meeting was left open')), 'admin alerted')
  } finally { globalThis.fetch = orig }
})

Deno.test('Zoom settings a tutor needs without a host are checked', async () => {
  const { participantReadiness } = await import('../functions/_shared/zoom-links.ts')
  eq(participantReadiness({ type: 2 }, { in_meeting: { screen_sharing: true, who_can_share_screen: 'all', annotation: true, waiting_room: false }, recording: { cloud_recording: true }, schedule_meeting: { join_before_host: true } }), [])
  const bad = participantReadiness({ type: 1 }, { in_meeting: { who_can_share_screen: 'host', annotation: false, waiting_room: true }, recording: { cloud_recording: false } })
  eq(bad.length, 5)
})

Deno.test('HUMAN mode: a held scheduling reply alerts the admin once per offer, with the code and message', async () => {
  const { heldSchedulingReply } = await import('../functions/_shared/chat-mode.ts')
  let logged = 0
  const { db } = fakeDb((table, op) => table === 'chat_mode_log' && op === 'select' ? (logged++ > 0 ? [{ id: 1 }] : []) : null)
  const alerts: string[] = []
  await heldSchedulingReply(db, 'academy', '97455551234', { code: 'S-1007', revision: 2 }, 'Thursday 6pm better', async (t) => alerts.push(t))
  await heldSchedulingReply(db, 'academy', '97455551234', { code: 'S-1007', revision: 2 }, 'or Friday', async (t) => alerts.push(t))
  eq(alerts.length, 1); assert(alerts[0].includes('S-1007') && alerts[0].includes('Thursday 6pm better') && alerts[0].includes('did NOT act'))
})
