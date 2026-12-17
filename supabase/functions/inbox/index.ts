// Unified inbox for the CRM (Migration 81): WhatsApp, Messenger and Instagram in one list. Admin only.
// POST {action:'list'}                         → threads, newest first, with unread counts
// POST {action:'thread', channel, id}          → last 200 messages, marks the chat read
// POST {action:'send', channel, id, text}      → sends as staff; WhatsApp also hands the chat to a person for 2h
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { academyPhoneId } from '../_shared/academy.ts'
import { staffMessage } from '../_shared/chat-mode.ts'
import { waPost } from '../_shared/relay.ts'
import { sendSocial, type SocialChannel } from '../_shared/social-inbox.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
type Channel = 'whatsapp' | SocialChannel
const CHANNELS: Channel[] = ['whatsapp', 'messenger', 'instagram']
const DAY = 864e5

async function list(db: SupabaseClient) {
  const [msgs, wa, social, reads] = await Promise.all([
    db.from('academy_messages').select('channel, number, direction, author, body, created_at').order('created_at', { ascending: false }).limit(3000),
    db.from('academy_threads').select('number, name'),
    db.from('social_threads').select('channel, ext_id, name, username, avatar_url'),
    db.from('inbox_reads').select('channel, ext_id, read_at'),
  ])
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
        last_text: m.body, last_at: m.created_at, last_dir: m.direction, last_author: m.author, last_in_at: null, unread: 0 }
      threads.set(k, t)
    }
    if (m.direction === 'in') {
      t.last_in_at ??= m.created_at
      if (!read.get(k) || m.created_at > read.get(k)!) t.unread++
    }
  }
  return [...threads.values()]
}

async function thread(db: SupabaseClient, channel: Channel, id: string) {
  const { data, error } = await db.from('academy_messages').select('id, direction, author, kind, body, media_url, created_at')
    .eq('channel', channel).eq('number', id).order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  await db.from('inbox_reads').upsert({ channel, ext_id: id, read_at: new Date().toISOString() })
  const msgs = (data ?? []).reverse()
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
    if (body.action === 'list') return json({ threads: await list(db) })
    const channel = body.channel as Channel
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (!CHANNELS.includes(channel) || !id) return json({ error: 'bad_request' }, 400)
    if (body.action === 'thread') return json(await thread(db, channel, id))
    if (body.action === 'send') {
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text || text.length > 4000) return json({ error: 'invalid_message' }, 400)
      const r = await send(db, channel, id, text)
      return r.id ? json({ ok: true }) : json({ error: r.error ?? 'send_failed' }, 502)
    }
    return json({ error: 'unknown_action' }, 400)
  } catch (e) {
    console.error('[inbox]', e instanceof Error ? e.message : e)
    return json({ error: 'inbox_unavailable' }, 503)
  }
})
