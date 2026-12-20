/* eslint-disable @typescript-eslint/no-explicit-any -- in-memory Supabase test harness */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { computeOfferSla, isQuietHours } from '../functions/_shared/session-sla.ts'
import { checkTutorOfferSla, claimTutorSlot, coordinationMaintenance, RACE_CLAIMED_TEXT } from '../functions/_shared/session-coordination.ts'
import { assignSessionTutor, emergencyReassignTutor, processZoomRevocations, revokeSessionZoom } from '../functions/_shared/sessions.ts'
import { dispatchZoomLinks, runNoShowWatchdog, runSimulatorAction, sendReadinessReminders } from '../functions/_shared/session-lifecycle.ts'
import { tutorJoinUrl } from '../functions/_shared/zoom-links.ts'
import { claimPress } from '../functions/_shared/buttons.ts'
import { validity } from '../functions/_shared/session-buttons.ts'

function assert(cond: unknown, msg = 'assertion failed'): asserts cond {
  if (!cond) throw new Error(msg)
}
const eq = (a: unknown, b: unknown, m = '') =>
  assert(JSON.stringify(a) === JSON.stringify(b), `${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)

/**Stateful in-memory Supabase harness for lifecycle state machine & SLA tests. */
function createStatefulDb(seed?: {
  sessions?: any[]
  coordination?: any[]
  jobs?: any[]
  questions?: any[]
  profiles?: any[]
  subjects?: any[]
  meetings?: any[]
  auditLogs?: any[]
}) {
  const tables: Record<string, any[]> = {
    sessions: seed?.sessions ?? [],
    session_coordination: seed?.coordination ?? [],
    session_coordination_jobs: seed?.jobs ?? [],
    session_coordination_events: [],
    wa_questions: seed?.questions ?? [],
    profiles: seed?.profiles ?? [
      { id: 'admin-1', role: 'admin', full_name: 'Ahmed Admin', phone: '+201999999999', email: 'admin@example.com', timezone: 'Africa/Cairo' },
      { id: 'student-1', role: 'student', full_name: 'Sara Student', phone: '+97455551234', email: 'sara@example.com', timezone: 'Asia/Qatar' },
      { id: 'tutor-1', role: 'tutor', full_name: 'Mohamed Tutor', phone: '+201000000001', email: 't1@example.com', timezone: 'Africa/Cairo' },
      { id: 'tutor-2', role: 'tutor', full_name: 'Karim Tutor', phone: '+201000000002', email: 't2@example.com', timezone: 'Africa/Cairo' },
      { id: 'tutor-3', role: 'tutor', full_name: 'Omar Tutor', phone: '+201000000003', email: 't3@example.com', timezone: 'Africa/Cairo' },
    ],
    subjects: seed?.subjects ?? [{ id: 'subj-1', title: 'Calculus II' }],
    session_meetings: seed?.meetings ?? [],
    session_audit_logs: seed?.auditLogs ?? [],
    assistant_state: [{ key: 'whatsapp_replies_paused', value: 'false' }],
    assistant_log: [],
    academy_messages: [],
    whatsapp_inbox: [{ id: 1, from_number: '201000000001', phone_number_id: 'neutral', received_at: new Date().toISOString() }],
    whatsapp_outbox: [],
    chat_mode_log: [],
    wa_message_status: [],
    files: [],
    session_files: [],
    session_tutor_notifications: [],
  }

  let lockedSession = false
  const db = {
    tables,
    rpc: async (name: string, args: Record<string, any> = {}) => {
      if (name === 'claim_session_confirmation') return { data: true, error: null }
      if (name === 'reconcile_schedule_delivery') return { data: { new_failure: false }, error: null }
      if (name === 'expire_tutor_offer') {
        const s = tables.sessions.find((x) => x.id === args.p_session)
        const c = tables.session_coordination.find((x) => x.session_id === args.p_session)
        if (!s || s.lifecycle_state !== 'TUTOR_OFFERED') return { data: { ok: false, error: 'not_tutor_offered' }, error: null }
        const newRev = (c?.revision ?? 1) + 1
        if (c) { c.revision = newRev; c.state = 'needs_admin' }
        s.lifecycle_state = 'OFFER_EXPIRED'
        s.schedule_state = 'needs_admin'
        return { data: { ok: true, revision: newRev, state: 'OFFER_EXPIRED' }, error: null }
      }
      if (name === 'emergency_reassign_tutor') {
        const s = tables.sessions.find((x) => x.id === args.p_session)
        const c = tables.session_coordination.find((x) => x.session_id === args.p_session)
        if (!s) return { data: { ok: false, error: 'not_found' }, error: null }
        const oldTutor = s.tutor_id
        const newRev = (c?.revision ?? s.admin_approval_revision ?? 1) + 1
        s.tutor_id = args.p_new_tutor
        s.tutor_zoom_link = args.p_tutor_url ?? null
        s.tutor_join_url = args.p_tutor_url ?? null
        s.admin_approval_revision = newRev
        if (c) { c.tutor_id = args.p_new_tutor; c.revision = newRev }
        return { data: { ok: true, old_tutor_id: oldTutor, new_tutor_id: args.p_new_tutor, revision: newRev }, error: null }
      }
      if (name === 'coordinate_session') {
        // Simulate PostgreSQL FOR UPDATE row locking
        while (lockedSession) await new Promise((r) => setTimeout(r, 1))
        lockedSession = true
        try {
          const s = tables.sessions.find((x) => x.id === args.p_session)
          let c = tables.session_coordination.find((x) => x.session_id === args.p_session)
          if (!s) return { data: { ok: false, error: 'not_found' }, error: null }
          if (args.p_action === 'start') {
            const nextRev = (c?.revision ?? 0) + 1
            if (c) {
              Object.assign(c, { tutor_id: s.tutor_id, student_id: s.student_id, proposed_at: s.starts_at, expected_party: 'tutor', revision: nextRev, state: 'open', student_consented: true })
            } else {
              c = { session_id: s.id, tutor_id: s.tutor_id, student_id: s.student_id, proposed_at: s.starts_at, expected_party: 'tutor', revision: nextRev, state: 'open', student_consented: true }
              tables.session_coordination.push(c)
            }
            s.schedule_state = 'awaiting_tutor'
            s.lifecycle_state = 'TUTOR_OFFERED'
            return { data: { ok: true }, error: null }
          }
          if (!c) return { data: { ok: false, error: 'not_found' }, error: null }
          if (args.p_action === 'resolve') {
            c.state = 'applying'
            s.status = 'scheduled'
            s.schedule_state = 'applying'
            s.admin_approval_status = 'APPROVED'
            s.admin_approved_by = args.p_actor
            s.admin_approved_at = new Date().toISOString()
            s.admin_approval_revision = args.p_revision
            tables.session_coordination_jobs.push({ id: crypto.randomUUID(), session_id: s.id, revision: c.revision, kind: 'finish', status: 'pending' })
            return { data: { ok: true, state: 'applying', revision: c.revision, action: 'accept' }, error: null }
          }
          if (s.lifecycle_state === 'OFFER_EXPIRED' || (s.offer_expires_at && Date.parse(s.offer_expires_at) < Date.now())) {
            c.revision += 1
            c.state = 'needs_admin'
            s.lifecycle_state = 'OFFER_EXPIRED'
            s.schedule_state = 'needs_admin'
            return { data: { ok: false, error: 'offer_expired' }, error: null }
          }
          if (c.state !== 'open' || c.revision !== args.p_revision) {
            return { data: { ok: false, error: 'stale_revision' }, error: null }
          }
          if (args.p_action === 'accept') {
            const candidates: string[] = Array.isArray(s.candidate_tutor_ids) && s.candidate_tutor_ids.length ? s.candidate_tutor_ids : (s.tutor_id ? [s.tutor_id] : [])
            const others = candidates.filter((id) => id !== args.p_actor)
            s.tutor_id = args.p_actor
            s.schedule_state = 'awaiting_admin'
            s.lifecycle_state = 'PENDING_ADMIN_APPROVAL'
            c.tutor_id = args.p_actor
            c.state = 'agreed'
            tables.session_coordination_jobs.push({ id: crypto.randomUUID(), session_id: s.id, revision: c.revision, kind: 'approval', status: 'pending' })
            return { data: { ok: true, state: 'agreed', revision: c.revision, action: 'agreed', claimed_by: args.p_actor, other_tutors: others }, error: null }
          }
          return { data: { ok: true }, error: null }
        } finally {
          lockedSession = false
        }
      }
      return { data: {}, error: null }
    },
    from(table: string) {
      let op = 'select'
      let payload: any = null
      const eqFilters: Array<[string, unknown]> = []
      const inFilters: Array<[string, unknown[]]> = []
      const isFilters: Array<[string, unknown]> = []
      const run = (single = false) => {
        const list = tables[table] ?? (tables[table] = [])
        if (op === 'insert' || op === 'upsert') {
          const items = Array.isArray(payload) ? payload : [payload]
          const inserted = items.map((item) => {
            const row = { id: item.id ?? crypto.randomUUID(), created_at: new Date().toISOString(), ...item }
            const existingIdx = op === 'upsert' ? list.findIndex((x) => (item.session_id && x.session_id === item.session_id && table === 'session_coordination') || (item.key && x.key === item.key)) : -1
            if (existingIdx >= 0) list[existingIdx] = { ...list[existingIdx], ...row }
            else list.push(row)
            return row
          })
          return { data: single ? inserted[0] ?? null : inserted, error: null }
        }
        const matched = list.filter((row) =>
          eqFilters.every(([k, v]) => row[k] === v) &&
          inFilters.every(([k, vs]) => vs.includes(row[k])) &&
          isFilters.every(([k, v]) => (v === null ? row[k] == null : row[k] === v)),
        )
        if (op === 'update') {
          matched.forEach((row) => Object.assign(row, payload))
          return { data: single ? matched[0] ?? null : matched, error: null }
        }
        if (op === 'delete') {
          for (const m of matched) {
            const i = list.indexOf(m)
            if (i >= 0) list.splice(i, 1)
          }
          return { data: matched, error: null }
        }
        return { data: single ? matched[0] ?? null : matched, error: null }
      }
      const chain: any = {
        select: () => chain,
        eq: (k: string, v: unknown) => { eqFilters.push([k, v]); return chain },
        neq: () => chain,
        in: (k: string, vs: unknown[]) => { inFilters.push([k, vs]); return chain },
        is: (k: string, v: unknown) => { isFilters.push([k, v]); return chain },
        not: () => chain,
        gt: () => chain,
        gte: () => chain,
        lt: () => chain,
        lte: () => chain,
        or: () => chain,
        order: () => chain,
        limit: () => chain,
        insert: (p: any) => { op = 'insert'; payload = p; return chain },
        upsert: (p: any) => { op = 'upsert'; payload = p; return chain },
        update: (p: any) => { op = 'update'; payload = p; return chain },
        delete: () => { op = 'delete'; return chain },
        single: () => Promise.resolve(run(true)),
        maybeSingle: () => Promise.resolve(run(true)),
        then: (res: any, rej: any) => Promise.resolve(run(false)).then(res, rej),
      }
      return chain
    },
  } as unknown as SupabaseClient & { tables: typeof tables }
  return db
}

Deno.test('1. Dynamic SLA Timer: 15m (<6h), 30m (6–24h), 2h (>24h with 23:00–08:00 quiet-hours pause)', () => {
  const base = Date.parse('2026-11-06T12:00:00Z') // 14:00 Cairo time (outside quiet hours)
  // < 6 hours -> 15m TTL, 7.5m midpoint nudge
  const urgent = computeOfferSla(new Date(base + 3 * 3600e3).toISOString(), base)
  eq(urgent.label, '15m')
  eq(urgent.ttlMin, 15)
  eq(urgent.nudgeMin, 7.5)
  eq(Date.parse(urgent.expiresAt) - base, 15 * 60_000)
  eq(Date.parse(urgent.nudgeAt) - base, 7.5 * 60_000)

  // 6 to 24 hours -> 30m TTL, 15m midpoint nudge
  const medium = computeOfferSla(new Date(base + 10 * 3600e3).toISOString(), base)
  eq(medium.label, '30m')
  eq(medium.ttlMin, 30)
  eq(medium.nudgeMin, 15)

  // > 24 hours during quiet hours (23:30 Cairo = 21:30 UTC) -> pauses between 23:00 and 08:00 Cairo
  const lateNightUtc = Date.parse('2026-11-06T21:30:00Z')
  assert(isQuietHours(lateNightUtc, 'Africa/Cairo'), '23:30 Cairo is quiet hours')
  const standard = computeOfferSla(new Date(lateNightUtc + 36 * 3600e3).toISOString(), lateNightUtc, null, 'Africa/Cairo')
  eq(standard.label, '2h')
  assert(standard.pausedOvernight, '2h SLA pauses during 23:00–08:00 local time when session >=12h away')
  // Expires at 10:00 Cairo next morning (08:00 + 2h = 10:00 Cairo = 08:00 UTC)
  assert(Date.parse(standard.expiresAt) > lateNightUtc + 9 * 3600e3, 'expiry pushed past 08:00 morning')
})

Deno.test('1b. 15-minute urgent SLA expiry & late-click rejection via revision', async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  Deno.env.set('WHATSAPP_TOKEN', 'test-token')
  const now = Date.now()
  const sessionId = '11111111-1111-4111-8111-000000000001'
  const qid = 'q15mexpired1'
  const db = createStatefulDb({
    sessions: [{
      id: sessionId,
      ref: 1088,
      student_id: 'student-1',
      tutor_id: 'tutor-1',
      subject_id: 'subj-1',
      starts_at: new Date(now + 2 * 3600e3).toISOString(),
      duration: 60,
      status: 'requested',
      schedule_state: 'awaiting_tutor',
      lifecycle_state: 'TUTOR_OFFERED',
      offer_sla_label: '15m',
      offer_nudge_at: new Date(now - 8 * 60_000).toISOString(),
      offer_nudge_sent_at: null,
      offer_expires_at: new Date(now - 60_000).toISOString(), // expired 1 minute ago
      candidate_tutor_ids: ['tutor-1'],
    }],
    coordination: [{
      session_id: sessionId,
      student_id: 'student-1',
      tutor_id: 'tutor-1',
      expected_party: 'tutor',
      proposed_at: new Date(now + 2 * 3600e3).toISOString(),
      revision: 1,
      state: 'open',
    }],
    questions: [{
      id: qid,
      kind: 'offer_tutor',
      session_id: sessionId,
      party: 'tutor',
      to_number: '201000000001',
      ref: { revision: 1 },
      wa_message_id: 'wamid.offer1',
      expires_at: new Date(now + 3600e3).toISOString(),
      answered_at: null,
      answer: null,
    }],
  })

  const waSent: any[] = []
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (_u: string, init?: RequestInit) => {
    if (init?.body) waSent.push(JSON.parse(String(init.body)))
    return Response.json({ messages: [{ id: 'wamid.out' }] })
  }) as typeof fetch

  try {
    // 1-minute cron runs checkTutorOfferSla
    const expired = await checkTutorOfferSla(db, now)
    eq(expired, [{ session_id: sessionId, action: 'expired' }])

    const s = db.tables.sessions[0]
    const c = db.tables.session_coordination[0]
    eq(s.lifecycle_state, 'OFFER_EXPIRED', 'session transitioned to OFFER_EXPIRED')
    eq(c.revision, 2, 'revision atomically incremented from 1 to 2')
    assert(waSent.some((m) => JSON.stringify(m).includes('expired') || JSON.stringify(m).includes('انتهت مهلة')), 'tutor notified of expiry')
    assert(waSent.some((m) => JSON.stringify(m).includes('Priority Alert')), 'Priority Alert sent to Admin')

    // Late button press by tutor with revision 1 is rejected as expired
    const pressRes = await claimPress(db, { qid, choice: 'accept' }, '201000000001', validity(db), now)
    eq(pressRes.status, 'expired', 'old WhatsApp button disabled on SLA expiry')

    // Direct slot claim with old revision 1 is also rejected
    const claimRes = await claimTutorSlot(db, sessionId, 'tutor-1', 1, now)
    eq(claimRes.ok, false)
    eq(claimRes.error, 'offer_expired')
  } finally {
    globalThis.fetch = origFetch
  }
})

Deno.test('2. Urgent Race Mode: atomic locking between 2 tutors + polite "Slot just claimed by another tutor" message', async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  Deno.env.set('WHATSAPP_TOKEN', 'test-token')
  const now = Date.now()
  const sessionId = '22222222-2222-4222-8222-000000000002'
  const db = createStatefulDb({
    sessions: [{
      id: sessionId,
      ref: 1089,
      student_id: 'student-1',
      tutor_id: null,
      subject_id: 'subj-1',
      starts_at: new Date(now + 4 * 3600e3).toISOString(),
      duration: 60,
      status: 'requested',
      schedule_state: 'awaiting_tutor',
      lifecycle_state: 'AWAITING_ADMIN_ASSIGNMENT',
      is_test: true,
    }],
  })

  // Checkpoint 1: Admin assigns 2 tutors in Urgent Race Mode
  const assignRes = await assignSessionTutor(db, sessionId, { tutorIds: ['tutor-1', 'tutor-2'], slaOverride: '15m' })
  assert(assignRes.ok, 'assignSessionTutor succeeded')
  eq(assignRes.candidate_tutor_ids, ['tutor-1', 'tutor-2'])
  eq(Object.keys(assignRes.race_notifications ?? {}).length, 2)
  eq(db.tables.sessions[0].lifecycle_state, 'TUTOR_OFFERED')
  eq(db.tables.sessions[0].candidate_tutor_ids, ['tutor-1', 'tutor-2'])

  // Both tutors click [Accept Slot] concurrently; atomic locking ensures only the first wins
  const [r1, r2] = await Promise.all([
    claimTutorSlot(db, sessionId, 'tutor-1', 1, now),
    claimTutorSlot(db, sessionId, 'tutor-2', 1, now),
  ])

  const winner = r1.ok ? r1 : r2
  const loser = r1.ok ? r2 : r1
  assert(winner.ok, 'first tutor claimed the slot')
  eq(winner.lifecycle_state, 'PENDING_ADMIN_APPROVAL')
  eq(loser.ok, false, 'second tutor rejected atomically')
  eq(loser.error, 'slot_already_claimed')

  // Verify losing tutor received the polite "Slot just claimed by another tutor" notice
  const raceNotices = db.tables.session_audit_logs.filter((l) => l.event === 'race_slot_claimed_notice')
  eq(raceNotices.length, 1)
  assert(String(raceNotices[0].detail?.body ?? '').includes('Slot just claimed by another tutor'))
  assert(RACE_CLAIMED_TEXT.includes('Slot just claimed by another tutor'))
})

Deno.test('3. Checkpoint 2 CONFIRMED message contains NO Zoom link while T-5m job dispatches personal links', async () => {
  const keys = ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET', 'RESEND_API_KEY', 'WHATSAPP_PHONE_ID', 'WHATSAPP_TOKEN']
  const prev = keys.map((k) => Deno.env.get(k))
  keys.forEach((k) => Deno.env.set(k, k === 'WHATSAPP_PHONE_ID' ? 'neutral' : 'test-val'))

  const now = Date.now()
  const sessionId = '33333333-3333-4333-8333-000000000003'
  const startIso = new Date(now + 4 * 60_000).toISOString() // starts in 4 minutes (within T-5m window)
  const db = createStatefulDb({
    sessions: [{
      id: sessionId,
      ref: 1090,
      student_id: 'student-1',
      tutor_id: 'tutor-1',
      subject_id: 'subj-1',
      starts_at: startIso,
      created_at: new Date(now - 3 * 3600e3).toISOString(),
      duration: 60,
      status: 'scheduled',
      schedule_state: 'applying',
      lifecycle_state: 'PENDING_ADMIN_APPROVAL',
      admin_approval_status: 'APPROVED',
      admin_approved_by: 'admin-1',
      payment_state: 'free', free_reason: 'Test fixture',
      admin_approved_at: new Date(now).toISOString(),
      admin_approval_revision: 1,
      student_timezone: 'Asia/Qatar',
    }],
    coordination: [{
      session_id: sessionId,
      student_id: 'student-1',
      tutor_id: 'tutor-1',
      expected_party: 'student',
      proposed_at: startIso,
      revision: 1,
      state: 'applying',
    }],
    jobs: [{
      id: 'job-finish-1',
      session_id: sessionId,
      revision: 1,
      kind: 'finish',
      status: 'pending',
    }],
  })

  const emails: any[] = []
  const waPayloads: any[] = []
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://zoom.us/oauth/token')) return Response.json({ access_token: 'zoom-tok' })
    if (url.endsWith('/users/me/meetings')) {
      return Response.json({ id: 888777666, join_url: 'https://zoom.us/j/888777666?pwd=abc', password: 'abc' })
    }
    if (url.includes('/registrants')) {
      const body = JSON.parse(String(init?.body ?? '{}'))
      const role = String(body.email ?? '').includes('tutor') ? 'TUTOR_PERSONAL' : 'STUDENT_PERSONAL'
      return Response.json({ registrant_id: `reg_${role}`, join_url: `https://zoom.us/w/888777666?tk=${role}` })
    }
    if (url === 'https://api.resend.com/emails') {
      emails.push(JSON.parse(String(init?.body)))
      return Response.json({ id: 'email-1' })
    }
    if (url.includes('graph.facebook.com')) {
      waPayloads.push(JSON.parse(String(init?.body)))
      return Response.json({ messages: [{ id: `wamid.${waPayloads.length}` }] })
    }
    return Response.json({})
  }) as typeof fetch

  try {
    // Run Checkpoint 2 finish job
    await coordinationMaintenance(db)
    const s = db.tables.sessions[0]
    eq(s.lifecycle_state, 'CONFIRMED')
    eq(s.schedule_state, 'confirmed')
    eq(s.zoom_meeting_id, '888777666')
    assert(s.student_join_url?.includes('zoom.us'), 'student_join_url stored in DB')
    assert(s.tutor_join_url?.includes('zoom.us'), 'tutor_join_url stored in DB')

    // CRITICAL CHECK: Neither the confirmation email nor the initial WhatsApp messages contain any Zoom link!
    assert(emails.length === 1, 'initial confirmation email sent')
    assert(!JSON.stringify(emails[0]).includes('zoom.us'), 'initial confirmation email contains NO Zoom URL')
    assert(JSON.stringify(emails[0]).includes('5 minutes before'), 'initial confirmation email states 5 minutes before start')
    assert(waPayloads.length >= 2, 'initial confirmation WhatsApp sent to student and tutor')
    assert(!JSON.stringify(waPayloads).includes('zoom.us'), 'initial confirmation WhatsApp messages contain NO Zoom URL')

    // Now run T-60m readiness check (no Zoom link)
    await sendReadinessReminders(db, { sessionId, nowMs: now, force: true })
    assert(db.tables.sessions[0].readiness_reminder_sent_at != null, 'readiness reminder stamped')

    // Now run T-5m link dispatch job (dispatchZoomLinks)
    waPayloads.length = 0
    emails.length = 0
    const dispatched = await dispatchZoomLinks(db, { nowMs: now })
    eq(dispatched.length, 1)
    assert(db.tables.sessions[0].links_dispatched_at != null, 'links_dispatched_at stamped at T-5m')
    assert(JSON.stringify(waPayloads).includes('zoom.us'), 'T-5m job dispatches the Zoom links on WhatsApp')
    assert(emails.length === 1 && JSON.stringify(emails[0]).includes('zoom.us'), 'T-5m job dispatches the Zoom link by email')
  } finally {
    globalThis.fetch = origFetch
    keys.forEach((k, i) => (prev[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, prev[i]!)))
  }
})

Deno.test('4. Automated Zoom Tombstoning: DELETE /v2/meetings/{meetingId} on cancellation, clears URLs, logs REVOKED', async () => {
  const keys = ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET']
  const prev = keys.map((k) => Deno.env.get(k))
  keys.forEach((k) => Deno.env.set(k, 'test-val'))

  const sessionId = '44444444-4444-4444-8444-000000000004'
  const db = createStatefulDb({
    sessions: [{
      id: sessionId,
      ref: 1091,
      student_id: 'student-1',
      tutor_id: 'tutor-1',
      subject_id: 'subj-1',
      starts_at: new Date(Date.now() + 3600e3).toISOString(),
      duration: 60,
      status: 'scheduled',
      schedule_state: 'confirmed',
      lifecycle_state: 'CONFIRMED',
      zoom_meeting_id: '777888999',
      zoom_link: 'https://zoom.us/w/777888999?tk=student',
      tutor_zoom_link: 'https://zoom.us/w/777888999?tk=tutor',
      student_join_url: 'https://zoom.us/w/777888999?tk=student',
      tutor_join_url: 'https://zoom.us/w/777888999?tk=tutor',
    }],
  })

  const zoomCalls: Array<{ method: string; url: string }> = []
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://zoom.us/oauth/token')) return Response.json({ access_token: 'zoom-tok' })
    if (url.startsWith('https://api.zoom.us/')) {
      zoomCalls.push({ method: init?.method ?? 'GET', url })
      return new Response(null, { status: 204 })
    }
    return Response.json({})
  }) as typeof fetch

  try {
    const res = await revokeSessionZoom(db, sessionId, 'CANCELLED', 'admin-1')
    assert(res.ok && res.api_deleted && res.zoom_status === 'REVOKED', 'Zoom meeting revoked')
    eq(zoomCalls, [{ method: 'DELETE', url: 'https://api.zoom.us/v2/meetings/777888999' }])

    const s = db.tables.sessions[0]
    eq(s.zoom_meeting_id, null, 'zoom_meeting_id cleared')
    eq(s.zoom_link, null, 'zoom_link cleared')
    eq(s.tutor_zoom_link, null, 'tutor_zoom_link cleared')
    eq(s.student_join_url, null, 'student_join_url cleared')
    eq(s.tutor_join_url, null, 'tutor_join_url cleared')
    eq(s.lifecycle_state, 'CANCELLED')

    const revokedLog = db.tables.session_audit_logs.find((l) => l.zoom_status === 'REVOKED')
    assert(revokedLog, 'zoom_status = REVOKED recorded in session_audit_logs')
    eq(revokedLog.zoom_meeting_id, '777888999')
  } finally {
    globalThis.fetch = origFetch
    keys.forEach((k, i) => (prev[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, prev[i]!)))
  }
})

Deno.test('5. T+5m No-Show Watchdog alert trigger & Emergency Tutor Reassignment + Sandbox Simulator zero-traffic check', async () => {
  const keys = ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET', 'WHATSAPP_PHONE_ID', 'WHATSAPP_TOKEN']
  const prev = keys.map((k) => Deno.env.get(k))
  keys.forEach((k) => Deno.env.set(k, k === 'WHATSAPP_PHONE_ID' ? 'neutral' : 'test-val'))

  const now = Date.now()
  const sessionId = '55555555-5555-4555-8555-000000000005'
  const db = createStatefulDb({
    sessions: [{
      id: sessionId,
      ref: 1092,
      student_id: 'student-1',
      tutor_id: 'tutor-1',
      subject_id: 'subj-1',
      starts_at: new Date(now - 6 * 60_000).toISOString(), // started 6 minutes ago (T+6m)
      duration: 60,
      status: 'scheduled',
      schedule_state: 'confirmed',
      lifecycle_state: 'CONFIRMED',
      admin_approval_status: 'APPROVED',
      admin_approved_by: 'admin-1',
      payment_state: 'free', free_reason: 'Test fixture',
      admin_approved_at: new Date(now - 3600e3).toISOString(),
      admin_approval_revision: 1,
      zoom_meeting_id: '555666777',
      zoom_link: 'https://zoom.us/w/555666777?tk=student_keep',
      student_join_url: 'https://zoom.us/w/555666777?tk=student_keep',
      tutor_zoom_link: 'https://zoom.us/w/555666777?tk=tutor_old',
      tutor_join_url: 'https://zoom.us/w/555666777?tk=tutor_old',
      student_joined_at: new Date(now - 5 * 60_000).toISOString(),
      tutor_joined_at: null, // Tutor is a no-show at T+5m!
      watchdog_alerted_at: null,
    }],
    coordination: [{
      session_id: sessionId,
      student_id: 'student-1',
      tutor_id: 'tutor-1',
      expected_party: 'tutor',
      proposed_at: new Date(now - 6 * 60_000).toISOString(),
      revision: 1,
      state: 'done',
    }],
  })

  const waMessages: any[] = []
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://zoom.us/oauth/token')) return Response.json({ access_token: 'zoom-tok' })
    if (url.includes('/registrants')) {
      return Response.json({ registrant_id: 'reg_new_tutor', join_url: 'https://zoom.us/w/555666777?tk=tutor_fresh_new' })
    }
    if (url.includes('graph.facebook.com')) {
      waMessages.push(JSON.parse(String(init?.body)))
      return Response.json({ messages: [{ id: `wamid.${waMessages.length}` }] })
    }
    return Response.json({})
  }) as typeof fetch

  try {
    // 1) T+5m Watchdog triggers
    const alerts = await runNoShowWatchdog(db, { nowMs: now })
    eq(alerts, [{ session_id: sessionId, missing: 'tutor', actions: ['Emergency Reassign'] }])
    assert(db.tables.sessions[0].watchdog_alerted_at != null, 'watchdog_alerted_at stamped')
    assert(waMessages.some((m) => m.to === '201000000001'), 'missing tutor pinged on WhatsApp')
    assert(waMessages.some((m) => JSON.stringify(m).includes('Emergency Reassign')), 'Admin alerted with [Emergency Reassign] action')

    // 2) Admin executes emergencyReassignTutor(sessionId, 'tutor-2')
    const reassign = await emergencyReassignTutor(db, sessionId, 'tutor-2', 'admin-1')
    assert(reassign.ok, 'emergencyReassignTutor succeeded')
    eq(reassign.revision, 2, 'revision incremented from 1 to 2')
    const s = db.tables.sessions[0]
    eq(s.tutor_id, 'tutor-2', 'tutor_id updated to new tutor')
    eq(s.student_join_url, 'https://zoom.us/w/555666777?tk=student_keep', 'student session and join URL preserved')
    assert(s.tutor_join_url !== 'https://zoom.us/w/555666777?tk=tutor_old', 'old tutor link invalidated and replaced')

    // 3) Verify Sandbox Simulator on is_test=true session makes zero external HTTP calls
    let externalCalls = 0
    globalThis.fetch = (async () => {
      externalCalls++
      throw new Error('External network call forbidden in sandbox test mode')
    }) as typeof fetch

    db.tables.sessions[0].is_test = true
    const simDispatch = await runSimulatorAction(db, { sessionId, simAction: 'simulate_t_minus_5m', adminId: 'admin-1' })
    assert(simDispatch.ok, 'simulator T-5m link dispatch succeeded')
    eq(externalCalls, 0, 'zero external API traffic during simulator execution')
  } finally {
    globalThis.fetch = origFetch
    keys.forEach((k, i) => (prev[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, prev[i]!)))
  }
})

Deno.test('tutorJoinUrl never falls back to the student personal link', () => {
  eq(tutorJoinUrl({ tutor_join_url: null, tutor_zoom_link: null, zoom_link: 'https://zoom.us/w/1?tk=student' }), null)
  eq(tutorJoinUrl({ tutor_join_url: null, tutor_zoom_link: null, zoom_link: 'https://zoom.us/j/1?pwd=x' }), 'https://zoom.us/j/1?pwd=x')
  eq(tutorJoinUrl({ tutor_join_url: 'https://a', tutor_zoom_link: 'https://b', zoom_link: 'https://c' }), 'https://a')
})

function withZoom(handler: (url: string, init?: RequestInit) => Response | undefined) {
  const keys = ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID']
  const prev = keys.map((k) => Deno.env.get(k))
  keys.forEach((k) => Deno.env.set(k, 'x'))
  const orig = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://zoom.us/oauth/token')) return Response.json({ access_token: 'tok' })
    return handler(url, init) ?? Response.json({ messages: [{ id: 'wamid.1' }] })
  }) as typeof fetch
  return () => { globalThis.fetch = orig; keys.forEach((k, i) => (prev[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, prev[i]!))) }
}
const confirmed = () => ({ id: 'sess-r', ref: 1, student_id: 'student-1', tutor_id: 'tutor-1', subject_id: 'subj-1', status: 'scheduled', schedule_state: 'confirmed', lifecycle_state: 'CONFIRMED', admin_approval_status: 'APPROVED', admin_approval_revision: 1, starts_at: new Date(Date.now() + 86400e3).toISOString(), duration: 60, zoom_meeting_id: '555', zoom_link: 'https://zoom.us/w/555?tk=student', student_join_url: 'https://zoom.us/w/555?tk=student', tutor_join_url: 'https://zoom.us/w/555?tk=old', tutor_zoom_link: 'https://zoom.us/w/555?tk=old' })

Deno.test('Reassign: no real link means no change and no made-up URL', async () => {
  const db: any = createStatefulDb({ sessions: [confirmed()] })
  const restore = withZoom((url) => url.includes('/registrants') ? Response.json({ message: 'no' }, { status: 400 }) : undefined)
  try {
    const r = await emergencyReassignTutor(db as unknown as SupabaseClient, 'sess-r', 'tutor-2', 'admin-1')
    eq(r.error, 'tutor_link_failed')
    eq(db.tables.sessions[0].tutor_id, 'tutor-1')
    eq(db.tables.sessions[0].tutor_join_url, 'https://zoom.us/w/555?tk=old')
  } finally { restore() }
})

Deno.test('Reassign: saves the real link and cancels the old tutor registrant', async () => {
  const db: any = createStatefulDb({ sessions: [confirmed()], meetings: [{ meeting_id: '555', session_id: 'sess-r', tutor_registrant_id: 'reg_old', join_url: 'https://zoom.us/j/555' }] })
  const calls: string[] = []
  const restore = withZoom((url, init) => {
    calls.push(`${init?.method} ${url}`)
    if (url.includes('/registrants') && init?.method === 'POST') return Response.json({ registrant_id: 'reg_new', join_url: 'https://zoom.us/w/555?tk=new' })
    if (url.includes('/registrants/')) return new Response(null, { status: 204 })
  })
  try {
    const r = await emergencyReassignTutor(db as unknown as SupabaseClient, 'sess-r', 'tutor-2', 'admin-1')
    assert(r.ok, 'reassigned')
    eq(db.tables.sessions[0].tutor_join_url, 'https://zoom.us/w/555?tk=new')
    assert(calls.some((c) => c.startsWith('DELETE') && c.endsWith('/registrants/reg_old')), 'old registrant cancelled')
  } finally { restore() }
})

Deno.test('Reassign requires a verified admin', async () => {
  const db: any = createStatefulDb({ sessions: [confirmed()] })
  eq((await emergencyReassignTutor(db as unknown as SupabaseClient, 'sess-r', 'tutor-2', null)).error, 'admin_required')
  eq(db.tables.sessions[0].tutor_id, 'tutor-1')
})

Deno.test('Zoom delete queue: retries, alerts once, and is not REVOKED until Zoom confirms', async () => {
  const row = { meeting_id: '777', session_id: 'sess-r', reason: 'CANCELLED', status: 'pending', attempts: 2, alerted_at: null, next_attempt_at: null }
  const db: any = createStatefulDb({ sessions: [confirmed()] })
  db.tables.zoom_revocations = [row]
  let alerts = 0
  let zoomStatus = 500
  const restore = withZoom((url) => {
    if (url.includes('/v2/meetings/777')) return new Response(null, { status: zoomStatus })
    alerts++
  })
  try {
    const client = db as unknown as SupabaseClient
    eq((await processZoomRevocations(client))[0].status, 'pending')
    eq(row.attempts, 3)
    assert(row.alerted_at, 'admin alerted')
    assert(alerts > 0, 'alert sent')
    eq(db.tables.session_audit_logs.filter((l: any) => l.zoom_status === 'REVOKED').length, 0)
    eq(await processZoomRevocations(client), [], 'waits for the next attempt time')
    zoomStatus = 204
    eq((await processZoomRevocations(client, { nowMs: Date.now() + 3600e3 }))[0].status, 'done')
    eq(db.tables.session_audit_logs.filter((l: any) => l.zoom_status === 'REVOKED').length, 1)
  } finally { restore() }
})

Deno.test('Zoom delete queue keeps a meeting that already started, so its recording survives', async () => {
  const row = { meeting_id: '888', session_id: 'sess-r', status: 'pending', attempts: 0 }
  const db: any = createStatefulDb({ meetings: [{ meeting_id: '888', started_at: new Date().toISOString() }] })
  db.tables.zoom_revocations = [row]
  let deletes = 0
  const restore = withZoom((_u, init) => { if (init?.method === 'DELETE') deletes++; return undefined })
  try {
    eq((await processZoomRevocations(db as unknown as SupabaseClient))[0].status, 'kept_started')
    eq(deletes, 0)
  } finally { restore() }
})
