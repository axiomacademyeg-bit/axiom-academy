import { assert, assertEquals } from 'jsr:@std/assert@1'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { brain, brainContext } from '../functions/_shared/brain.ts'

type MockData = Record<string, Record<string, unknown>[] | undefined>

function makeMockDb(data: MockData, track: { updates?: Record<string, unknown>[]; inserts?: Record<string, unknown>[]; rpcs?: Array<{ fn: string; args: Record<string, unknown> }> } = {}) {
  return {
    rpc(fn: string, args: Record<string, unknown>) {
      track.rpcs?.push({ fn, args })
      return Promise.resolve({ data: { ok: true, action: 'propose', revision: 2 }, error: null })
    },
    from(table: string) {
      let rows = [...((data as Record<string, Record<string, unknown>[]>)[table] ?? [])]
      const chain: Record<string, any> = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          rows = rows.filter((r) => r[col] === val)
          return chain
        },
        in: (col: string, vals: unknown[]) => {
          rows = rows.filter((r) => vals.includes(r[col]))
          return chain
        },
        not: () => chain,
        is: () => chain,
        lt: (col: string, val: unknown) => {
          rows = rows.filter((r) => !r[col] || String(r[col]) < String(val))
          return chain
        },
        gt: (col: string, val: unknown) => {
          rows = rows.filter((r) => Boolean(r[col]) && String(r[col]) > String(val))
          return chain
        },
        gte: (col: string, val: unknown) => {
          rows = rows.filter((r) => !r[col] || String(r[col]) >= String(val))
          return chain
        },
        like: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        single: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        insert: (payload: Record<string, unknown>) => {
          track.inserts?.push({ table, payload })
          return {
            select: () => ({ single: () => Promise.resolve({ data: { id: 'new-id', ref: 1020, a_code: 'A-1020', ...payload }, error: null }) }),
            then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: payload, error: null }).then(resolve),
          }
        },
        upsert: (payload: Record<string, unknown>) => {
          track.inserts?.push({ table, payload })
          return Promise.resolve({ data: payload, error: null })
        },
        update: (payload: Record<string, unknown>) => {
          track.updates?.push({ table, payload })
          return chain
        },
        then(resolve: (v: unknown) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(resolve)
        },
      }
      return chain
    },
  } as unknown as SupabaseClient
}

Deno.test('brain: ignores standalone stickers and reactions without calling Claude or alerting admin', async () => {
  const inserts: Record<string, unknown>[] = []
  const db = makeMockDb({
    profiles: [{ id: 's-1', full_name: 'Mohamed Talha', role: 'student', phone: '+201024478945', timezone: 'Africa/Cairo' }],
  }, { inserts })
  const originalFetch = globalThis.fetch
  let claudeCalled = false
  globalThis.fetch = async () => {
    claudeCalled = true
    throw new Error('fetch should not be called for stickers')
  }
  try {
    const res = await brain(db, { id: 'wamid-sticker-1', from: '201024478945', type: 'sticker' }, 'tutoring')
    assertEquals(res.handled, true)
    assertEquals(res.replies.length, 0)
    assertEquals(res.actions.length, 0)
    assertEquals(claudeCalled, false)
  } finally {
    globalThis.fetch = originalFetch
    for (const k of ['OUTBOUND_REVIEW', 'ANTHROPIC_API_KEY', 'WHATSAPP_PHONE_ID', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
      Deno.env.delete(k)
    }
  }
})

Deno.test('brain: enforces Action-Before-Reply when model calls an action tool and send_reply in the same turn', async () => {
  const updates: Record<string, unknown>[] = []
  const db = makeMockDb({
    profiles: [{ id: 'st-1', full_name: 'Ahmed Ali', role: 'student', phone: '201000000001', timezone: 'Asia/Kuwait', email: null }],
    assistant_state: [{ key: 'chat_human_config', value: '{"debounce_ms":0}' }],
  }, { updates })

  const originalFetch = globalThis.fetch
  Deno.env.set('OUTBOUND_REVIEW', 'off')
  Deno.env.set('ANTHROPIC_API_KEY', 'test-key')
  Deno.env.set('WHATSAPP_PHONE_ID', 'test-phone')
  Deno.env.set('SUPABASE_URL', 'https://test.supabase.co')
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-key')

  let claudeTurn = 0
  const sentMessages: string[] = []
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (url === 'https://api.anthropic.com/v1/messages') {
      claudeTurn++
      const body = JSON.parse(String(init?.body))
      if (claudeTurn === 1) {
        // Model tries to call update_student_email AND send_reply in the same turn!
        return Response.json({
          stop_reason: 'tool_use',
          usage: { input_tokens: 100, output_tokens: 40 },
          content: [
            { type: 'tool_use', id: 'tu-1', name: 'update_student_email', input: { email: 'Ahmedali960930@gmail.com' } },
            { type: 'tool_use', id: 'tu-2', name: 'send_reply', input: { text: 'Early reply before tool result' } },
          ],
        })
      }
      // On turn 2, verify that send_reply was held on turn 1 and update_student_email succeeded
      const lastUserMsg = body.messages.at(-1)
      const results = lastUserMsg.content
      assert(results.some((r: any) => r.tool_use_id === 'tu-1' && String(r.content).includes('saved email ahmedali960930@gmail.com')), 'action tool executed on turn 1')
      assert(results.some((r: any) => r.tool_use_id === 'tu-2' && String(r.content).includes('held: send_reply was NOT sent yet')), 'send_reply held on turn 1')
      return Response.json({
        stop_reason: 'tool_use',
        usage: { input_tokens: 120, output_tokens: 30 },
        content: [
          { type: 'tool_use', id: 'tu-3', name: 'send_reply', input: { text: 'تمام يا أحمد، حفظت إيميلك بنجاح (UTC)' } },
        ],
      })
    }
    if (url.includes('graph.facebook.com')) {
      sentMessages.push(JSON.parse(String(init?.body)).text.body)
      return Response.json({ messages: [{ id: 'wa-out-1' }] })
    }
    if (url.includes('/rest/v1/')) return Response.json({})
    throw new Error(`Unexpected URL: ${url}`)
  }

  try {
    const res = await brain(db, { id: 'wamid-email-1', from: '201000000001', type: 'text', text: { body: 'Ahmedali960930@gmail.com' } }, 'tutoring')
    assertEquals(claudeTurn, 2, 'must take 2 turns so send_reply runs after action tool result')
    assertEquals(updates.some((u) => u.table === 'profiles' && (u.payload as any).email === 'ahmedali960930@gmail.com'), true)
    assertEquals(res.replies.length, 1)
    assert(!res.replies[0].includes('(UTC)'), 'strips raw (UTC) from student replies')
    assertEquals(sentMessages[0], 'تمام يا أحمد، حفظت إيميلك بنجاح')
  } finally {
    globalThis.fetch = originalFetch
    for (const k of ['OUTBOUND_REVIEW', 'ANTHROPIC_API_KEY', 'WHATSAPP_PHONE_ID', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
      Deno.env.delete(k)
    }
  }
})

Deno.test('brainContext: strict student vs tutor isolation and recent completed sessions included for students', async () => {
  const now = Date.now()
  const yesterday = new Date(now - 24 * 3600e3).toISOString()
  const tomorrow = new Date(now + 24 * 3600e3).toISOString()
  const db = makeMockDb({
    profiles: [
      { id: 'st-1', full_name: 'Ahmed Student', role: 'student', phone: '201000000001', timezone: 'Asia/Kuwait', email: 'a@b.com' },
      { id: 'tu-1', full_name: 'Dr. Salah Tutor', role: 'tutor', phone: '+201212608985', timezone: 'Africa/Cairo', email: null },
    ],
    subjects: [{ id: 'sub-1', title: 'Calculus II' }],
    sessions: [
      {
        id: 'sess-past', ref: 1010, student_id: 'st-1', tutor_id: 'tu-1', subject_id: 'sub-1',
        starts_at: yesterday, duration: 60, status: 'completed', schedule_state: 'confirmed',
        notes: '[2026-11-07 18:00] Integration by parts summary', notes_drive_id: 'drive-notes-1',
        recording_url: 'https://zoom.us/rec/share/calc-1010', recording_ready_at: yesterday,
        student_timezone: 'Asia/Kuwait',
      },
      {
        id: 'sess-open', ref: 1016, student_id: 'st-1', tutor_id: 'tu-1', subject_id: 'sub-1',
        starts_at: tomorrow, duration: 60, status: 'scheduled', lifecycle_state: 'TUTOR_OFFERED', schedule_state: 'awaiting_tutor',
        payment_state: 'link_sent', payment_amount: 75, payment_currency: 'AED', payment_url: 'https://pay.ziina.com/eng.eslammohamm/75aed',
        student_timezone: 'Asia/Kuwait',
      },
    ],
    assignments: [
      {
        id: 'asgn-13', ref: 13, a_code: 'A-1013', student_id: 'st-1', tutor_id: 'tu-1',
        title: 'Physics Lab', kind: 'assignment', status: 'assigned', lifecycle_state: 'AWAITING_STUDENT_PAYMENT',
        payment_collection_state: 'LINK_SENT', student_price_final: 180, currency: 'AED',
        ziina_payment_url: 'https://pay.ziina.com/eng.eslammohamm/180aed', due_at: tomorrow,
      },
    ],
    assignment_financials: [
      { assignment_id: 'asgn-13', tutor_price_proposed: 500, tutor_cost_agreed: 500 },
    ],
    tutor_memory: [{ tutor_id: 'tu-1', approved: 'نكلمه بلقب يا دكتور صلاح' }],
    assistant_rules: [
      { scope: 'student', contact_number: null, rule: 'Counter-offer rule', active: true },
      { scope: 'tutor', contact_number: null, rule: 'Answer tutor questions warmly first', active: true },
    ],
  })

  // 1) Student context check
  const studentCtx = await brainContext(db, '201000000001')
  assertEquals(studentCtx.role, 'student')
  assertEquals(studentCtx.recentCompletedSessions.length, 1)
  assertEquals(studentCtx.recentCompletedSessions[0].code, 'S-1010')
  assert(String(studentCtx.recentCompletedSessions[0].tutor_notes).includes('Integration by parts'))
  assertEquals(studentCtx.assignments[0].payment_url, 'https://pay.ziina.com/eng.eslammohamm/180aed')
  const studentDump = JSON.stringify(studentCtx)
  assert(!studentDump.includes('Dr. Salah'), 'student context must never contain tutor name')
  assert(!studentDump.includes('500'), 'student context must never contain tutor EGP cost')

  // 2) Tutor context check
  const tutorCtx = await brainContext(db, '201212608985')
  assertEquals(tutorCtx.role, 'tutor')
  assertEquals(tutorCtx.tutorMemory, 'نكلمه بلقب يا دكتور صلاح')
  assertEquals(tutorCtx.assignments[0].your_agreed_egp, 500)
  const tutorDump = JSON.stringify(tutorCtx)
  assert(!tutorDump.includes('180'), 'tutor context must never contain student AED price')
  assert(!tutorDump.includes('ziina'), 'tutor context must never contain Ziina link')
  assert(!tutorDump.includes('Ahmed Student'), 'tutor context must never contain student full name')
})

Deno.test('brain: tutor on Tutoring line can propose EGP price and never receives academy brand name', async () => {
  const tomorrow = new Date(Date.now() + 24 * 3600e3).toISOString()
  const db = makeMockDb({
    profiles: [{ id: 'tu-2', full_name: 'Ahmed Vodafone', role: 'tutor', phone: '+201010090026', timezone: 'Africa/Cairo' }],
    assignments: [{
      id: 'asgn-13', ref: 13, a_code: 'A-1013', student_id: 'st-1', tutor_id: 'tu-2',
      title: 'Circuit Analysis', kind: 'assignment', status: 'assigned', lifecycle_state: 'PENDING_TUTOR_PRICE',
      due_at: tomorrow, tutor_deadline: tomorrow, version: 2,
    }],
    assignment_financials: [{ assignment_id: 'asgn-13', tutor_price_proposed: null, tutor_cost_agreed: null }],
  })

  const originalFetch = globalThis.fetch
  Deno.env.set('ANTHROPIC_API_KEY', 'test-key')
  let capturedSystem = ''
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (url === 'https://api.anthropic.com/v1/messages') {
      const body = JSON.parse(String(init?.body))
      capturedSystem = body.system?.[0]?.text ?? ''
      return Response.json({
        stop_reason: 'tool_use',
        usage: { input_tokens: 100, output_tokens: 40 },
        content: [
          { type: 'tool_use', id: 'tu-price', name: 'tutor_propose_price', input: { assignment_id: 'asgn-13', amount_egp: 500, confirm: false } },
        ],
      })
    }
    throw new Error(`Unexpected URL in dryRun: ${url}`)
  }

  try {
    const res = await brain(db, { id: 'wamid-tutor-1', from: '201010090026', type: 'text', text: { body: '500' } }, 'tutoring', { dryRun: true })
    assertEquals(res.handled, true)
    assert(capturedSystem.includes('600 EGP per hour'), 'tutor prompt includes tutor session rate')
    assert(!capturedSystem.includes('alone 150'), 'tutor prompt never includes student AED rates')
    assertEquals(res.actions[0].tool, 'tutor_propose_price')
    assertEquals(res.actions[0].input.amount_egp, 500)
  } finally {
    globalThis.fetch = originalFetch
    for (const k of ['OUTBOUND_REVIEW', 'ANTHROPIC_API_KEY', 'WHATSAPP_PHONE_ID', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
      Deno.env.delete(k)
    }
  }
})
