// Ops for the whole platform, run from Cloudflare so it keeps working when Supabase does not.
// opsCheck (every 5 min): reads rpc/ops_health_claim and alerts the admins straight from here
//   (WhatsApp template admin_alert + email), with cooldowns kept in R2 (ops/state.json).
// backup (every night, 01:00 Cairo): every public table + auth.users + the storage index as gzipped NDJSON
//   (rpc/ops_backup_export, a few calls), into R2 bucket axiom-backups; keeps 30 nights. Storage files are
//   copied by copyFiles (nightly and hourly, a few per run) and kept.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

export interface OpsEnv {
  SUPABASE_URL: string; SUPABASE_SERVICE_KEY: string; BACKUPS: R2Bucket
  WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_ID?: string; RESEND_API_KEY?: string
  OPS_ALERT_NUMBERS?: string; OPS_ALERT_EMAILS?: string; OPS_KEY?: string
}

const MIN = 60_000
const KEEP_NIGHTS = 30
const hdr = (env: OpsEnv) => ({ apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' })
const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max)

// ── alerts ─────────────────────────────────────────────────────
export async function sendAlert(env: OpsEnv, text: string) {
  const sent: string[] = []
  for (const n of (env.OPS_ALERT_NUMBERS ?? '').split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean)) {
    if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) break
    const r = await fetch(`https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_ID}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: n, type: 'template', template: { name: 'admin_alert', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: oneLine(text, 900) }] }] } }),
    }).catch(() => null)
    if (r?.ok) sent.push(`wa:${n.slice(-4)}`)
  }
  const to = (env.OPS_ALERT_EMAILS ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  if (to.length && env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Axiom Ops <hello@axiomacademyeg.com>', to, subject: `Axiom alert: ${oneLine(text, 70)}`, text }),
    }).catch(() => null)
    if (r?.ok) sent.push('email')
  }
  return sent
}

type State = { last: Record<string, number>; downSince?: number | null; downAlerted?: boolean }
async function loadState(env: OpsEnv): Promise<State> {
  const o = await env.BACKUPS.get('ops/state.json')
  if (!o) return { last: {} }
  const v = await o.json<State>()
  return { ...v, last: v.last ?? {} }
}
const saveState = (env: OpsEnv, s: State) => env.BACKUPS.put('ops/state.json', JSON.stringify(s))
const due = (s: State, kind: string, coolMin: number, now: number) => !s.last[kind] || now - s.last[kind] >= coolMin * MIN

// ── health check ───────────────────────────────────────────────
export async function opsCheck(env: OpsEnv, now = Date.now()) {
  const s = await loadState(env)
  let h: Any = null
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/ops_health_claim`, { method: 'POST', headers: hdr(env), body: '{}', signal: AbortSignal.timeout(15_000) })
    if (r.ok) h = await r.json()
  } catch { /* handled below */ }

  const lines: string[] = []
  if (!h) {
    s.downSince ??= now
    if (now - s.downSince >= 9 * MIN && !s.downAlerted) {
      lines.push(`🚨 Supabase is not answering for ${Math.round((now - s.downSince) / MIN)} min. The site, bookings and every automation are affected.`)
      s.downAlerted = true
    }
  } else {
    if (s.downAlerted) lines.push('✅ Supabase answers again.')
    s.downSince = null; s.downAlerted = false
    const hbAge = h.heartbeat ? (now - Date.parse(h.heartbeat)) / MIN : Infinity
    if (hbAge > 4 && due(s, 'heartbeat', 30, now)) {
      lines.push(`⏱️ The minute job (reminders, links, payments, cancellations) has not finished a run for ${Number.isFinite(hbAge) ? Math.round(hbAge) + ' min' : 'a long time'}.`)
      s.last.heartbeat = now
    }
    if (h.errors?.length) lines.push('❗ Errors:\n' + h.errors.map((e: Any) => `• ${e.source}: ${e.message}${e.n > 1 ? ` (×${e.n})` : ''}`).join('\n'))
    if (h.cron_failed > 0 && due(s, 'cron', 30, now)) { lines.push(`❗ ${h.cron_failed} scheduled job run(s) failed.`); s.last.cron = now }
    if ((h.http_failed?.n ?? 0) >= 3 && due(s, 'http', 60, now)) { lines.push(`⚠️ ${h.http_failed.n} calls from the database to functions failed (${h.http_failed.sample}).`); s.last.http = now }
    if (h.admin_alert_error && due(s, 'wa', 60, now)) { lines.push(`⚠️ A WhatsApp alert to an admin failed: ${oneLine(String(h.admin_alert_error), 200)}`); s.last.wa = now }
  }

  // Once an hour: was last night's backup made?
  if (new Date(now).getUTCMinutes() < 5 && due(s, 'backup', 360, now)) {
    const m = await env.BACKUPS.get('db/latest.json')
    const at = m ? Date.parse((await m.json<Any>()).at) : 0
    if (now - at > 26 * 60 * MIN) { lines.push('⚠️ No database backup in the last 26 hours.'); s.last.backup = now }
  }

  let sent: string[] = []
  if (lines.length) sent = await sendAlert(env, `🛠️ Axiom system check\n${lines.join('\n')}`)
  await saveState(env, s)
  return { ok: !!h, alerted: lines, sent }
}

// ── nightly backup ─────────────────────────────────────────────
async function gzip(text: string) {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
}

const rpc = async (env: OpsEnv, fn: string, body: unknown) => {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: hdr(env), body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`${fn}: HTTP ${r.status} ${(await r.text()).slice(0, 120)}`)
  return r.json<Any>()
}

/** Copy storage files not yet in R2, a few per run (Cloudflare allows ~50 requests per run); runs nightly and hourly. */
export async function copyFiles(env: OpsEnv, max = 25) {
  const files: { bucket_id: string; name: string }[] = await rpc(env, 'ops_storage_files', {})
  let copied = 0, missing = 0
  const errors: string[] = []
  for (const f of files) {
    const key = `storage/${f.bucket_id}/${f.name}`
    if (await env.BACKUPS.head(key)) continue
    if (copied + errors.length >= max) { missing++; continue }
    const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/authenticated/${f.bucket_id}/${f.name.split('/').map(encodeURIComponent).join('/')}`, { headers: hdr(env) })
    if (!r.ok || !r.body) { errors.push(`file ${f.bucket_id}/${f.name}: HTTP ${r.status}`); continue }
    await env.BACKUPS.put(key, r.body, { httpMetadata: { contentType: r.headers.get('content-type') ?? undefined } })
    copied++
  }
  return { total: files.length, copied, waiting: missing, errors }
}

export async function backup(env: OpsEnv, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10)
  const tables: Record<string, number> = {}, errors: string[] = []
  const rows: Record<string, string[]> = {}
  let cursor: { table: string; offset: number } | null = null, calls = 0, complete = false
  try {
    do {
      const r = await rpc(env, 'ops_backup_export', { cursor_table: cursor?.table ?? null, cursor_offset: cursor?.offset ?? 0, max_rows: 5000 })
      for (const [t, list] of Object.entries(r.tables as Record<string, Any[]>)) (rows[t] ??= []).push(...list.map((x) => JSON.stringify(x)))
      cursor = r.next; calls++
    } while (cursor && calls < 20)
    complete = !cursor
    if (!complete) errors.push(`database larger than one run allows (stopped at ${cursor?.table}); move the worker to the paid plan or raise max_rows`)
  } catch (e) { errors.push(String((e as Error).message ?? e)) }
  for (const [t, list] of Object.entries(rows)) {
    await env.BACKUPS.put(`db/${day}/${t}.ndjson.gz`, await gzip(list.join('\n')))
    tables[t] = list.length
  }
  const users = tables['auth.users'] ?? 0
  let files = { total: 0, copied: 0, waiting: 0 }
  try { const f = await copyFiles(env); files = { total: f.total, copied: f.copied, waiting: f.waiting }; errors.push(...f.errors) } catch (e) { errors.push(String((e as Error).message ?? e)) }

  const manifest = { at: new Date(now).toISOString(), day, complete, tables, rows: Object.values(tables).reduce((a, b) => a + b, 0), users, files, errors }
  await env.BACKUPS.put(`db/${day}/manifest.json`, JSON.stringify(manifest, null, 2))
  if (complete) await env.BACKUPS.put('db/latest.json', JSON.stringify(manifest))

  // Keep the last KEEP_NIGHTS nights of tables.
  const cutoff = new Date(now - KEEP_NIGHTS * 24 * 60 * MIN).toISOString().slice(0, 10)
  const listed = await env.BACKUPS.list({ prefix: 'db/', delimiter: '/' })
  for (const p of listed.delimitedPrefixes) {
    const d = p.slice(3, 13)
    if (d >= cutoff) continue
    let cursor: string | undefined
    do {
      const l = await env.BACKUPS.list({ prefix: p, cursor })
      if (l.objects.length) await env.BACKUPS.delete(l.objects.map((o) => o.key))
      cursor = l.truncated ? l.cursor : undefined
    } while (cursor)
  }

  if (errors.length) await sendAlert(env, `⚠️ Nightly backup ${day} finished with ${errors.length} problem(s):\n${errors.slice(0, 8).map((e) => '• ' + e).join('\n')}`)
  return manifest
}

/** Manual run for checks: POST /ops/run?task=check|backup|alert-test with header x-ops-key. */
export async function opsRoute(req: Request, env: OpsEnv, url: URL) {
  if (!env.OPS_KEY || req.headers.get('x-ops-key') !== env.OPS_KEY) return new Response('forbidden', { status: 403 })
  const task = url.searchParams.get('task')
  const out = task === 'backup' ? await backup(env) : task === 'files' ? await copyFiles(env) : task === 'check' ? await opsCheck(env) : task === 'alert-test' ? { sent: await sendAlert(env, '🧪 Axiom ops test: alerts reach you. No action needed.') } : null
  return out ? Response.json(out) : new Response('unknown task', { status: 400 })
}
