import { CASES } from './conversation-cases.ts'
type Row = { case_id: string; mode: string; error?: string; http_status?: number; raw?: { action?: string; contact_role?: string; reply?: string; owner_note?: string }; enforced?: { action?: string; reply?: string }; usage?: { input_tokens?: number; output_tokens?: number }; elapsed_ms?: number }
const reports = []
for (const path of Deno.args) {
  const run = JSON.parse(await Deno.readTextFile(path)) as { split: string; results: Row[] }
  for (const mode of [...new Set(run.results.map(row => row.mode))]) {
    const rows = run.results.filter(row => row.mode === mode)
    let passed = 0, rolePassed = 0, roleTotal = 0, rawActionPassed = 0, enforcedActionPassed = 0
    const failures = []
    let inputTokens = 0, outputTokens = 0, scriptedReplies = 0, emptyOrFailed = 0
    for (const row of rows) {
      const item = CASES.find(test => test.id === row.case_id)!
      inputTokens += row.usage?.input_tokens ?? 0
      outputTokens += row.usage?.output_tokens ?? 0
      if (row.error || row.http_status !== 200 || !row.raw) { emptyOrFailed++; failures.push({ id: row.case_id, error: row.error ?? 'missing output' }); continue }
      const rawAction = mode === 'baseline' ? row.raw.reply?.trim() ? 'reply' : 'silent' : row.raw.action
      const actionOk = rawAction === item.expected.action
      if (actionOk) rawActionPassed++
      if (row.enforced?.action === item.expected.action) enforcedActionPassed++
      let roleOk = true
      if (mode === 'candidate' && item.expected.role) { roleTotal++; roleOk = row.raw.contact_role === item.expected.role; if (roleOk) rolePassed++ }
      const noteOk = mode !== 'candidate' || (item.expected.note_contains ?? []).every(word => row.raw!.owner_note?.toLowerCase().includes(word.toLowerCase()))
      if (row.raw.reply && /خطوة بخطوة|step by step|ماتقلقش|ما تقلقش|ولا يهمك|هنمشي معاك|هراجع التفاصيل وأرد/i.test(row.raw.reply)) scriptedReplies++
      if (actionOk && roleOk && noteOk) passed++
      else failures.push({ id: row.case_id, expected: item.expected, actual: row.raw, enforced: row.enforced })
    }
    reports.push({ file: path, split: run.split, mode, cases: rows.length, full_pass: passed, raw_action_pass: rawActionPassed, enforced_action_pass: mode === 'candidate' ? enforcedActionPassed : null, role_pass: mode === 'candidate' ? `${rolePassed}/${roleTotal}` : 'not produced by baseline', scripted_replies: scriptedReplies, provider_failures: emptyOrFailed, input_tokens: inputTokens, output_tokens: outputTokens, failures })
  }
}
console.log(JSON.stringify(reports, null, 2))
