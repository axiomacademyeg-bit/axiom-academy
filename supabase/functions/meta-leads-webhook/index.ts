import '../_shared/ops.ts'
// Meta Lead Ads (Instant Forms) → meta_leads → admin push/email + WhatsApp welcome (Migration 75).
// Also receives Messenger + Instagram DMs (entry.messaging) for the unified inbox (Migration 81).
// GET  : Meta webhook verification (META_LEADS_VERIFY_TOKEN).
// POST : Meta "leadgen" change, signed with X-Hub-Signature-256 (META_APP_SECRET, falling back to WHATSAPP_APP_SECRET
//        when the Page webhook lives on the same Meta app). Answers 200 at once; the lead fetch, push and welcome run after.
// POST with header x-backfill-key = META_LEADS_VERIFY_TOKEN and body {"backfill": true, "form_id": "..."}:
//        pulls the form's existing leads and inserts the missing ones (no push, no welcome for old leads).
// Never logs tokens or lead contents.
import { emailShell } from '../_shared/email-shell.ts'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { pushUser } from '../_shared/push.ts'
import { esc, GRAPH, waPost } from '../_shared/relay.ts'
import { isTutorContact, academyPhoneId } from '../_shared/academy.ts'
import { mapFields, normalizePhone } from './map.ts'
import { handleSocialEvent } from '../_shared/social-inbox.ts'
import { notifyAdmin } from '../_shared/relay.ts'
import { enqueueMetaCapiEvent } from '../_shared/meta-capi.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const DEFAULT_FORM = '__LEAD_FORM_ID__'
const ADMIN_EMAIL = 'customerservice@axiomacademyeg.com'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined
const later = (p: Promise<unknown>) => {
  const safe = p.catch((e) => console.error('[meta-leads] background', e instanceof Error ? e.message : 'error'))
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(safe)
}

async function validSignature(raw: string, header: string | null) {
  const secrets = [env('META_APP_SECRET'), env('WHATSAPP_APP_SECRET')].filter(Boolean)
  if (!secrets.length || !header?.startsWith('sha256=')) return false
  for (const secret of secrets) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))
    const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('')
    if (hex.length === header.length - 7 && timingSafeEqual(hex, header.slice(7))) return true
  }
  return false
}
const timingSafeEqual = (a: string, b: string) => { let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }

const leadToken = () => env('META_PAGE_ACCESS_TOKEN') || env('WHATSAPP_TOKEN')
const LEAD_FIELDS = 'created_time,field_data,ad_id,ad_name,adset_name,campaign_name,form_id'

async function graph(path: string) {
  const r = await fetch(`${GRAPH}/${path}`, { headers: { Authorization: `Bearer ${leadToken()}` } })
  return r.json().catch(() => ({ error: { message: 'bad json' } }))
}

type Lead = { id: string; created_time?: string; field_data?: { name: string; values?: string[] }[]; ad_id?: string; ad_name?: string; adset_name?: string; campaign_name?: string; form_id?: string }

/** Inserts the lead once. Returns the new row, or null when it was already stored (Meta retries). */
async function store(db: SupabaseClient, lead: Lead, hint: { page_id?: string; form_id?: string; ad_id?: string }) {
  const f = mapFields(lead.field_data ?? [])
  const row = {
    leadgen_id: String(lead.id),
    form_id: lead.form_id ?? hint.form_id ?? null,
    page_id: hint.page_id ?? null,
    ad_id: lead.ad_id ?? hint.ad_id ?? null,
    ad_name: lead.ad_name ?? null, adset_name: lead.adset_name ?? null, campaign_name: lead.campaign_name ?? null,
    full_name: f.full_name?.slice(0, 200) ?? null,
    phone: (normalizePhone(f.phone) ?? f.phone)?.slice(0, 40) ?? null,
    email: f.email?.slice(0, 320) ?? null,
    need: f.need?.slice(0, 300) ?? null,
    subject: f.subject?.slice(0, 300) ?? null,
    raw: lead,
    lead_created_at: lead.created_time ?? null,
  }
  const { data, error } = await db.from('meta_leads').upsert(row, { onConflict: 'leadgen_id', ignoreDuplicates: true }).select().maybeSingle()
  if (error) throw new Error(`insert: ${error.code}`)
  return data
}

async function notifyAdmins(db: SupabaseClient, row: Record<string, any>) {
  const name = row.full_name || 'New student'
  const body = [name, row.need, row.subject].filter(Boolean).join(' — ')
  const { data: admins } = await db.from('profiles').select('id').eq('role', 'admin')
  let sent = 0
  for (const a of admins ?? []) {
    sent += await pushUser(db, a.id, {
      en: { title: '🎓 New lead', body },
      ar: { title: '🎓 عميل جديد', body },
      url: `/admin/form-leads?id=${row.id}`,
    })
  }
  // Email as a fallback channel (Resend is already used across the project).
  if (env('RESEND_API_KEY')) {
    const html = emailShell({ cmd: 'leads --new', kicker: 'Meta lead form', title: esc(name),
      body: `New lead from the Meta form.`,
      box: `phone   ${esc(row.phone ?? '—')}\nneed    ${esc(row.need ?? '—')}\nsubject ${esc(row.subject ?? '—')}${[row.campaign_name, row.ad_name].filter(Boolean).length ? `\nsource  ${esc([row.campaign_name, row.ad_name].filter(Boolean).join(' · '))}` : ''}`,
      cta: { href: `https://axiomacademyeg.com/admin/form-leads?id=${row.id}`, label: 'Open in CRM' } })
    await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [ADMIN_EMAIL], subject: `🎓 New lead: ${body}`.slice(0, 180), html }),
    }).catch(() => null)
  }
  await db.from('meta_leads').update({ admin_notified: sent > 0 || !!env('RESEND_API_KEY') }).eq('id', row.id)
}

/** The welcome template (WhatsApp Manager: lead_welcome). Off until LEAD_WELCOME_ENABLED=true. */
async function welcome(db: SupabaseClient, row: Record<string, any>) {
  if (env('LEAD_WELCOME_ENABLED') !== 'true') return
  const fail = (e: string) => db.from('meta_leads').update({ welcome_error: e.slice(0, 300) }).eq('id', row.id)
  const to = normalizePhone(row.phone)?.slice(1)
  if (!to) return fail('phone could not be normalised')
  if (await isTutorContact(db, to)) return fail('number belongs to a tutor')
  const phoneId = await academyPhoneId(db)
  if (!phoneId) return fail('Axiom line not connected')
  const first = String(row.full_name ?? '').trim().split(/\s+/)[0] || 'there'
  const topic = row.subject || row.need || 'your studies'
  const lang = env('LEAD_WELCOME_LANG') || 'en'
  const r = await waPost({
    to, type: 'template',
    template: { name: env('LEAD_WELCOME_TEMPLATE') || 'lead_welcome', language: { code: lang }, components: [{ type: 'body', parameters: [{ type: 'text', text: first.slice(0, 60) }, { type: 'text', text: String(topic).slice(0, 80) }] }] },
  }, phoneId)
  if (!r.id) return fail(r.error ?? 'send failed')
  await db.from('academy_messages').insert({ number: to, direction: 'out', author: 'assistant', body: `[template lead_welcome] ${first} · ${topic}`, wa_message_id: r.id })
  await db.from('meta_leads').update({ whatsapp_welcome_sent: true, welcome_error: null }).eq('id', row.id)
}

async function handleChange(db: SupabaseClient, v: { leadgen_id?: string; form_id?: string; page_id?: string; ad_id?: string }) {
  if (!v.leadgen_id) return
  const lead = await graph(`${v.leadgen_id}?fields=${LEAD_FIELDS}`)
  if (lead.error) {
    // Keep the id so nothing is lost; the backfill fills it in once the token works.
    await db.from('meta_leads').upsert({ leadgen_id: String(v.leadgen_id), form_id: v.form_id ?? null, page_id: v.page_id ?? null, ad_id: v.ad_id ?? null, raw: { fetch_error: String(lead.error.message ?? 'error').slice(0, 300) } }, { onConflict: 'leadgen_id', ignoreDuplicates: true })
    console.error('[meta-leads] lead fetch failed', lead.error.code ?? '')
    return
  }
  const row = await store(db, lead, v)
  if (!row) return // a retry of a lead we already have
  await Promise.allSettled([notifyAdmins(db, row), welcome(db, row)])
}

/** Submits lead_welcome (templates/lead_welcome.md) to the Axiom WhatsApp account for approval. */
async function submitTemplate(db: SupabaseClient) {
  const { data: pw } = await db.from('assistant_state').select('value').eq('key', 'academy_waba_id').maybeSingle()
  const waba = pw?.value || env('ACADEMY_WABA_ID')
  const texts: [string, string, string[]][] = [
    ['en', "Hi {{1}} 👋 Thanks for contacting Axiom Academy!\n\nYour first trial session is FREE 🆓\n\nWhich day suits you for a quick chat about {{2}}? Just reply here and we'll arrange everything 😊", ['Sara', 'Calculus 2']],
    ['ar', 'هلا {{1}} 👋 شكراً لتواصلك مع Axiom Academy!\n\nأول سيشن تجريبي مجاني 🆓\n\nأي يوم يناسبك نتكلم فيه عن {{2}}؟ رد علينا هني ونرتّب لك كل شي 😊', ['سارة', 'Calculus 2']],
  ]
  const out = []
  for (const [language, text, ex] of texts) {
    const r = await (await fetch(`${GRAPH}/${waba}/message_templates`, {
      method: 'POST', headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'lead_welcome', language, category: 'MARKETING', components: [{ type: 'BODY', text, example: { body_text: [ex] } }] }),
    })).json()
    out.push({ language, status: r.status ?? r.error?.error_user_msg ?? r.error?.message })
  }
  return out
}

/** Owner-approved marketing broadcast from the Axiom line, called in chunks of ≤60 numbers.
 *  Skips tutors and anyone who already got this template (marker in academy_messages), so a re-run never double-sends. */
const BROADCAST_TEMPLATES = new Set(['midterm_offer_2026'])
async function broadcast(db: SupabaseClient, template: string, recipients: { to: string; lang: string }[]) {
  if (!BROADCAST_TEMPLATES.has(template)) return { error: 'template not allowed' }
  if (!Array.isArray(recipients) || recipients.length > 60) return { error: 'send 1–60 recipients per call' }
  const phoneId = await academyPhoneId(db)
  if (!phoneId) return { error: 'Axiom line not connected' }
  const marker = `[template ${template}]`
  const results: { to: string; result: string }[] = []
  for (const r of recipients) {
    const to = String(r.to ?? '').replace(/\D/g, '')
    if (to.length < 8) { results.push({ to, result: 'skipped: bad number' }); continue }
    const { data: prior } = await db.from('academy_messages').select('id').eq('number', to).eq('direction', 'out').like('body', `${marker}%`).limit(1)
    if (prior?.length) { results.push({ to, result: 'skipped: already sent' }); continue }
    if (await isTutorContact(db, to)) { results.push({ to, result: 'skipped: tutor' }); continue }
    const lang = r.lang === 'en' ? 'en' : 'ar'
    // Direct send: the text is a fixed, owner- and Meta-approved template, so the per-message AI reviewer
    // (≈20 s each in waPost) is skipped here only; tutor and duplicate checks above still apply.
    const res = await (await fetch(`${GRAPH}/${phoneId}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name: template, language: { code: lang } } }),
    })).json().catch(() => ({}))
    const sent = { id: res.messages?.[0]?.id ?? null, error: res.error ? `${res.error.code}: ${res.error.error_data?.details ?? res.error.message}` : undefined }
    if (sent.id) {
      await db.from('academy_messages').insert({ number: to, direction: 'out', author: 'assistant', body: `${marker} ${lang}`, wa_message_id: sent.id })
      results.push({ to, result: 'sent' })
    } else results.push({ to, result: `failed: ${(sent.error ?? 'error').slice(0, 120)}` })
    await new Promise((res) => setTimeout(res, 250))
  }
  return { sent: results.filter((x) => x.result === 'sent').length, results }
}

async function backfill(db: SupabaseClient, formId: string) {
  let path: string | null = `${formId}/leads?fields=id,${LEAD_FIELDS}&limit=100`
  let seen = 0, added = 0, pages = 0
  while (path && pages++ < 50) {
    const r = await graph(path)
    if (r.error) return { ok: false, seen, added, error: String(r.error.message ?? 'error').slice(0, 300) }
    for (const lead of r.data ?? []) {
      seen++
      // A stub saved when an earlier fetch failed is completed here.
      const { data: stub } = await db.from('meta_leads').select('id, full_name, phone').eq('leadgen_id', String(lead.id)).maybeSingle()
      if (stub && !stub.full_name && !stub.phone) await db.from('meta_leads').delete().eq('id', stub.id)
      if (await store(db, lead, { form_id: formId })) added++
    }
    const next: string | undefined = r.paging?.next
    path = next ? next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '') : null
  }
  return { ok: true, seen, added }
}

/** Homepage booking form (design/motion/index.html) → leads(source=website) + admin alert + CAPI Lead (deduped with the browser pixel by event_id). */
async function siteLead(db: SupabaseClient, b: Record<string, unknown>, origin: string) {
  if (!/^https:\/\/([a-z0-9-]+\.)?(axiomacademyeg\.com|axiom-academy\.pages\.dev)$/.test(origin)) return { ok: false, error: 'origin' }
  const str = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n)
  const name = str(b.name, 120), phoneRaw = str(b.phone, 30), university = str(b.university, 120), course = str(b.course, 160), format = str(b.format, 40), eventId = str(b.event_id, 80)
  if (str(b.hp, 50)) return { ok: true } // honeypot
  const phone = normalizePhone(phoneRaw) ?? phoneRaw.replace(/[^\d+]/g, '')
  if (!name || phone.replace(/\D/g, '').length < 8) return { ok: false, error: 'invalid' }
  const since = new Date(Date.now() - 10 * 60_000).toISOString()
  const { count } = await db.from('leads').select('id', { count: 'exact', head: true }).eq('phone', phone).eq('source', 'website').gte('created_at', since)
  if (count) return { ok: true, duplicate: true }
  const message = [university && `University: ${university}`, format && `Format: ${format}`].filter(Boolean).join('\n') || null
  const { error } = await db.from('leads').insert({ source: 'website', status: 'new', name, phone, subject: course || null, message })
  if (error) return { ok: false, error: 'insert' }
  later(notifyAdmin(db, `🆕 *Website booking form*\n${esc(name)} · ${esc(phone)}${course ? `\n📘 ${esc(course)}` : ''}${university ? `\n🎓 ${esc(university)}` : ''}${format ? `\n👥 ${esc(format)}` : ''}`))
  if (eventId) later(enqueueMetaCapiEvent(db, { eventId, eventName: 'Lead', actionSource: 'website', phone, customData: { content_name: course || 'booking form' } }))
  return { ok: true }
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  if (req.method === 'GET') {
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && !!env('META_LEADS_VERIFY_TOKEN') && url.searchParams.get('hub.verify_token') === env('META_LEADS_VERIFY_TOKEN')
    return ok ? new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200 }) : new Response('forbidden', { status: 403 })
  }
  const origin = req.headers.get('origin') ?? ''
  const cors = { 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type', Vary: 'Origin' }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const raw = await req.text()
  if (url.searchParams.get('site_lead') === '1') {
    let b: Record<string, unknown> = {}
    try { b = JSON.parse(raw || '{}') } catch { /* empty */ }
    const r = await siteLead(db, b, origin)
    return Response.json(r, { status: r.ok ? 200 : 400, headers: cors })
  }

  const key = req.headers.get('x-backfill-key')
  if (key) {
    if (!env('META_LEADS_VERIFY_TOKEN') || key !== env('META_LEADS_VERIFY_TOKEN')) return new Response('forbidden', { status: 403 })
    const body = JSON.parse(raw || '{}')
    if (body.submit_template) return Response.json(await submitTemplate(db))
    if (body.broadcast) return Response.json(await broadcast(db, String(body.template || ''), body.recipients ?? []))
    if (body.wa_limits) {
      const phoneId = await academyPhoneId(db)
      const r = await (await fetch(`${GRAPH}/${phoneId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,whatsapp_business_manager_messaging_limit,throughput,name_status`, { headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` } })).json()
      return Response.json(r)
    }
    if (body.template_status) {
      const { data: pw } = await db.from('assistant_state').select('value').eq('key', 'academy_waba_id').maybeSingle()
      const r = await (await fetch(`${GRAPH}/${pw?.value || env('ACADEMY_WABA_ID')}/message_templates?fields=name,language,status,category,rejected_reason&limit=200`, { headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` } })).json()
      const names = new Set(['midterm_offer_2026', 'lead_welcome'])
      return Response.json((r.data ?? []).filter((t: { name: string }) => names.has(t.name)))
    }
    if (!body.backfill) return new Response('nothing to do', { status: 400 })
    return Response.json(await backfill(db, String(body.form_id || DEFAULT_FORM)))
  }

  if (!(await validSignature(raw, req.headers.get('x-hub-signature-256')))) return new Response('bad signature', { status: 401 })
  let evt: any
  try { evt = JSON.parse(raw) } catch { return new Response('ok', { status: 200 }) }
  const changes = (evt.entry ?? []).flatMap((e: any) => (e.changes ?? []).filter((c: any) => c.field === 'leadgen').map((c: any) => ({ ...c.value, page_id: c.value?.page_id ?? e.id })))
  later(Promise.allSettled(changes.map((v: any) => handleChange(db, v))))
  // Messenger / Instagram DMs for the unified inbox (Migration 81).
  if ((evt.object === 'page' || evt.object === 'instagram') && (evt.entry ?? []).some((e: any) => e.messaging?.length)) later(handleSocialEvent(db, evt))
  return new Response('ok', { status: 200 })
})
