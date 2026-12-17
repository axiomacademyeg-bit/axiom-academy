// Messenger + Instagram DMs → academy_messages (channel) + social_threads (Migration 81).
// Inbound arrives on meta-leads-webhook (one Page/Instagram callback per Meta app). Replies go out through the Page.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { GRAPH } from './relay.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
export type SocialChannel = 'messenger' | 'instagram'
const pageToken = () => env('META_PAGE_ACCESS_TOKEN')

/** Pulls name + photo once per contact (and again when missing). Failures leave the contact unnamed. */
async function profile(channel: SocialChannel, id: string) {
  const fields = channel === 'instagram' ? 'name,username,profile_pic' : 'first_name,last_name,profile_pic'
  try {
    const r = await fetch(`${GRAPH}/${id}?fields=${fields}`, { headers: { Authorization: `Bearer ${pageToken()}` }, signal: AbortSignal.timeout(6000) })
    const d = await r.json()
    if (d.error) return null
    const name = channel === 'instagram' ? (d.name || d.username) : [d.first_name, d.last_name].filter(Boolean).join(' ')
    return { name: name || null, username: d.username ?? null, avatar_url: d.profile_pic ?? null }
  } catch { return null }
}

function describe(msg: any): { kind: string; body: string; media_url: string | null } {
  const a = msg.attachments?.[0]
  if (msg.text) return { kind: 'text', body: String(msg.text), media_url: a?.payload?.url ?? null }
  if (a) return { kind: a.type ?? 'file', body: `[${a.type ?? 'file'}]`, media_url: a.payload?.url ?? null }
  if (msg.sticker_id) return { kind: 'sticker', body: '[sticker]', media_url: null }
  return { kind: 'unknown', body: '[message]', media_url: null }
}

/** Handles one webhook body whose object is "page" or "instagram". Delivery/read receipts are ignored. */
export async function handleSocialEvent(db: SupabaseClient, evt: any) {
  const channel: SocialChannel = evt.object === 'instagram' ? 'instagram' : 'messenger'
  for (const entry of evt.entry ?? []) {
    const ownId = String(entry.id ?? '')
    for (const m of entry.messaging ?? []) {
      const msg = m.message
      if (!msg?.mid || msg.is_deleted) continue
      const echo = Boolean(msg.is_echo) || String(m.sender?.id) === ownId
      const contact = String(echo ? m.recipient?.id : m.sender?.id)
      if (!contact || contact === 'undefined') continue
      const { data: dup } = await db.from('academy_messages').select('id').eq('wa_message_id', msg.mid).maybeSingle()
      if (dup) continue                                              // our own CRM reply echoed back, or a Meta retry
      const d = describe(msg)
      const at = m.timestamp ? new Date(Number(m.timestamp)).toISOString() : new Date().toISOString()
      await db.from('academy_messages').insert({
        channel, number: contact, direction: echo ? 'out' : 'in', author: echo ? 'staff' : 'customer',
        kind: d.kind, body: d.body.slice(0, 4000), media_url: d.media_url, wa_message_id: msg.mid, created_at: at,
      })
      const { data: t } = await db.from('social_threads').select('name, avatar_url').eq('channel', channel).eq('ext_id', contact).maybeSingle()
      const p = !t?.name || !t?.avatar_url ? await profile(channel, contact) : null
      await db.from('social_threads').upsert({
        channel, ext_id: contact, updated_at: new Date().toISOString(),
        ...(echo ? {} : { last_in_at: at }),
        ...(p ? { name: p.name ?? t?.name ?? null, username: p.username, avatar_url: p.avatar_url } : {}),
      })
    }
  }
}

/** Sends a CRM reply on Messenger or Instagram through the Page. Meta only allows it within 24h of their last message. */
export async function sendSocial(db: SupabaseClient, channel: SocialChannel, to: string, text: string) {
  const page = env('META_PAGE_ID')
  if (!page || !pageToken()) return { id: null, error: 'Page is not connected' }
  const r = await fetch(`${GRAPH}/${page}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${pageToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: to }, messaging_type: 'RESPONSE', message: { text: text.slice(0, 2000) } }),
  })
  const d = await r.json().catch(() => ({}))
  const id = (d.message_id as string | undefined) ?? null
  if (id) {
    await db.from('academy_messages').insert({ channel, number: to, direction: 'out', author: 'staff', kind: 'text', body: text, wa_message_id: id })
    await db.from('social_threads').upsert({ channel, ext_id: to, updated_at: new Date().toISOString() })
  }
  return { id, error: d.error?.message as string | undefined }
}

// Pull sync: Meta only pushes webhooks for people with a role on the app until App Review + Live mode,
// so the inbox also reads the Page's conversations directly and stores any message it does not have yet.
let lastSync = 0
function pulled(m: any): { kind: string; body: string; media_url: string | null } {
  const a = m.attachments?.data?.[0]
  const url = a?.image_data?.url ?? a?.video_data?.url ?? a?.file_url ?? null
  const kind = a ? (a.image_data ? 'image' : a.video_data ? 'video' : String(a.mime_type ?? '').startsWith('audio') ? 'audio' : 'file') : 'text'
  if (m.message) return { kind: a ? kind : 'text', body: String(m.message), media_url: url }
  if (a) return { kind, body: `[${kind}]`, media_url: url }
  return { kind: 'unknown', body: m.sticker ? '[sticker]' : '[message]', media_url: m.sticker ?? null }
}
export async function syncSocial(db: SupabaseClient, minGapMs = 15000) {
  const page = env('META_PAGE_ID')
  if (!page || !pageToken() || Date.now() - lastSync < minGapMs) return
  lastSync = Date.now()
  for (const channel of ['messenger', 'instagram'] as SocialChannel[]) {
    const fields = 'participants,updated_time,messages.limit(30){id,message,from,created_time,attachments,sticker}'
    let d: any
    try {
      const r = await fetch(`${GRAPH}/${page}/conversations?platform=${channel}&limit=20&fields=${encodeURIComponent(fields)}`,
        { headers: { Authorization: `Bearer ${pageToken()}` }, signal: AbortSignal.timeout(8000) })
      d = await r.json()
    } catch { continue }
    if (d?.error) { console.error('syncSocial', channel, d.error.message); continue }
    for (const c of d?.data ?? []) {
      const own = new Set([page, env('META_IG_ID') || '17841418218816050'])
      const other = (c.participants?.data ?? []).find((p: any) => !own.has(String(p.id)))
      if (!other) continue
      const contact = String(other.id)
      const msgs = (c.messages?.data ?? []) as any[]
      if (!msgs.length) continue
      const { data: have } = await db.from('academy_messages').select('wa_message_id').in('wa_message_id', msgs.map(m => m.id))
      const known = new Set((have ?? []).map((h: any) => h.wa_message_id))
      const fresh = msgs.filter(m => !known.has(m.id))
      if (fresh.length) {
        await db.from('academy_messages').insert(fresh.map(m => {
          const out = String(m.from?.id) !== contact
          const x = pulled(m)
          return { channel, number: contact, direction: out ? 'out' : 'in', author: out ? 'staff' : 'customer',
            kind: x.kind, body: x.body.slice(0, 4000), media_url: x.media_url, wa_message_id: m.id, created_at: m.created_time }
        }))
      }
      const lastIn = msgs.find(m => String(m.from?.id) === contact)?.created_time
      const { data: t } = await db.from('social_threads').select('name, avatar_url').eq('channel', channel).eq('ext_id', contact).maybeSingle()
      const p = !t?.avatar_url ? await profile(channel, contact) : null
      await db.from('social_threads').upsert({
        channel, ext_id: contact, updated_at: new Date().toISOString(),
        ...(lastIn ? { last_in_at: lastIn } : {}),
        name: p?.name ?? t?.name ?? other.name ?? other.username ?? null,
        ...(p ? { username: p.username, avatar_url: p.avatar_url } : {}),
      })
    }
  }
}
