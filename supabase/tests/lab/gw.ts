// Local stand-in for the Supabase gateway: auth, a small PostgREST subset, storage in memory, functions proxied.
import pg from 'npm:pg@8'
const pool = new pg.Pool({ host: '127.0.0.1', port: 55488, user: 'postgres', database: 'postgres', max: 12 })
for (const o of [1082, 1114, 1184]) pg.types.setTypeParser(o, (v: string) => o === 1184 ? v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00') : v)
pg.types.setTypeParser(20, Number); pg.types.setTypeParser(1700, Number)
const files = new Map<string, { b: Uint8Array; t: string }>()
const FN: Record<string, number> = { support: 9101, inbox: 9102, tutor: 9103, 'session-coordination': 9104, 'admin-assistant': 9105, 'zoom-confirm': 9106 }
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' }
const J = (b: unknown, s = 200, h = {}) => new Response(s === 204 ? null : JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json', ...h } })
const id = (s: string) => { if (!/^[a-z_0-9]+$/i.test(s)) throw new Error('ident ' + s); return `"${s}"` }
const sub = (t: string) => { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub } catch { return null } }
const splitTop = (s: string) => { const o: string[] = []; let d = 0, q = false, c = ''; for (const ch of s) { if (ch === '"') q = !q; if (!q && ch === '(') d++; if (!q && ch === ')') d--; if (ch === ',' && !d && !q) { o.push(c); c = '' } else c += ch } if (c) o.push(c); return o }
function cond(col: string, expr: string, v: unknown[]): string {
  if (expr.startsWith('not.')) return `not (${cond(col, expr.slice(4), v)})`
  const i = expr.indexOf('.'), op = expr.slice(0, i), val = expr.slice(i + 1), c = id(col)
  if (op === 'is') return `${c} is ${val === 'null' ? 'null' : val === 'true' ? 'true' : 'false'}`
  if (op === 'in') { const xs = splitTop(val.slice(1, -1)).map((x) => x.replace(/^"|"$/g, '')); if (!xs.length) return 'false'; return `${c}::text in (${xs.map((x) => { v.push(x); return '$' + v.length }).join(',')})` }
  const ops: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', ilike: 'ilike', like: 'like' }
  if (op === 'cs') { v.push(val); return `${c} @> $${v.length}` }
  if (!ops[op]) throw new Error('op ' + op)
  v.push(val); return `${c} ${ops[op]} $${v.length}`
}
const orList = (s: string, v: unknown[]) => '(' + splitTop(s.slice(1, -1)).map((p) => { const i = p.indexOf('.'); return cond(p.slice(0, i), p.slice(i + 1), v) }).join(' or ') + ')'
async function rest(req: Request, u: URL, service: boolean, uid: string | null) {
  const table = u.pathname.split('/')[3], v: unknown[] = [], w: string[] = []
  const cl = await pool.connect()
  try {
    await cl.query('begin')
    if (!service) { await cl.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]); await cl.query('set local role authenticated') } else { await cl.query(`select set_config('request.jwt.claims','{}',true)`); await cl.query('set local role service_role') }
    if (table === 'rpc') {
      const fn = u.pathname.split('/')[4], a = await req.json().catch(() => ({}))
      const ks = Object.keys(a); const r = await cl.query(`select ${id(fn)}(${ks.map((k, i) => `${id(k)} => $${i + 1}`).join(',')}) r`, ks.map((k) => a[k]))
      await cl.query('commit'); return J(r.rows.length === 1 ? r.rows[0].r : r.rows.map((x: any) => x.r))
    }
    for (const [k, val] of u.searchParams) { if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue; w.push(k === 'or' ? orList(val, v) : cond(k, val, v)) }
    const where = w.length ? ' where ' + w.join(' and ') : '', prefer = req.headers.get('prefer') ?? ''
    const cols = splitTop(u.searchParams.get('select') ?? '*').map((c) => c.trim()).filter((c) => !c.includes('(')).map((c) => c === '*' ? '*' : id(c)).join(',') || '*'
    let r: any, count: string | undefined
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (prefer.includes('count=')) count = (await cl.query(`select count(*)::int n from ${id(table)}${where}`, v)).rows[0].n
      const ord = u.searchParams.get('order')?.split(',').map((o) => { const [c, d] = o.split('.'); return `${id(c)} ${d === 'desc' ? 'desc' : 'asc'}` }).join(',')
      r = await cl.query(`select ${cols} from ${id(table)}${where}${ord ? ' order by ' + ord : ''}${u.searchParams.get('limit') ? ' limit ' + Number(u.searchParams.get('limit')) : ''}`, v)
    } else {
      const ret = prefer.includes('return=representation') ? ` returning ${cols}` : ''
      const jsonCols = new Set((await cl.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1 and data_type in ('json','jsonb')`, [table])).rows.map((x: any) => x.column_name))
      const val = (x: unknown, col?: string) => (col && jsonCols.has(col) && x !== null && typeof x === 'object') ? JSON.stringify(x) : Array.isArray(x) && x.every((y) => typeof y === 'string') ? x : x && typeof x === 'object' ? JSON.stringify(x) : x
      if (req.method === 'DELETE') r = await cl.query(`delete from ${id(table)}${where}${ret}`, v)
      else if (req.method === 'PATCH') { const b = await req.json(); const set = Object.keys(b).map((k) => { v.push(val(b[k], k)); return `${id(k)}=$${v.length}` }).join(','); r = await cl.query(`update ${id(table)} set ${set}${where}${ret}`, v) }
      else {
        const b = [(await req.json())].flat(); const ks = [...new Set(b.flatMap((x: any) => Object.keys(x)))] as string[]; const vv: unknown[] = []
        const rows = b.map((x: any) => '(' + ks.map((k) => { if (!(k in x)) return 'default'; vv.push(val(x[k], k)); return '$' + vv.length }).join(',') + ')').join(',')
        let oc = ''
        if (prefer.includes('resolution=')) {
          let keys = u.searchParams.get('on_conflict')?.split(',')
          if (!keys) keys = (await cl.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=$1::regclass and i.indisprimary`, [table])).rows.map((x: any) => x.attname)
          oc = prefer.includes('ignore-duplicates') ? ` on conflict (${keys!.map(id)}) do nothing` : ` on conflict (${keys!.map(id)}) do update set ${ks.map((k) => `${id(k)}=excluded.${id(k)}`)}`
        }
        r = await cl.query(`insert into ${id(table)}(${ks.map(id)}) values ${rows}${oc}${ret}`, vv)
      }
    }
    await cl.query('commit')
    const h = count !== undefined ? { 'Content-Range': `0-0/${count}` } : {}
    if ((req.headers.get('accept') ?? '').includes('vnd.pgrst.object')) return r.rows.length === 1 ? J(r.rows[0], 200, h) : J({ code: 'PGRST116', details: `The result contains ${r.rows.length} rows`, message: 'single' }, 406)
    return req.method === 'HEAD' ? new Response(null, { status: 200, headers: { ...CORS, ...h } }) : J(r.rows ?? [], req.method === 'POST' ? 201 : 200, h)
  } catch (e) { await cl.query('rollback').catch(() => {}); console.log('REST', req.method, u.pathname + u.search.slice(0, 160), (e as Error).message); return J({ message: (e as Error).message, code: (e as any).code ?? 'XX' }, (e as any).code === '23505' ? 409 : 400) } finally { cl.release() }
}
Deno.serve({ hostname: '127.0.0.1', port: 54321 }, async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const u = new URL(req.url), p = u.pathname, tok = (req.headers.get('authorization') ?? '').replace('Bearer ', ''), uid = sub(tok), service = tok === 'service'
  if (p === '/auth/v1/user') return uid ? J({ id: uid, aud: 'authenticated', email: 'x@local.test', app_metadata: {}, user_metadata: {} }) : J({ msg: 'no' }, 401)
  if (p.startsWith('/auth/')) return J({})
  if (p.startsWith('/rest/v1/')) return rest(req, u, service, uid)
  if (p.startsWith('/functions/v1/')) {
    const n = p.split('/')[3]; if (!FN[n]) return J({ error: 'local_off' }, 503)
    const r = await fetch(`http://127.0.0.1:${FN[n]}/`, { method: req.method, headers: { authorization: req.headers.get('authorization') ?? '', 'content-type': 'application/json' }, body: await req.arrayBuffer() })
    return new Response(r.body, { status: r.status, headers: { ...CORS, 'Content-Type': r.headers.get('content-type') ?? '' } })
  }
  if (p.startsWith('/storage/v1/')) {
    const m = p.match(/^\/storage\/v1\/object\/(upload\/sign\/|info\/|sign\/|authenticated\/|public\/)?(.+)$/), k = decodeURIComponent(m![2]), kind = m![1] ?? ''
    if (kind === 'upload/sign/' && req.method === 'POST') return J({ url: `/object/upload/sign/${k}?token=tk` })
    if (kind === 'upload/sign/' || (!kind && req.method !== 'GET')) {
      const ct = req.headers.get('content-type') ?? ''; let b: Uint8Array, t = ct
      if (ct.includes('multipart')) { const raw = new Uint8Array(await req.arrayBuffer()), tx = new TextDecoder('latin1').decode(raw), bd = '--' + ct.split('boundary=')[1]; const i = tx.lastIndexOf('filename='), st = tx.indexOf('\r\n\r\n', i) + 4, en = tx.indexOf('\r\n' + bd, st); b = raw.slice(st, en); t = tx.slice(i, st).match(/content-type: *([^\r\n]+)/i)?.[1] ?? '' } else b = new Uint8Array(await req.arrayBuffer())
      files.set(k, { b, t }); return J({ Key: k, path: k, Id: '1' })
    }
    if (kind === 'sign/' && req.method === 'POST') return files.has(k) ? J({ signedURL: `/object/sign/${k}?token=tk` }) : J({ error: 'nf' }, 404)
    const f = files.get(k); if (!f) return J({ error: 'not_found', message: 'nf' }, 404)
    if (kind === 'info/') return J({ id: '1', name: k, size: f.b.length, content_type: f.t })
    return new Response(f.b as BodyInit, { headers: { ...CORS, 'Content-Type': f.t } })
  }
  return J({}, 404)
})
