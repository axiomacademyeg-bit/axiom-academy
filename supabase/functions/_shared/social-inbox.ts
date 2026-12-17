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
