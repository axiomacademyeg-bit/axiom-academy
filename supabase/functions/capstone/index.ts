import '../_shared/ops.ts'
// Capstone Lab (migration 139). Two jobs:
//  • action "site_request": the public form on /capstone (no login). Saves a lead + a project and alerts the admins.
//  • action "notify": called by the portal after a write. A student's action alerts the admins; an admin's action
//    tells the student (WhatsApp if their chat is open, otherwise the usual email/push fallback).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin } from '../_shared/relay.ts'
import { sendSessionUpdate } from '../_shared/session-messaging.ts'
import { pushUser } from '../_shared/push.ts'
import { enqueueMetaCapiEvent } from '../_shared/meta-capi.ts'
import { opsError } from '../_shared/ops.ts'
import { normalizePhone } from '../meta-leads-webhook/map.ts'
import { adminText, cleanTracks, studentText, PORTAL_URL, type AdminEvent, type Project, type StudentEvent } from './messages.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const SITE = /^https:\/\/([a-z0-9-]+\.)?(axiomacademyeg\.com|axiom-academy\.pages\.dev)$/
const later = (p: Promise<unknown>) => { const w = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime; if (w) w.waitUntil(p); else p.catch(() => {}) }
const COLS = 'id, ref, title, name, phone, university, faculty, idea, tracks, deadline, quote_egp, deposit_egp, status, student_id'

async function siteRequest(db: SupabaseClient, b: Record<string, unknown>, origin: string) {
  if (!SITE.test(origin)) return { ok: false, error: 'origin' }
  const str = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n)
  if (str(b.hp, 50)) return { ok: true } // honeypot
  const name = str(b.name, 120), raw = str(b.phone, 30), title = str(b.title, 200) || 'Capstone project'
  const phone = normalizePhone(raw) ?? raw.replace(/[^\d+]/g, '')
  if (!name || phone.replace(/\D/g, '').length < 8) return { ok: false, error: 'invalid' }
  const deadline = /^\d{4}-\d{2}-\d{2}$/.test(str(b.deadline, 10)) ? str(b.deadline, 10) : null
  const since = new Date(Date.now() - 10 * 60_000).toISOString()
  const { count } = await db.from('capstone_projects').select('id', { count: 'exact', head: true }).eq('phone', phone).gte('created_at', since)
  if (count) return { ok: true, duplicate: true }
  const tracks = cleanTracks(b.tracks)
  const university = str(b.university, 120) || null, faculty = str(b.faculty, 120) || null, idea = str(b.idea, 3000) || null
  const { data: lead } = await db.from('leads').insert({ source: 'website', status: 'new', name, phone, subject: `Capstone Lab: ${title}`.slice(0, 300), message: [university && `University: ${university}`, faculty && `Faculty: ${faculty}`, tracks.length && `Needs: ${tracks.join(', ')}`, deadline && `Deadline: ${deadline}`, idea].filter(Boolean).join('\n').slice(0, 4000) || null }).select('id').maybeSingle()
  // Already a student? Link it now (otherwise capstone_claim() links it on their first sign-in).
  const tail = phone.replace(/\D/g, '').slice(-10)
  const { data: prof } = tail.length === 10 ? await db.from('profiles').select('id').ilike('phone', `%${tail.slice(-4)}%`).limit(20) : { data: [] }
  let studentId: string | null = null
  if (prof?.length) {
    const { data: full } = await db.from('profiles').select('id, phone').in('id', prof.map((p) => p.id))
    studentId = (full ?? []).find((p) => String(p.phone ?? '').replace(/\D/g, '').slice(-10) === tail)?.id ?? null
  }
  const { data: p, error } = await db.from('capstone_projects').insert({ name, phone, university, faculty, title, idea, tracks, deadline, source: 'site', lead_id: lead?.id ?? null, student_id: studentId }).select(COLS).single()
  if (error || !p) { await opsError('capstone', error ?? 'no row', 'site insert'); return { ok: false, error: 'insert' } }
  later(notifyAdmin(db, adminText('new_site', p as Project)))
  const eventId = str(b.event_id, 80)
  if (eventId) later(enqueueMetaCapiEvent(db, { eventId, eventName: 'Lead', actionSource: 'website', phone, customData: { content_name: 'Capstone Lab' } }))
  return { ok: true, ref: p.ref }
}

const STUDENT_EVENTS: StudentEvent[] = ['received', 'quoted', 'step', 'ready', 'delivered', 'staff_message', 'declined']
const ADMIN_EVENTS: AdminEvent[] = ['new_portal', 'student_message', 'accepted']

async function tellStudent(db: SupabaseClient, p: Project & { student_id: string | null }, e: StudentEvent, extra: string | null) {
  const body = studentText(e, p, extra)
  let phone = p.phone ?? null
  if (p.student_id) {
    const { data: prof } = await db.from('profiles').select('phone').eq('id', p.student_id).maybeSingle()
    phone = prof?.phone || phone
  }
  const to = (normalizePhone(phone) ?? '').replace(/\D/g, '')
  const sent = to ? await sendSessionUpdate(db, to, 'student', body, []) : { id: null }
  // The app push always goes out (the WhatsApp fallback already pushes when WhatsApp failed).
  if (sent.id && p.student_id) await pushUser(db, p.student_id, { url: '/dashboard/capstone', en: { title: 'Capstone Lab', body: `Update on ${p.title}` }, ar: { title: 'Capstone Lab', body: `تحديث على مشروع ${p.title}` } }).catch(() => 0)
  return { whatsapp: !!sent.id }
}

async function notify(req: Request, db: SupabaseClient, b: Record<string, unknown>) {
  const user = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user: me } } = await user.auth.getUser()
  if (!me) return { status: 401, body: { error: 'unauthorized' } }
  const id = String(b.project_id ?? '')
  const event = String(b.event ?? '')
  const extra = b.text == null ? null : String(b.text).slice(0, 1200)
  if (!/^[0-9a-f-]{36}$/.test(id)) return { status: 400, body: { error: 'bad_request' } }
  const [{ data: p }, { data: prof }] = await Promise.all([
    db.from('capstone_projects').select(COLS).eq('id', id).maybeSingle(),
    db.from('profiles').select('role').eq('id', me.id).maybeSingle(),
  ])
  if (!p) return { status: 404, body: { error: 'not_found' } }
  const isAdmin = prof?.role === 'admin'
  if (isAdmin && STUDENT_EVENTS.includes(event as StudentEvent)) return { status: 200, body: { ok: true, ...(await tellStudent(db, p, event as StudentEvent, extra)) } }
  if (!isAdmin && p.student_id === me.id && ADMIN_EVENTS.includes(event as AdminEvent)) {
    if (event === 'new_portal') {
      const { data: s } = await db.from('profiles').select('full_name, phone, university, major').eq('id', me.id).maybeSingle()
      const filled = { ...p, name: p.name ?? s?.full_name ?? null, phone: p.phone ?? s?.phone ?? null, university: p.university ?? s?.university ?? null, faculty: p.faculty ?? s?.major ?? null }
      await notifyAdmin(db, adminText('new_portal', filled))
      await tellStudent(db, p, 'received', null)
    } else await notifyAdmin(db, adminText(event as AdminEvent, p, extra))
    return { status: 200, body: { ok: true } }
  }
  return { status: 403, body: { error: 'forbidden' } }
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? ''
  const cors = { 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', Vary: 'Origin' }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405, headers: cors })
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  if (b.action === 'site_request') {
    const r = await siteRequest(db, b, origin)
    return Response.json(r, { status: r.ok ? 200 : 400, headers: cors })
  }
  if (b.action === 'notify') {
    const r = await notify(req, db, b)
    return Response.json(r.body, { status: r.status, headers: cors })
  }
  return Response.json({ error: 'unknown_action', portal: PORTAL_URL }, { status: 400, headers: cors })
})
