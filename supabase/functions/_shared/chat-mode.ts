// BOT or HUMAN per chat. A message staff type in the WhatsApp Business app (coexistence "echo") puts the chat
// in HUMAN mode: the AI stays quiet, operational session messages still go out (and are logged).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { answered } from './desk.ts'

export type Line = 'academy' | 'tutoring'
export type ChatCfg = { pause_min: number; reminder_min: number; debounce_ms: number }
export const DEFAULT_CHAT_CFG: ChatCfg = { pause_min: 10, reminder_min: 15, debounce_ms: 2500 }

export async function chatCfg(db: SupabaseClient): Promise<ChatCfg> {
  const { data } = await db.from('assistant_state').select('value').eq('key', 'chat_human_config').maybeSingle()
  try { return { ...DEFAULT_CHAT_CFG, ...JSON.parse(data?.value ?? '{}') } } catch { return DEFAULT_CHAT_CFG }
}

/** Is a person handling this chat right now? On a read error, stay quiet (true). */
export async function isHuman(db: SupabaseClient, line: Line, number: string, now = Date.now()) {
  const { data, error } = await db.from('chat_modes').select('human_until').eq('line', line).eq('number', number).maybeSingle()
  if (error) return true
  return Boolean(data?.human_until && Date.parse(data.human_until) > now)
}

const log = (db: SupabaseClient, line: Line, number: string, event: string, detail?: string) =>
  db.from('chat_mode_log').insert({ line, number, event, detail: detail?.slice(0, 500) ?? null })

/** HUMAN for `minutes` (default from config), or back to BOT with minutes = 0. */
export async function setMode(db: SupabaseClient, line: Line, number: string, minutes: number | null, by: string) {
  const mins = minutes ?? (await chatCfg(db)).pause_min
  const until = mins > 0 ? new Date(Date.now() + mins * 60000).toISOString() : null
  await db.from('chat_modes').upsert({ line, number, human_until: until, waiting_since: null, reminded_at: null, updated_at: new Date().toISOString() })
  await log(db, line, number, until ? 'human' : 'bot', by)
  return until
}

/** A staff message (echo) — HUMAN now, and the pause restarts. */
export async function staffMessage(db: SupabaseClient, line: Line, number: string) {
  await answered(db, number)
  return setMode(db, line, number, null, 'staff message')
}

/** A customer wrote while a person is handling the chat: start the "nobody answered" clock once. */
export async function customerWhileHuman(db: SupabaseClient, line: Line, number: string) {
  await db.from('chat_modes').update({ waiting_since: new Date().toISOString() }).eq('line', line).eq('number', number).is('waiting_since', null)
}

/** A transactional message (Zoom link, recording, notes) sent while a person handles the chat. */
export async function logOperational(db: SupabaseClient, line: Line, number: string, body: string) {
  return logIfHuman(db, line, number, 'operational_sent', body)
}

/** Record that something operational went ahead in a chat a person is handling. */
export async function logIfHuman(db: SupabaseClient, line: Line, number: string, event: string, detail: string) {
  if (await isHuman(db, line, number).catch(() => false)) { await log(db, line, number, event, detail); return true }
  return false
}

/** Every minute: one reminder per unanswered customer message in a HUMAN chat. */
export async function humanReminders(db: SupabaseClient, notify: (text: string) => Promise<unknown>) {
  const cfg = await chatCfg(db)
  const now = new Date()
  const { data } = await db.from('chat_modes').select('*').gt('human_until', now.toISOString())
    .lte('waiting_since', new Date(now.getTime() - cfg.reminder_min * 60000).toISOString()).is('reminded_at', null)
  for (const c of data ?? []) {
    const { data: claimed } = await db.from('chat_modes').update({ reminded_at: now.toISOString() }).eq('line', c.line).eq('number', c.number).is('reminded_at', null).select('number')
    if (!claimed?.length) continue
    const { data: thread } = c.line === 'academy' ? await db.from('academy_threads').select('name').eq('number', c.number).maybeSingle() : { data: null }
    const left = Math.max(0, Math.round((Date.parse(c.human_until) - now.getTime()) / 60000))
    await notify(`⏰ ${thread?.name ?? `+${c.number}`} (${c.line === 'academy' ? 'Axiom' : 'Tutoring'}) wrote ${cfg.reminder_min}+ min ago and nobody has replied. The bot is paused for this chat (${left} min left).\nReply from the phone app, or send "#bot ${c.number}" to let the bot answer.`)
    await log(db, c.line, c.number, 'reminder')
  }
}

/** "#bot 9665…" / "#stop Yasmine" sent to the assistant chat (never typed into the customer's chat). */
export function parseCommand(text: string): { mode: 'bot' | 'stop'; target: string } | null {
  const m = text.trim().match(/^#\s*(bot|stop|ai|human)\b\s*(.*)$/is)
  if (!m) return null
  return { mode: /bot|ai/i.test(m[1]) ? 'bot' : 'stop', target: m[2].trim() }
}

export type Contact = { name: string; number: string }
/** Who "#stop Yasmine" means. More than one person → ask (name + last 4 digits); "#stop Yasmine 1234" or "#stop 1234" picks. */
export function matchTarget(target: string, contacts: Contact[]): { number: string } | { choices: { name: string; last4: string }[] } | { none: true } {
  const full = target.replace(/\D/g, '').replace(/^00/, '')
  if (full.length >= 8) return { number: full }
  const last4 = target.match(/(?:^|\s)(\d{4})\s*$/)?.[1] ?? null
  const needle = target.replace(/(?:^|\s)\d{4}\s*$/, '').trim().toLowerCase()
  const byNumber = new Map<string, string>()
  for (const c of contacts) {
    if (needle && !c.name.toLowerCase().includes(needle)) continue
    if (last4 && !c.number.endsWith(last4)) continue
    if (!needle && !last4) continue
    if (!byNumber.has(c.number)) byNumber.set(c.number, c.name)
  }
  if (byNumber.size === 1) return { number: [...byNumber.keys()][0] }
  if (byNumber.size > 1) return { choices: [...byNumber].map(([n, name]) => ({ name, last4: n.slice(-4) })) }
  return { none: true }
}

/** A scheduling reply held because a person is handling the chat: alert once per offer, with the code and the message. */
export async function heldSchedulingReply(db: SupabaseClient, line: Line, number: string, offer: { code: string; revision: number }, text: string, notify: (t: string) => Promise<unknown>) {
  const tag = `${offer.code}/${offer.revision}`
  const { data } = await db.from('chat_mode_log').select('id').eq('line', line).eq('number', number).eq('event', 'scheduling_held').like('detail', `${tag}%`).limit(1)
  await log(db, line, number, 'scheduling_held', `${tag}: ${text}`)
  if (data?.length) return false
  await notify(`⏸ *${offer.code}* · +${number} answered the scheduling offer while you're handling their chat (bot paused):\n"${text.slice(0, 300)}"\nI did NOT act on it. Answer them yourself, or send "#bot ${number}" and ask them to reply again.`)
  return true
}

/** The admin has this chat open in the CRM: keep the AI quiet for a short rolling window (renewed by the open page). */
export async function holdWhileViewing(db: SupabaseClient, line: Line, number: string, seconds = 90) {
  const until = Date.now() + seconds * 1000
  const { data } = await db.from('chat_modes').select('human_until').eq('line', line).eq('number', number).maybeSingle()
  if (data?.human_until && Date.parse(data.human_until) >= until) return
  await db.from('chat_modes').upsert({ line, number, human_until: new Date(until).toISOString(), updated_at: new Date().toISOString() })
}
