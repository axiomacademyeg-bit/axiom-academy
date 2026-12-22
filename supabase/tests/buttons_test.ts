/* eslint-disable @typescript-eslint/no-explicit-any -- heterogeneous PostgREST fixtures and Meta payload assertions */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { ask, claimPress, interactive, MENUS, numbered, parsePayload, pressOf, templatePayload, type Question, type Sender } from '../functions/_shared/buttons.ts'
import { BUTTON_TEMPLATES } from '../functions/_shared/session-templates.ts'
function assert(value: unknown, message = 'assertion failed') { if (!value) throw new Error(message) }
const eq = (a: unknown, b: unknown, m = '') => assert(JSON.stringify(a) === JSON.stringify(b), `${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)

/** Fake Supabase: answers from `answer(table, op, filters)`, records writes. */
function fakeDb(answer: (table: string, op: string, f: Record<string, unknown>) => unknown) {
  const writes: { table: string; op: string; row: any }[] = []
  const db = { rpc: () => Promise.resolve({ data: {}, error: null }), from(table: string) {
    let op = 'select'; const f: Record<string, unknown> = {}
    const done = () => Promise.resolve({ data: answer(table, op, f) ?? null, error: null })
    const chain: any = new Proxy({}, { get(_t, k: string) {
      if (k === 'then') return (a: any, b: any) => done().then(a, b)
      if (k === 'single' || k === 'maybeSingle') return () => done()
      if (['insert', 'update', 'upsert', 'delete'].includes(k)) return (row: any) => { op = k; writes.push({ table, op: k, row }); return chain }
      return (a: string, b: unknown) => { if (typeof a === 'string') f[`${k}:${a}`] = b; return chain }
    } })
    return chain
  } } as unknown as SupabaseClient
  return { db, writes }
}

Deno.test('WhatsApp limits: ≤3 reply buttons with titles ≤20, lists ≤10 rows with titles ≤24, ids ≤256', () => {
  for (const [kind, menu] of Object.entries(MENUS)) {
    const p: any = interactive('974', 'abcdef123456', 'Body', menu.choices, menu.list)
    if (p.interactive.type === 'button') {
      assert(p.interactive.action.buttons.length <= 3, kind)
      for (const b of p.interactive.action.buttons) assert(b.reply.title.length <= 20 && b.reply.id.length <= 256, `${kind} ${b.reply.title}`)
    } else for (const r of p.interactive.action.sections[0].rows) assert(r.title.length <= 24 && r.id.length <= 200, kind)
  }
})

Deno.test('Each quick-reply template has the same buttons, in the same order, as its menu', () => {
  for (const [kind, menu] of Object.entries(MENUS)) {
    if (!menu.template) continue
    const tpls = BUTTON_TEMPLATES.filter((t: any) => t.name === menu.template)
    assert(tpls.length, `${kind}: template missing`)
    for (const t of tpls as any[]) {
      const buttons = t.components[1].buttons
      eq(buttons.length, kind === 'offer_tutor' ? 2 : menu.choices.length, `${t.name}/${t.language}`)
      for (const b of buttons) assert(b.text.length <= 25, b.text)
      const text: string = t.components[0].text
      assert(!/^\{\{|\}\}$/.test(text.trim()), `${t.name}: variable at start/end`)
    }
  }
})

Deno.test('Presses are read from reply buttons, list rows and template quick replies', () => {
  eq(pressOf({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'q:abcdef123456:confirm' } } }), { qid: 'abcdef123456', choice: 'confirm' })
  eq(pressOf({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'q:abcdef123456:notes' } } }), { qid: 'abcdef123456', choice: 'notes' })
  eq(pressOf({ type: 'button', button: { payload: 'q:abcdef123456:wait', text: 'Wait' } }), { qid: 'abcdef123456', choice: 'wait' })
  eq(pressOf({ type: 'text', text: { body: '1' } }), null); eq(parsePayload('q:x:1'), null)
  const t: any = templatePayload('974', 'tutor_student_left_btn', 'ar', 'abcdef123456', ['Maths\nline', 'S-1'], MENUS.student_choice.choices)
  eq(t.template.components.slice(1).map((c: any) => c.parameters[0].payload), ['q:abcdef123456:wait', 'q:abcdef123456:link', 'q:abcdef123456:end'])
  assert(!t.template.components[0].parameters[0].text.includes('\n'), 'no new lines in template params')
})

Deno.test('Text fallback numbers the same choices people can type', () => {
  eq(numbered('هل في مشكلة؟', MENUS.early_end.choices, 'tutor'), 'هل في مشكلة؟\n\n1️⃣ مشكلة - رابط جديد\n2️⃣ الحصة خلصت\nرد بالرقم.')
  eq(MENUS.early_end.choices.map((c) => c.typed), ['1', '2']); eq(MENUS.student_choice.choices.map((c) => c.typed), ['1', '2', '3'])
})

function sender(opts: { window: boolean; interactiveOk?: boolean; templateLangs?: string[] }) {
  const sent: any[] = []
  const s: Sender = {
    windowPhone: async () => opts.window ? 'PHONE' : null,
    post: async (p) => { sent.push(p); return p.type === 'interactive' ? (opts.interactiveOk === false ? { id: null, error: 'x' } : { id: 'wamid.i' })
      : p.type === 'template' ? ((opts.templateLangs ?? ['ar', 'en']).includes((p as any).template.language.code) ? { id: 'wamid.t' } : { id: null, error: 'Template not approved' }) : { id: null } },
    text: async (_to, body) => { sent.push({ type: 'text', body }); return { id: 'wamid.x' } },
  }
  return { s, sent }
}

Deno.test('Inside the window: interactive; if refused: numbered text. Outside: template (Arabic, then English); admin English only', async () => {
  const { db } = fakeDb(() => null)
  const a = sender({ window: true }); eq((await ask(db, a.s, { to: '974', party: 'tutor', kind: 'early_end', body: 'Q', templateParams: ['M', 'S-1'] })).via, 'interactive')
  const b = sender({ window: true, interactiveOk: false }); const rb = await ask(db, b.s, { to: '974', party: 'tutor', kind: 'early_end', body: 'Q', templateParams: ['M', 'S-1'] })
  eq(rb.via, 'text'); assert(b.sent.at(-1).body.includes('1️⃣'))
  const c = sender({ window: false, templateLangs: ['en'] }); const rc = await ask(db, c.s, { to: '974', party: 'student', kind: 'offer_student', body: 'Q', templateParams: ['t', 'r'] })
  eq(rc.via, 'template_en'); eq(c.sent.map((p) => p.template.language.code), ['ar', 'en'])
  const d = sender({ window: false }); await ask(db, d.s, { to: '974', party: 'admin', kind: 'admin_review', body: 'Q', templateParams: ['S-1', 'x'] })
  eq(d.sent.map((p) => p.template.language.code), ['en'])
})

const question = (over: Partial<Question> = {}): Question => ({ id: 'abcdef123456', kind: 'early_end', session_id: 's', party: 'tutor', to_number: '201000000001', ref: {}, wa_message_id: 'wamid.q', expires_at: new Date(Date.now() + 3600e3).toISOString(), answered_at: null, answer: null, ...over })
const claimDb = (q: Question | null, winsUpdate = true) => fakeDb((table, op) => table === 'wa_questions' ? (op === 'select' ? q : op === 'update' ? (winsUpdate ? [{ id: q?.id }] : []) : null) : null)

Deno.test('Press: valid → accepted once; repeat → duplicate; logged each time', async () => {
  const { db, writes } = claimDb(question())
  const r = await claimPress(db, { qid: 'abcdef123456', choice: 'problem' }, '201000000001', async () => true)
  eq(r.status, 'ok'); eq(r.choice?.typed, '1')
  const { db: db2 } = claimDb(question({ answered_at: new Date().toISOString() }))
  eq((await claimPress(db2, { qid: 'abcdef123456', choice: 'problem' }, '201000000001', async () => true)).status, 'duplicate')
  const { db: db3 } = claimDb(question(), false)
  eq((await claimPress(db3, { qid: 'abcdef123456', choice: 'problem' }, '201000000001', async () => true)).status, 'duplicate', 'lost the race = duplicate')
  assert(writes.some((w) => w.table === 'chat_mode_log' && w.row.event === 'button'))
})

Deno.test('Press: changed state, past expiry, unknown question, wrong person or unknown choice → expired', async () => {
  for (const [q, valid, from, choice] of [
    [question(), false, '201000000001', 'problem'], [question({ expires_at: new Date(Date.now() - 1000).toISOString() }), true, '201000000001', 'problem'],
    [null, true, '201000000001', 'problem'], [question(), true, '97455550000', 'problem'], [question(), true, '201000000001', 'nonsense'],
  ] as const) {
    const { db } = claimDb(q as Question | null)
    eq((await claimPress(db, { qid: 'abcdef123456', choice: choice as string }, from as string, async () => valid as boolean)).status, 'expired')
  }
})

// ── Every button, end to end through handlePress ──
type Case = { kind: Question['kind']; party: Question['party']; choice: string; feed?: string; reply?: RegExp; admin?: RegExp; review?: string }
const CASES: Case[] = [
  { kind: 'offer_student', party: 'student', choice: 'confirm', feed: 'موافق' },
  { kind: 'offer_student', party: 'student', choice: 'suggest', reply: /اكتب اليوم والساعة/ },
  { kind: 'offer_tutor', party: 'tutor', choice: 'accept', feed: 'موافق' },
  // Tutor Suggest now uses the stateful picker integration suite.
  { kind: 'reminder', party: 'student', choice: 'join', reply: /zoom\.us\/w\/STUDENT/ },
  { kind: 'reminder', party: 'student', choice: 'change', reply: /هنتواصل معاك/, admin: /S-1042.*change the time/s },
  { kind: 'reminder', party: 'student', choice: 'problem' },
  { kind: 'student_problem', party: 'student', choice: 'link', reply: /zoom\.us\/w\/STUDENT/ },
  { kind: 'student_problem', party: 'student', choice: 'support', reply: /الدعم/, admin: /S-1042.*التواصل مع الدعم/s },
  { kind: 'student_menu', party: 'student', choice: 'notes', reply: /ملاحظات الحصة/ },
  { kind: 'student_menu', party: 'student', choice: 'recording', reply: /rec\/ONE/ },
  { kind: 'student_menu', party: 'student', choice: 'ask', reply: /اكتب سؤالك للمدرّس/ },
  { kind: 'student_menu', party: 'student', choice: 'book', reply: /dashboard\/book/ },
  { kind: 'early_end', party: 'tutor', choice: 'problem', feed: '1' },
  { kind: 'early_end', party: 'tutor', choice: 'finished', feed: '2' },
  { kind: 'student_choice', party: 'tutor', choice: 'wait', feed: '1' },
  { kind: 'student_choice', party: 'tutor', choice: 'link', feed: '2' },
  { kind: 'student_choice', party: 'tutor', choice: 'end', feed: '3' },
  { kind: 'tutor_end', party: 'tutor', choice: 'notes', reply: /ابعت الملاحظات/ },
  { kind: 'tutor_end', party: 'tutor', choice: 'problem', reply: /اكتب المشكلة/, admin: /S-1042.*Report a problem/s },
  { kind: 'admin_agreement', party: 'admin', choice: 'approve' },
  { kind: 'admin_agreement', party: 'admin', choice: 'reject' },
  { kind: 'admin_review', party: 'admin', choice: 'makeup', reply: /S-1042: Make-up/, review: 'makeup' },
  { kind: 'admin_review', party: 'admin', choice: 'finished', reply: /notes requested/, review: 'finished' },
  { kind: 'admin_review', party: 'admin', choice: 'cancelled', reply: /S-1042: Cancel/, review: 'cancelled' },
]
for (const c of CASES) Deno.test(`Button ${c.kind} → ${c.choice}`, async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const from = c.party === 'tutor' ? '201000000001' : c.party === 'admin' ? '201999999999' : '97455551234'
  const q = question({ kind: c.kind, party: c.party, to_number: from, ref: { revision: 2, at: 'SLOT', incident_id: 7, step: 'asked' } })
  const { db, writes } = fakeDb((table, op, f) => {
    if (table === 'wa_questions') return op === 'select' ? q : op === 'update' ? [{ id: q.id }] : null
    if (table === 'sessions') return { admin_approval_status: 'APPROVED', admin_approved_by: 'admin', admin_approved_at: new Date().toISOString(), admin_approval_revision: 2, id: 's', ref: 1042, status: c.kind === 'admin_review' ? 'needs_review' : 'scheduled', schedule_state: c.kind === 'admin_agreement' ? 'agreed' : 'confirmed', starts_at: new Date().toISOString(), duration: 60,
      zoom_link: 'https://zoom.us/w/STUDENT?tk=1', notes: 'Covered entropy', notes_drive_id: 'DRIVE1', recording_url: 'https://zoom.us/rec/ONE' }
    if (table === 'session_coordination') return { state: c.kind === 'admin_agreement' ? 'agreed' : 'open', revision: 2, proposed_at: 'SLOT', expected_party: c.party }
    if (table === 'session_incidents') return { id: 7, step: 'asked', status: 'open' }
    if (table === 'session_meetings') return [{ part: 1, recording_url: 'https://zoom.us/rec/ONE' }]
    if (table === 'files') return []
    if (table === 'profiles') return f['eq:role'] ? [{ phone: '+201999999999' }] : { phone: '+201999999999' }
    if (table === 'whatsapp_inbox') return [{ id: 1 }]
    return op === 'select' ? null : null
  })
  const replies: string[] = [], waBodies: string[] = [], reviews: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_u: string, init?: RequestInit) => { waBodies.push(String(init?.body)); return Response.json({ messages: [{ id: 'w' }] }) }) as typeof fetch
  try {
    const { handlePress } = await import('../functions/_shared/session-buttons.ts')
    const m = { from, id: 'wamid.in', type: 'interactive', interactive: { button_reply: { id: `q:${q.id}:${c.choice}` } } }
    const r: any = await handlePress(db, m, { reply: async (_to, _p, body) => { replies.push(body) }, review: async (_sid, ch) => { reviews.push(ch); return { ok: true } }, rejoin: async () => null })
    if (c.feed) { eq(r.feed.type, 'text'); eq(r.feed.text.body, c.feed); eq(r.feed.context.id, 'wamid.q', 'quotes our question') }
    else assert(r.handled, 'handled')
    if (c.reply) assert(replies.some((x) => c.reply!.test(x)), `reply: ${replies.join(' | ')}`)
    if (c.admin) assert(waBodies.some((x) => c.admin!.test(x)), 'admin alerted')
    if (c.review) eq(reviews, [c.review])
    if (c.kind === 'reminder' && c.choice === 'problem') assert(writes.some((w) => w.table === 'wa_questions' && w.op === 'insert' && w.row.kind === 'student_problem'), 'problem menu sent')
    if (c.kind === 'student_menu' && c.choice === 'ask') assert(writes.some((w) => w.table === 'wa_questions' && w.row.kind === 'ask_tutor'))
  } finally { globalThis.fetch = orig }
})

Deno.test('Old offer (newer round) and a closed incident → "expired" message, nothing done', async () => {
  for (const [kind, table, row] of [['offer_student', 'session_coordination', { state: 'open', revision: 3, expected_party: 'student' }], ['early_end', 'session_incidents', { id: 7, step: 'escalated', status: 'open' }]] as const) {
    const q = question({ kind: kind as Question['kind'], party: kind === 'early_end' ? 'tutor' : 'student', to_number: '201000000001', ref: { revision: 2, at: 'SLOT', incident_id: 7, step: 'asked' } })
    const { db } = fakeDb((t, op) => t === 'wa_questions' ? (op === 'select' ? q : [{ id: q.id }]) : t === table ? row : null)
    const replies: string[] = []
    const { handlePress } = await import('../functions/_shared/session-buttons.ts')
    const r: any = await handlePress(db, { from: '201000000001', type: 'button', button: { payload: `q:${q.id}:${kind === 'early_end' ? 'problem' : 'confirm'}` } }, { reply: async (_t, _p, b) => { replies.push(b) } })
    assert(r.handled && replies[0].includes('انتهت صلاحيته'), kind)
  }
})

// ── Request buttons vs decision buttons ──
Deno.test('Request buttons are marked; decisions are not', () => {
  const repeat = Object.entries(MENUS).flatMap(([k, m]) => m.choices.filter((c) => c.repeat).map((c) => `${k}:${c.id}`))
  for (const id of ['reminder:join', 'student_problem:link', 'student_menu:notes', 'student_menu:recording', 'tutor_end:notes']) assert(repeat.includes(id), id)
  for (const id of ['offer_student:confirm', 'offer_tutor:accept', 'admin_agreement:approve', 'admin_agreement:reject', 'reminder:change', 'early_end:problem', 'early_end:finished',
    'student_choice:wait', 'student_choice:link', 'student_choice:end', 'admin_review:makeup', 'admin_review:finished', 'admin_review:cancelled']) assert(!repeat.includes(id), id)
})

Deno.test('Request button: answered every press (even after earlier answers); a tap within 5 s is swallowed', async () => {
  const q = question({ kind: 'reminder', party: 'student', to_number: '97455551234', answered_at: new Date().toISOString() })
  let lastPress: number | null = null
  const { db } = fakeDb((table, op) => {
    if (table !== 'wa_questions') return null
    if (op === 'select') return q
    if (op === 'update') { if (lastPress !== null && Date.now() - lastPress < 5000) return []; lastPress = Date.now(); return [{ id: q.id }] }
    return null
  })
  eq((await claimPress(db, { qid: q.id, choice: 'join' }, '97455551234', async () => true)).status, 'ok')
  eq((await claimPress(db, { qid: q.id, choice: 'join' }, '97455551234', async () => true)).status, 'rapid')
  lastPress = Date.now() - 6000
  eq((await claimPress(db, { qid: q.id, choice: 'join' }, '97455551234', async () => true)).status, 'ok', 'later press answered again')
})

Deno.test('Decision button: still "already received" on a second press', async () => {
  const { db } = claimDb(question({ kind: 'admin_review', party: 'admin', to_number: '201999999999', answered_at: new Date().toISOString() }))
  eq((await claimPress(db, { qid: 'abcdef123456', choice: 'makeup' }, '201999999999', async () => true)).status, 'duplicate')
})

for (const scenario of ['newest link', 'finished'] as const) Deno.test(`Join session: ${scenario}`, async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const q = question({ kind: 'reminder', party: 'student', to_number: '97455551234' })
  const { db, writes } = fakeDb((table, op) => {
    if (table === 'wa_questions') return op === 'select' ? q : [{ id: q.id }]
    if (table === 'sessions') return { admin_approval_status: 'APPROVED', admin_approved_by: 'admin', admin_approved_at: new Date().toISOString(), admin_approval_revision: 2, id: 's', ref: 1042, status: scenario === 'finished' ? 'completed' : 'scheduled', finished_at: scenario === 'finished' ? new Date().toISOString() : null,
      starts_at: new Date().toISOString(), duration: 60, zoom_link: 'https://zoom.us/w/NEWEST?tk=2', replacement_links: 1 }
    if (table === 'whatsapp_inbox') return [{ id: 1 }]
    return null
  })
  const replies: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ messages: [{ id: 'w' }] })) as typeof fetch
  try {
    const { handlePress } = await import('../functions/_shared/session-buttons.ts')
    await handlePress(db, { from: '97455551234', type: 'interactive', interactive: { button_reply: { id: `q:${q.id}:join` } } }, { reply: async (_t, _p, b) => { replies.push(b) } })
    if (scenario === 'newest link') assert(replies.some((r) => r.includes('NEWEST')), replies.join('|'))
    else { assert(!replies.some((r) => r.includes('zoom.us')), 'no link after finish'); assert(writes.some((w) => w.table === 'wa_questions' && w.op === 'insert' && w.row.kind === 'student_menu'), 'Notes/Recording menu offered') }
  } finally { globalThis.fetch = orig }
})

Deno.test('"Change time" after the session finished → expired', async () => {
  const q = question({ kind: 'reminder', party: 'student', to_number: '97455551234' })
  const { db } = fakeDb((table, op) => table === 'wa_questions' ? (op === 'select' ? q : [{ id: q.id }]) : table === 'sessions' ? { status: 'completed', finished_at: new Date().toISOString(), starts_at: new Date().toISOString(), duration: 60 } : null)
  const { validity } = await import('../functions/_shared/session-buttons.ts')
  eq((await claimPress(db, { qid: q.id, choice: 'change' }, '97455551234', validity(db))).status, 'expired')
})

Deno.test('Time offer: if Meta refuses the buttons, the offer goes out in its own wording (typed "موافق" still works)', async () => {
  const { db } = fakeDb(() => null)
  const b = sender({ window: true, interactiveOk: false })
  const r = await ask(db, b.s, { to: '974', party: 'tutor', kind: 'offer_tutor', body: 'Offer', fallbackText: 'Session request … reply Yes', templateParams: ['t', 'r'] })
  eq(r.via, 'text'); eq(b.sent.at(-1).body, 'Session request … reply Yes')
})

Deno.test('Notes request (after "نهيت" or "Session finished") carries Upload notes / Report a problem', async () => {
  Deno.env.set('WHATSAPP_PHONE_ID', 'neutral')
  const { db, writes } = fakeDb((table, op, f) => table === 'sessions' ? { ref: 1042, subject_id: null } : table === 'whatsapp_inbox' ? [{ id: 1 }] : table === 'profiles' && f['eq:role'] ? [] : op === 'select' ? null : null)
  const sent: any[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_u: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ messages: [{ id: 'w' }] }) }) as typeof fetch
  try {
    const { notesRequest } = await import('../functions/_shared/session-disruption.ts')
    await notesRequest(db, 's', '201000000001')
    const msg = sent.find((p) => p.type === 'interactive')
    assert(msg, 'interactive sent'); eq(msg.interactive.action.buttons.map((b: any) => b.reply.id.split(':')[2]), ['notes', 'problem'])
    assert(writes.some((w) => w.table === 'wa_questions' && w.row.kind === 'tutor_end'))
  } finally { globalThis.fetch = orig }
})

Deno.test('Tutor first offer outside the window uses its dedicated template and tracks the message', async () => {
  const { db, writes } = fakeDb(() => null)
  const a = sender({ window: false })
  await ask(db, a.s, { to: '201000', party: 'tutor', kind: 'offer_tutor', body: 'Offer', template: 'tutor_new_session_btn', templateParams: ['Tutor', 'Maths', 'Sara', 'Friday', '60', 'https://drive.google.com'] })
  eq(a.sent[0].template.name, 'tutor_new_session_btn')
  eq(a.sent[0].template.components.slice(1).map((b: any) => b.parameters[0].payload.split(':')[2]), ['accept', 'suggest'])
  assert(writes.some(w => w.table === 'wa_message_status' && w.row.wa_message_id === 'wamid.t'))
})

Deno.test('An uncertain send does not retry through text or a second template language', async () => {
  const { db } = fakeDb(() => null)
  for (const window of [true, false]) {
    let calls = 0
    const s: Sender = { windowPhone: async () => window ? 'PHONE' : null,
      post: async () => { calls++; return { id: null } },
      text: async () => { calls++; return { id: 'unexpected' } } }
    const result = await ask(db, s, { to: '201000', party: 'tutor', kind: 'offer_tutor', body: 'Offer', templateParams: ['Friday', 'S-1'] })
    assert(!result.id && calls === 1, 'uncertain delivery cannot be resent blindly')
  }
})
