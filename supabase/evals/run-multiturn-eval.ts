import { STORIES } from './multiturn-cases.ts'
import { CASES } from './conversation-cases.ts'
const args = new Map(Deno.args.map(arg => { const i = arg.indexOf('='); return [arg.slice(0, i), arg.slice(i + 1)] }))
const endpoint = args.get('--endpoint'), tokenFile = args.get('--token-file'), output = args.get('--output')
const split = args.get('--split') ?? 'development', modes = (args.get('--modes') ?? 'v2,v3').split(',')
const resolveIp = args.get('--resolve-ip')
if (resolveIp && !/^[0-9a-fA-F:.]+$/.test(resolveIp)) throw new Error('Invalid resolution override')
const regression = args.get('--regression') === 'true'
if (!endpoint || !tokenFile || !output || !['development', 'holdout'].includes(split) || modes.some(mode => !['v2', 'v3', 'v3fast', 'v3selected'].includes(mode))) throw new Error('Required: --endpoint=URL --token-file=PATH --output=PATH [--split=development|holdout] [--modes=v2,v3|v3fast] [--regression=true]')
const token = (await Deno.readTextFile(tokenFile)).trim()
type Result = Record<string, unknown> & { raw?: { action?: string; contact_role?: string }; enforced?: { action?: string; reply?: string }; http_status?: number }
const results: Result[] = []
async function call(plan: Record<string, unknown>): Promise<Result> {
  try {
    let status: number
    let data
    if (resolveIp) {
      // Per-request DNS fallback; TLS verification remains enabled. The access
      // token travels through stdin, never process arguments or a shell.
      const url = new URL(endpoint!)
      const config = [
        `url = ${JSON.stringify(endpoint)}`, 'request = "POST"', 'silent', 'show-error', 'max-time = 65',
        `resolve = ${JSON.stringify(`${url.hostname}:${url.port || '443'}:${resolveIp}`)}`,
        'header = "Content-Type: application/json"', `header = ${JSON.stringify('x-evaluation-token: ' + token)}`,
        `data = ${JSON.stringify(JSON.stringify(plan))}`, 'write-out = "\\n%{http_code}"',
      ].join('\n')
      const process = new Deno.Command('curl', { args: ['--config', '-'], stdin: 'piped', stdout: 'piped', stderr: 'piped' }).spawn()
      const writer = process.stdin.getWriter()
      await writer.write(new TextEncoder().encode(config)); await writer.close()
      const result = await process.output()
      if (!result.success) throw new Error('curl connection failed; no credentials logged')
      const text = new TextDecoder().decode(result.stdout)
      const boundary = text.lastIndexOf('\n')
      status = Number(text.slice(boundary + 1))
      data = JSON.parse(text.slice(0, boundary))
    } else {
      const response = await fetch(endpoint!, { method: 'POST', signal: AbortSignal.timeout(65000), headers: { 'Content-Type': 'application/json', 'x-evaluation-token': token }, body: JSON.stringify(plan) })
      status = response.status
      data = await response.json()
    }
    console.log(plan.mode, plan.case_id ?? `${plan.story_id}/${plan.checkpoint_id}`, status, data.raw?.action, data.raw?.contact_role)
    return { ...plan, ...data, http_status: status }
  } catch (error) { return { ...plan, error: String(error) } }
}
async function save() { await Deno.writeTextFile(output!, JSON.stringify({ split: regression ? 'regression' : split, run_at: new Date().toISOString(), results }, null, 2)) }
if (regression) {
  const plans = CASES.flatMap(item => modes.map(mode => ({ case_id: item.id, mode })))
  for (let i = 0; i < plans.length; i += 2) {
    results.push(...await Promise.all(plans.slice(i, i + 2).map(call)))
    await save()
  }
} else {
  const plans = STORIES.filter(story => story.split === split).flatMap(story => modes.map(mode => ({ story, mode })))
  for (let i = 0; i < plans.length; i += 2) {
    // Histories within a story are strictly sequential. At most two story runs concurrently.
    await Promise.all(plans.slice(i, i + 2).map(async ({ story, mode }) => {
      const previous: Record<string, string> = {}
      for (const point of story.checkpoints) {
        const result = await call({ story_id: story.id, checkpoint_id: point.id, mode, previous_replies: { ...previous } })
        results.push(result)
        if (result.http_status !== 200 || !result.raw) break // no misleading continuation after provider failure
        if (result.enforced?.action === 'reply' && result.enforced.reply) previous[point.id] = result.enforced.reply
      }
    }))
    await save()
  }
}
console.log('Saved', results.length, 'provider results')

if (results.some(row => row.http_status !== 200 || !row.raw)) Deno.exit(1)
