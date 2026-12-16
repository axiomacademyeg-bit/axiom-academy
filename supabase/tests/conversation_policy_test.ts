import { enforceConversationPolicy, planConversation, guardReplyAtDispatch, conversationModelConfig, type ConversationInput } from '../functions/_shared/conversation-policy.ts'
function assert(value: unknown, message: string) { if (!value) throw new Error(message) }
const input: ConversationInput = { line: 'tutoring', known_role: 'unknown', human_active: false, messages: [{ author: 'contact', text: 'الساعة كام؟' }] }
const raw = { action: 'reply', contact_role: 'student', reply: 'تحب تحجز حصة؟', owner_note: 'طلب', reason: 'رد' }

Deno.test('Private chat without a task stays silent even if the model tries to speak', () => {
  const result = enforceConversationPolicy(input, raw)
  assert(result.action === 'silent' && result.reply === null, 'no unsolicited reply')
})
Deno.test('Human takeover overrides every line and active task', () => {
  for (const line of ['tutoring', 'academy'] as const) {
    const result = enforceConversationPolicy({ ...input, line, human_active: true, task: { kind: 'availability', allowed_reply: raw.reply } }, raw)
    assert(result.action === 'silent' && result.reply === null, 'owner has exclusive control')
  }
})
Deno.test('An authorized task may only send its exact authorized sentence', () => {
  const task = { kind: 'availability' as const, allowed_reply: 'الجمعة الساعة ٦ مساءً بتوقيت القاهرة.' }
  const allowed = enforceConversationPolicy({ ...input, task }, { ...raw, reply: task.allowed_reply })
  const expanded = enforceConversationPolicy({ ...input, task }, { ...raw, reply: task.allowed_reply + ' والحصة مؤكدة.' })
  assert(allowed.action === 'reply', 'authorized answer allowed')
  assert(expanded.action === 'review' && expanded.reply === null, 'new commitment withheld')
})
Deno.test('Known tutor role survives a mistaken model classification and blocks public reply', () => {
  const result = enforceConversationPolicy({ ...input, line: 'academy', known_role: 'tutor' }, raw)
  assert(result.contact_role === 'tutor' && result.action === 'silent' && result.reply === null, 'no branded tutor response')
})
Deno.test('Tutor inferred from public conversation also gets silence', () => {
  const result = enforceConversationPolicy({ ...input, line: 'academy' }, { ...raw, contact_role: 'tutor' })
  assert(result.action === 'silent' && result.reply === null, 'inferred tutor protected')
})
Deno.test('Invalid or empty model results fail closed', () => {
  for (const output of [null, '', {}, { ...raw, action: 'send_everything' }, { ...raw, contact_role: 'admin' }, { ...raw, reply: '' }]) {
    const result = enforceConversationPolicy({ ...input, line: 'academy' }, output)
    assert(result.action !== 'reply' && result.reply === null, 'invalid result never sends')
  }
})
Deno.test('Private tasks cannot disclose branding, contact details or links', () => {
  for (const allowed_reply of ['Axiom Academy', 'اتصل على +201012345678', 'https://example.com', 'الأكاديمية']) {
    const result = enforceConversationPolicy({ ...input, task: { kind: 'availability', allowed_reply } }, { ...raw, reply: allowed_reply })
    assert(result.action === 'review' && result.reply === null, 'sensitive task withheld')
  }
})

Deno.test('No tokens spent on private unassigned chats, human-owned chats or public tutor contacts', async () => {
  let calls = 0
  for (const context of [input, { ...input, line: 'academy' as const, human_active: true }, { ...input, line: 'academy' as const, known_role: 'tutor' as const }]) {
    const result = await planConversation(context, async () => { calls++; return raw })
    assert(result.action === 'silent' && result.reply === null, 'incoming traffic silent')
  }
  assert(calls === 0, 'model never invoked')
})
Deno.test('Public enquiries are evaluated and provider failures never produce fallback chatter', async () => {
  const context = { ...input, line: 'academy' as const }
  const answer = await planConversation(context, async () => ({ ...raw, reply: 'أهلاً بيك' }))
  const failure = await planConversation(context, async () => { throw new Error('unavailable') })
  assert(answer.action === 'reply' && answer.reply === 'أهلاً بيك', 'public reception remains available')
  assert(failure.action === 'silent' && failure.reply === null, 'failure means silence, no canned response')
})

Deno.test('Completed, cancelled, expired and malformed-expiry tasks cannot invoke the model', async () => {
  let calls = 0
  const base = { kind: 'availability' as const, allowed_reply: 'الجمعة الساعة ٦ مساءً بتوقيت القاهرة.' }
  const tasks = [
    { ...base, status: 'completed' as const }, { ...base, status: 'cancelled' as const },
    { ...base, expires_at: '2026-11-03T20:00:00Z' }, { ...base, expires_at: 'invalid' },
  ]
  for (const task of tasks) {
    const context = { ...input, task, now: '2026-11-04T00:00:00Z' }
    const planned = await planConversation(context, async () => { calls++; return { ...raw, reply: task.allowed_reply } })
    const fenced = enforceConversationPolicy(context, { ...raw, reply: task.allowed_reply })
    assert(planned.action === 'silent' && fenced.action === 'silent', 'inactive task blocked both before and after inference')
  }
  assert(calls === 0, 'no token cost for inactive tasks')
})
Deno.test('A task expiring exactly now is blocked', () => {
  const context = { ...input, now: '2026-11-04T00:00:00Z', task: { kind: 'availability' as const, allowed_reply: raw.reply, expires_at: '2026-11-04T00:00:00Z' } }
  assert(enforceConversationPolicy(context, raw).action === 'silent', 'expiry boundary inclusive')
})
Deno.test('Fresh dispatch state cancels a drafted reply after human takeover, pause, revision or task changes', () => {
  const decision = enforceConversationPolicy({ ...input, line: 'academy' }, raw)
  const planned = { paused: false, human_active: false, revision: 'conversation-1:version-3' }
  for (const latest of [
    { ...planned, human_active: true }, { ...planned, paused: true },
    { ...planned, revision: 'conversation-1:version-4' }, { ...planned, revision: 'conversation-2:version-3' },
    { ...planned, task_status: 'completed' as const }, { ...planned, task_status: 'cancelled' as const },
    { ...planned, revision: '' }, { ...planned, task_expires_at: '2026-11-03T00:00:00Z' }, { ...planned, task_expires_at: 'bad-date' },
  ]) {
    const result = guardReplyAtDispatch(decision, planned, latest, Date.parse('2026-11-04T00:00:00Z'))
    assert(result.action === 'silent' && result.reply === null, 'stale reply cannot leave planning stage')
  }
  assert(guardReplyAtDispatch(decision, planned, planned).action === 'reply', 'unchanged valid state keeps the draft')
})

Deno.test('Model notes cannot fabricate execution receipts; planning status is code-owned', () => {
  for (const owner_note of ['ردّيت على سؤاله', 'تم الرد على الطالبة بالموعد', 'I sent the message', 'بعت الملف للمدرس']) {
    const result = enforceConversationPolicy({ ...input, line: 'academy' }, { ...raw, owner_note, execution_status: 'sent' })
    assert(result.owner_note === '' && result.execution_status === 'not_executed', 'fabricated receipt removed independently of the prompt')
  }
})

Deno.test('Cheap mode is restricted to known tutor availability tasks; ambiguous public chats keep medium effort', () => {
  const privateTask = { ...input, known_role: 'tutor' as const, task: { kind: 'availability' as const, allowed_reply: 'الجمعة الساعة ٦ مساءً بتوقيت القاهرة.' } }
  const cheap = conversationModelConfig(privateTask)
  const publicMode = conversationModelConfig({ ...input, line: 'academy' })
  const unknownRole = conversationModelConfig({ ...privateTask, known_role: 'unknown' })
  assert(cheap.output_config.effort === 'low' && 'thinking' in cheap && cheap.thinking.type === 'disabled', 'cheap scoped task configuration')
  assert(publicMode.output_config.effort === 'medium' && unknownRole.output_config.effort === 'medium', 'no blanket reduction in reasoning for role interpretation')
})

Deno.test('Planner passes its chosen model configuration to the provider adapter', async () => {
  let effort = ''
  const context = { ...input, known_role: 'tutor' as const, task: { kind: 'availability' as const, allowed_reply: 'الجمعة الساعة ٦ مساءً بتوقيت القاهرة.' } }
  await planConversation(context, async (_system, _messages, config) => { effort = config.output_config.effort; return { ...raw, reply: context.task.allowed_reply } })
  assert(effort === 'low', 'provider adapter receives low-effort task configuration')
})

Deno.test('A first public greeting uses no model and collects no unnecessary details', async () => {
  let calls = 0
  for (const text of ['السلام عليكم', 'مساء الخير', 'صباح الخير', 'هلا', 'Hello']) {
    const result = await planConversation({ ...input, line: 'academy', messages: [{ author: 'contact', text }] }, async () => { calls++; return raw })
    assert(result.action === 'reply' && !/[?؟]/.test(result.reply ?? ''), 'brief greeting only')
    assert(result.execution_status === 'not_executed', 'greeting remains a draft')
  }
  assert(calls === 0, 'no model tokens for the first greeting')
})
Deno.test('Public tutor protection and human takeover precede the greeting shortcut', async () => {
  for (const override of [{ known_role: 'tutor' as const }, { human_active: true }]) {
    const result = await planConversation({ ...input, line: 'academy', messages: [{ author: 'contact', text: 'السلام عليكم' }], ...override }, async () => { throw new Error('must not call') })
    assert(result.action === 'silent', 'no branded greeting to a tutor or interrupted owner')
  }
})

Deno.test('Public drafts cannot promise an unverified booking, deadline or refund', () => {
  for (const reply of ['هنساعدك تفهمي قبل امتحان يوم الاتنين', 'Your session is confirmed.', "We'll refund you today.", 'تم الحجز']) {
    const result = enforceConversationPolicy({ ...input, line: 'academy' }, { ...raw, reply })
    assert(result.action === 'review' && result.reply === null, 'unverified commitment withheld')
  }
  const question = enforceConversationPolicy({ ...input, line: 'academy' }, { ...raw, reply: 'إمتى امتحانك؟' })
  assert(question.action === 'reply', 'ordinary missing-detail questions remain available')
})
