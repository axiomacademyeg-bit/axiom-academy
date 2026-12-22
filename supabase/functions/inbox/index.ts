import '../_shared/ops.ts'
// Unified inbox for the CRM (Migration 81): WhatsApp, Messenger and Instagram in one list. Admin only.
// POST {action:'list'}                         → threads, newest first, with unread counts (also pulls Messenger/Instagram from the Page, ≤ every 15 s)
// POST {action:'thread', channel, id, watching?} → last 200 messages, marks the chat read; watching keeps the AI quiet ~90 s
// POST {action:'mode', channel:'whatsapp', id, ai} → AI back now (ai=true) or a person takes the chat (ai=false)
// POST {action:'send', channel, id, text}      → sends as staff; WhatsApp also hands the chat to a person for 2h
// POST {action:'desk', channel, id, owner? | done:true}  → who handles the chat, or close it without a reply
// POST {action:'reopen', channel:'whatsapp', id} → approved template when the 24 h window is closed
// POST {action:'settings', mode?, open?, close?, wait_min?} → people or AI, working hours, alert delay
// POST {action:'canned_save', title, body, canned?} / {action:'canned_delete', canned}
// POST {action:'media', channel, id, message}  → short signed link to a message's voice note / photo / file
// POST {action:'voice', channel:'whatsapp', id, audio(base64), mime} → sends a recorded voice note
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { academyPhoneId } from '../_shared/academy.ts'
import { holdWhileViewing, setMode, staffMessage } from '../_shared/chat-mode.ts'
import { answered, deskCfg, deskOpen } from '../_shared/desk.ts'
import { agentOff } from '../_shared/whatsapp-control.ts'
import { GRAPH, waPost } from '../_shared/relay.ts'
import { downloadMedia } from '../_shared/voice.ts'
import { sendSocial, syncSocial, type SocialChannel } from '../_shared/social-inbox.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
type Channel = 'whatsapp' | SocialChannel
const CHANNELS: Channel[] = ['whatsapp', 'messenger', 'instagram']
const DAY = 864e5

async function list(db: SupabaseClient) {
  const [msgs, wa, social, reads, desk, admins, canned, cfg, off] = await Promise.all([
    db.from('academy_messages').select('channel, number, direction, author, body, created_at').order('created_at', { ascending: false }).limit(3000),
    db.from('academy_threads').select('number, name'),
    db.from('social_threads').select('channel, ext_id, name, username, avatar_url'),
    db.from('inbox_reads').select('channel, ext_id, read_at'),
    db.from('inbox_desk').select('channel, ext_id, waiting_since, done_at, owner_id'),
    db.from('profiles').select('id, full_name, email').eq('role', 'admin'),
    db.from('canned_replies').select('id, title, body').order('created_at'),
    deskCfg(db), agentOff(db),
  ])
  const desks = new Map((desk.data ?? []).map((d) => [`${d.channel}:${d.ext_id}`, d]))
  if (msgs.error) throw msgs.error
  const names = new Map<string, { name: string | null; username?: string | null; avatar_url?: string | null }>()
  for (const t of wa.data ?? []) names.set(`whatsapp:${t.number}`, { name: t.name })
  for (const t of social.data ?? []) names.set(`${t.channel}:${t.ext_id}`, t)
  const read = new Map((reads.data ?? []).map((r) => [`${r.channel}:${r.ext_id}`, r.read_at as string]))
  const threads = new Map<string, any>()
  for (const m of msgs.data ?? []) {
    const k = `${m.channel}:${m.number}`
    let t = threads.get(k)
    if (!t) {
      const n = names.get(k)
      t = { channel: m.channel, id: m.number, name: n?.name ?? null, username: n?.username ?? null, avatar_url: n?.avatar_url ?? null,
        last_text: m.body, last_at: m.created_at, last_dir: m.direction, last_author: m.author, last_in_at: null, unread: 0, owner_id: desks.get(k)?.owner_id ?? null, waiting_since: desks.get(k)?.waiting_since ?? null }
      threads.set(k, t)
    }
    if (m.direction === 'in') {
      t.last_in_at ??= m.created_at
      if (!read.get(k) || m.created_at > read.get(k)!) t.unread++
    }
  }
  // Messenger and Instagram have no automatic replies: whatever they wrote last is waiting, unless it was closed.
  for (const [k, t] of threads) if (t.channel !== 'whatsapp' && t.last_dir === 'in' && !(desks.get(k)?.done_at >= t.last_at)) t.waiting_since = t.last_at
  return { threads: [...threads.values()], canned: canned.data ?? [], admins: (admins.data ?? []).map((a) => ({ id: a.id, name: a.full_name?.split(' ')[0] || a.email })), desk: { ...cfg, people: off, open_now: deskOpen(cfg) } }
}

async function setDesk(db: SupabaseClient, channel: Channel, id: string, patch: Record<string, unknown>) {
  const { error } = await db.from('inbox_desk').upsert({ channel, ext_id: id, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'channel,ext_id' })
  if (error) throw error
}
/** The first person to answer a chat becomes its owner. */
async function claimChat(db: SupabaseClient, channel: Channel, id: string, me: string) {
  await db.from('inbox_desk').upsert({ channel, ext_id: id }, { onConflict: 'channel,ext_id', ignoreDuplicates: true })
  await db.from('inbox_desk').update({ owner_id: me }).eq('channel', channel).eq('ext_id', id).is('owner_id', null)
}
async function reopen(db: SupabaseClient, number: string) {
  const phoneId = await academyPhoneId(db)
  if (!phoneId) return { id: null, error: 'WhatsApp line not connected' }
  const r = await waPost({ to: number, type: 'template', template: { name: 'inbox_followup', language: { code: 'ar' } } }, phoneId)
  if (r.id) {
    await db.from('academy_messages').insert({ channel: 'whatsapp', number, direction: 'out', author: 'staff', kind: 'template', body: 'أهلاً بيك، عندنا رد على رسالتك الأخيرة. ابعتلنا أي رسالة هنا وهنكمل معاك.', wa_message_id: r.id })
    await answered(db, number)
  }
  return r
}

async function thread(db: SupabaseClient, channel: Channel, id: string, watching = false) {
  if (channel === 'whatsapp' && watching && !(await agentOff(db))) await holdWhileViewing(db, 'academy', id).catch(() => {})
  const { data, error } = await db.from('academy_messages').select('id, direction, author, kind, body, media_url, created_at, wa_message_id')
    .eq('channel', channel).eq('number', id).order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  await db.from('inbox_reads').upsert({ channel, ext_id: id, read_at: new Date().toISOString() })
  const msgs: any[] = (data ?? []).reverse()
  const ids = msgs.filter((m) => m.direction === 'out' && m.wa_message_id).map((m) => m.wa_message_id)
  if (channel === 'whatsapp' && ids.length) {
    const { data: rec } = await db.from('whatsapp_delivery_receipts').select('wa_message_id, status, error_text, event_at').in('wa_message_id', ids).order('event_at')
    const last = new Map<string, { status: string; error_text: string | null }>()
    for (const r of rec ?? []) last.set(r.wa_message_id, r)                // newest wins
    for (const m of msgs) { const r = last.get(m.wa_message_id); if (r) { m.status = r.status; m.status_error = r.error_text } }
  }
  for (const m of msgs) delete m.wa_message_id
  const lastIn = [...msgs].reverse().find((m) => m.direction === 'in')?.created_at
  let human_until: string | null = null
  if (channel === 'whatsapp') {
    const { data: mode } = await db.from('chat_modes').select('human_until').eq('line', 'academy').eq('number', id).maybeSingle()
    human_until = mode?.human_until ?? null
  }
  return { messages: msgs, window_open: !!lastIn && Date.now() - new Date(lastIn).getTime() < DAY, human_until }
}

async function send(db: SupabaseClient, channel: Channel, id: string, text: string) {
  if (channel !== 'whatsapp') return sendSocial(db, channel, id, text)
  const phoneId = await academyPhoneId(db)
  if (!phoneId) return { id: null, error: 'WhatsApp line not connected' }
  const r = await waPost({ to: id, type: 'text', text: { body: text.slice(0, 4000), preview_url: true } }, phoneId)
  if (r.id) {
    await db.from('academy_messages').insert({ channel, number: id, direction: 'out', author: 'staff', kind: 'text', body: text, wa_message_id: r.id })
    await staffMessage(db, 'academy', id)                            // the bot steps back while a person handles the chat
  }
  return r
}

const BUCKET = 'inbox-media'                                         // old Supabase copies (sb:), read only
const MEDIA = 'https://media.axiomacademyeg.com/inbox/'               // R2 via the axiom-media worker (r2:)
const EXT: Record<string, string> = { 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/amr': 'amr', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'application/pdf': 'pdf' }
const KEEP = /^(audio|image)\//                                       // voice notes + photos are copied; big files are not

async function r2Put(key: string, bytes: Uint8Array, mime: string) {
  const r = await fetch(MEDIA + key, { method: 'PUT', headers: { Authorization: `Bearer ${env('INBOX_KEY')}`, 'Content-Type': mime }, body: bytes as BodyInit })
  if (!r.ok) throw new Error(`r2 upload ${r.status}`)
}
async function r2Link(key: string) {
  const e = String(Math.floor(Date.now() / 1000) + 3600)
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env('INBOX_KEY')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${key}|${e}`))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${MEDIA}${key}?e=${e}&s=${sig}`
}
async function waInfo(mediaId: string) {
  const info = await (await fetch(`${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` } })).json().catch(() => ({}))
  return { mime: String(info.mime_type ?? 'application/octet-stream').split(';')[0], size: Number(info.file_size ?? 0) }
}

/** Voice notes and photos: copied once to R2, then short signed links. Big files: streamed from Meta on demand (raw). */
async function mediaLink(db: SupabaseClient, channel: Channel, number: string, messageId: string, raw: boolean): Promise<Response> {
  const { data: m } = await db.from('academy_messages').select('id, media_url, kind').eq('id', messageId).eq('channel', channel).eq('number', number).maybeSingle()
  const stored = (m?.media_url as string | undefined) ?? ''
  if (!m || !stored) return json({ error: 'no_media' }, 404)
  if (/^https?:/.test(stored)) return json({ url: stored })
  if (stored.startsWith('r2:')) return json({ url: await r2Link(stored.slice(3)) })
  if (stored.startsWith('sb:')) {
    const { data } = await db.storage.from(BUCKET).createSignedUrl(stored.slice(3), 3600)
    return data ? json({ url: data.signedUrl }) : json({ error: 'no_media' }, 404)
  }
  const mediaId = stored.replace(/^wa:/, '')
  const { mime } = await waInfo(mediaId)
  if (KEEP.test(mime) && env('INBOX_KEY')) {
    const bytes = await downloadMedia(mediaId, 16 * 1024 * 1024)
    const key = `whatsapp/${number}/${m.id}.${EXT[mime] ?? 'bin'}`
    await r2Put(key, bytes, mime)
    await db.from('academy_messages').update({ media_url: `r2:${key}` }).eq('id', m.id)
    return json({ url: await r2Link(key) })
  }
  if (!raw) return json({ raw: true, mime })                          // client asks again for the bytes
  const bytes = await downloadMedia(mediaId, 64 * 1024 * 1024)
  return new Response(bytes as BodyInit, { headers: { ...CORS, 'Content-Type': mime, 'Cache-Control': 'private, max-age=600' } })
}

async function sendVoice(db: SupabaseClient, number: string, b64: string, mimeIn: string) {
  const mime = mimeIn.split(';')[0]
  if (!['audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac'].includes(mime)) return { id: null, error: 'unsupported_audio' }
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  if (!bytes.length || bytes.length > 16 * 1024 * 1024) return { id: null, error: 'audio_too_large' }
  const phoneId = await academyPhoneId(db)
  if (!phoneId) return { id: null, error: 'WhatsApp line not connected' }
  const form = new FormData()
  form.append('messaging_product', 'whatsapp'); form.append('type', mime)
  form.append('file', new Blob([bytes as BlobPart], { type: mime }), `voice.${EXT[mime]}`)
  const up = await (await fetch(`${GRAPH}/${phoneId}/media`, { method: 'POST', headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` }, body: form })).json().catch(() => ({}))
  if (!up.id) return { id: null, error: up.error?.message ?? 'media upload failed' }
  const r = await waPost({ to: number, type: 'audio', audio: { id: up.id, ...(mime === 'audio/ogg' ? { voice: true } : {}) } }, phoneId)
  if (r.id) {
    const { data: row } = await db.from('academy_messages').insert({ channel: 'whatsapp', number, direction: 'out', author: 'staff', kind: 'audio', body: '[voice note]', wa_message_id: r.id }).select('id').single()
    if (row && env('INBOX_KEY')) {
      const key = `whatsapp/${number}/${row.id}.${EXT[mime]}`
      try { await r2Put(key, bytes, mime); await db.from('academy_messages').update({ media_url: `r2:${key}` }).eq('id', row.id) } catch (e) { console.error('[inbox] voice copy', e) }
    }
    await staffMessage(db, 'academy', number)
  }
  return r
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const auth = req.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401)
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: auth } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const { data: me } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (me?.role !== 'admin') return json({ error: 'forbidden' }, 403)
  try {
    const body = await req.json().catch(() => ({}))
    if (body.action === 'list') { await syncSocial(db).catch(e => console.error('syncSocial', e)); return json(await list(db)) }
    if (body.action === 'settings') {
      const hourOk = (h: unknown) => Number.isInteger(h) && Number(h) >= 0 && Number(h) <= 24
      const cfg = await deskCfg(db)
      const next = { open: hourOk(body.open) ? body.open : cfg.open, close: hourOk(body.close) ? body.close : cfg.close, wait_min: Number.isInteger(body.wait_min) && body.wait_min >= 1 && body.wait_min <= 240 ? body.wait_min : cfg.wait_min }
      const at = new Date().toISOString()
      const rows = [{ key: 'human_desk', value: JSON.stringify(next), updated_at: at }, ...(['human', 'ai'].includes(body.mode) ? [{ key: 'agent_mode', value: body.mode, updated_at: at }] : [])]
      const { error } = await db.from('assistant_state').upsert(rows)
      if (error) throw error
      // Back to the AI: chats nobody answered must not raise alerts later.
      if (body.mode === 'ai') await db.from('inbox_desk').update({ waiting_since: null, alerted_at: null }).not('waiting_since', 'is', null)
      return json({ ok: true })
    }
    if (body.action === 'canned_save') {
      const title = String(body.title ?? '').trim().slice(0, 80), text = String(body.body ?? '').trim().slice(0, 2000)
      if (!title || !text) return json({ error: 'empty' }, 400)
      const { error } = body.canned ? await db.from('canned_replies').update({ title, body: text }).eq('id', body.canned) : await db.from('canned_replies').insert({ title, body: text })
      if (error) throw error
      return json({ ok: true })
    }
    if (body.action === 'canned_delete') {
      const { error } = await db.from('canned_replies').delete().eq('id', String(body.canned ?? ''))
      if (error) throw error
      return json({ ok: true })
    }
    const channel = body.channel as Channel
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (!CHANNELS.includes(channel) || !id) return json({ error: 'bad_request' }, 400)
    if (body.action === 'thread') return json(await thread(db, channel, id, body.watching === true))
    if (body.action === 'desk') {
      if (body.done === true) await setDesk(db, channel, id, { waiting_since: null, alerted_at: null, done_at: new Date().toISOString() })
      if ('owner' in body) {
        const { data: who } = body.owner ? await db.from('profiles').select('id').eq('id', body.owner).eq('role', 'admin').maybeSingle() : { data: null }
        await setDesk(db, channel, id, { owner_id: who?.id ?? null })
      }
      return json({ ok: true })
    }
    if (body.action === 'reopen' && channel === 'whatsapp') {
      const r = await reopen(db, id)
      return r.id ? json({ ok: true }) : json({ error: r.error ?? 'send_failed' }, 502)
    }
    if (body.action === 'mode' && channel === 'whatsapp') {
      // ai=true → the AI answers again now (and the open page stops holding it); ai=false → a person takes the chat.
      const until = await setMode(db, 'academy', id, body.ai === true ? 0 : null, body.ai === true ? 'admin: AI back' : 'admin: takeover')
      return json({ ok: true, human_until: until })
    }
    if (body.action === 'send') {
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text || text.length > 4000) return json({ error: 'invalid_message' }, 400)
      const r = await send(db, channel, id, text)
      if (r.id) await claimChat(db, channel, id, user.id).catch(() => {})
      return r.id ? json({ ok: true }) : json({ error: r.error ?? 'send_failed' }, 502)
    }
    if (body.action === 'media') {
      return await mediaLink(db, channel, id, String(body.message ?? ''), body.raw === true)
    }
    if (body.action === 'voice') {
      if (channel !== 'whatsapp') return json({ error: 'voice_whatsapp_only' }, 400)
      const r = await sendVoice(db, id, String(body.audio ?? ''), String(body.mime ?? ''))
      if (r.id) await claimChat(db, channel, id, user.id).catch(() => {})
      return r.id ? json({ ok: true }) : json({ error: r.error ?? 'send_failed' }, 502)
    }
    return json({ error: 'unknown_action' }, 400)
  } catch (e) {
    console.error('[inbox]', e instanceof Error ? e.message : e)
    return json({ error: 'inbox_unavailable' }, 503)
  }
})
