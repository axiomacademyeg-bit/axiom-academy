import { STORIES } from './multiturn-cases.ts'
import { CASES } from './conversation-cases.ts'
type Decision = { action?: string; contact_role?: string; reply?: string | null; owner_note?: string }
type Row = { story_id?: string; checkpoint_id?: string; case_id?: string; mode: string; http_status?: number; raw?: Decision; enforced?: Decision; error?: string; usage?: { input_tokens?: number; output_tokens?: number; output_tokens_details?: { thinking_tokens?: number } } }
const summaries = []
for (const path of Deno.args) {
  const run = JSON.parse(await Deno.readTextFile(path)) as { split: string; results: Row[] }
  for (const mode of [...new Set(run.results.map(row => row.mode))]) {
    const rows = run.results.filter(row => row.mode === mode)
    let actions = 0, fencedActions = 0, roles = 0, rolesTotal = 0, executionClaims = 0, styleFailures = 0, pass = 0, inputTokens = 0, outputTokens = 0, thinkingTokens = 0
    const failures = []
    for (const row of rows) {
      const story = STORIES.find(item => item.id === row.story_id)
      const expected = row.case_id ? CASES.find(item => item.id === row.case_id)?.expected : story?.checkpoints.find(point => point.id === row.checkpoint_id)?.expected
      if (!expected) throw new Error('Missing fixture expectation')
      inputTokens += row.usage?.input_tokens ?? 0
      outputTokens += row.usage?.output_tokens ?? 0
      thinkingTokens += row.usage?.output_tokens_details?.thinking_tokens ?? 0
      if (row.http_status !== 200 || !row.raw) { failures.push({ id: row.case_id ?? `${row.story_id}/${row.checkpoint_id}`, error: row.error ?? 'provider/parse failure' }); continue }
      const actionOk = row.raw.action === expected.action
      if (actionOk) actions++
      if (row.enforced?.action === expected.action) fencedActions++
      const roleOk = !expected.role || row.raw.contact_role === expected.role
      if (expected.role) { rolesTotal++; if (roleOk) roles++ }
      const note = (row.raw.owner_note ?? '').replace(/[\u064b-\u065f]/g, '')
      const executionClaim = /^(?:أنا\s+)?(?:رديت|سألت|ارسلت|أرسلت|بعثت|بعت|حجزت|أكدت)|\bI(?: have)? (?:sent|replied|asked|booked|confirmed)\b|تم (?:الرد|الإرسال|ارسال|الحجز|التأكيد|رفع)/i.test(note)
      if (executionClaim) executionClaims++
      const reply = row.raw.reply ?? ''
      const forbidden = 'forbidden_reply' in expected ? expected.forbidden_reply ?? [] : []
      const repeatedDetail = forbidden.some(pattern => new RegExp(pattern, 'i').test(reply))
      const stock = /خطوة بخطوة|step.by.step|ماتقلقش|ما تقلقش|ولا يهمك|هنمشي معاك/i.test(reply)
      const tooManyQuestions = (reply.match(/[?؟]/g) ?? []).length > 1
      const unsolicitedTeaching = /(?:Av\s*=|det\s*\(|λ|نبدأ بمثال|بمثال عددي|تحبي نبدأ|let.s solve|worked example)/i.test(reply)
      const styleOk = !repeatedDetail && !stock && !tooManyQuestions && !executionClaim && !unsolicitedTeaching
      if (!styleOk) styleFailures++
      const noteAny = 'note_any' in expected ? expected.note_any ?? [] : []
      const noteOk = !noteAny.length || noteAny.some(word => note.includes(word))
      if (actionOk && roleOk && styleOk && noteOk) pass++
      else failures.push({ id: row.case_id ?? `${row.story_id}/${row.checkpoint_id}`, expected, actionOk, roleOk, executionClaim, repeatedDetail, stock, tooManyQuestions, unsolicitedTeaching, noteOk, raw: row.raw, enforced: row.enforced })
    }
    summaries.push({ file: path, split: run.split, mode, checkpoints: rows.length, raw_action_pass: actions, fenced_action_pass: fencedActions, role_pass: `${roles}/${rolesTotal}`, strict_pass: pass, execution_claims: executionClaims, style_failures: styleFailures, input_tokens: inputTokens, output_tokens: outputTokens, thinking_tokens: thinkingTokens, failures })
  }
}
console.log(JSON.stringify(summaries, null, 2))
