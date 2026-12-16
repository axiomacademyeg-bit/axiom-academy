/** Run only anonymized fixed fixtures against the temporary evaluation endpoint. */
import { CASES } from './conversation-cases.ts'
const args = new Map(Deno.args.map(arg => { const i = arg.indexOf('='); return [arg.slice(0, i), arg.slice(i + 1)] }))
const endpoint = args.get('--endpoint')
const tokenFile = args.get('--token-file')
const output = args.get('--output')
const split = args.get('--split') ?? 'development'
const modes = (args.get('--modes') ?? 'baseline,candidate').split(',')
if (!endpoint || !tokenFile || !output || !['development', 'holdout'].includes(split) || modes.some(mode => !['baseline', 'candidate'].includes(mode))) throw new Error('Required: --endpoint=URL --token-file=PATH --output=PATH [--split=development|holdout] [--modes=baseline,candidate]')
const token = (await Deno.readTextFile(tokenFile)).trim()
const plans = CASES.filter(item => item.split === split).flatMap(item => modes.map(mode => ({ case_id: item.id, mode })))
const rows: Record<string, unknown>[] = []
for (let index = 0; index < plans.length; index += 2) {
  await Promise.all(plans.slice(index, index + 2).map(async plan => {
    try {
      const response = await fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(65000), headers: { 'Content-Type': 'application/json', 'x-evaluation-token': token }, body: JSON.stringify(plan) })
      const data = await response.json()
      rows.push({ ...plan, ...data, http_status: response.status })
      console.log(plan.mode, plan.case_id, response.status, data.raw?.action ?? (data.raw?.reply ? 'reply' : 'no reply'), data.raw?.contact_role ?? '')
    } catch (error) {
      rows.push({ ...plan, error: String(error) })
      console.log(plan.mode, plan.case_id, 'REQUEST FAILED')
    }
  }))
  // Preserve partial results after each batch, without concurrent writes or credentials.
  await Deno.writeTextFile(output, JSON.stringify({ split, run_at: new Date().toISOString(), results: rows }, null, 2))
}
console.log('Saved', rows.length, 'results to', output)
