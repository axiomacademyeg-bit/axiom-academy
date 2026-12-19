// The human desk: which WhatsApp chats wait for a person, the out-of-hours note, and the "nobody answered" alert.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export type DeskCfg = { open: number; close: number; wait_min: number }
export const DESK_DEFAULT: DeskCfg = { open: 10, close: 24, wait_min: 10 }
const NIGHT_GAP_H = 10

export async function deskCfg(db: SupabaseClient): Promise<DeskCfg> {
  const { data } = await db.from('assistant_state').select('value').eq('key', 'human_desk').maybeSingle()
  try { return { ...DESK_DEFAULT, ...JSON.parse(data?.value ?? '{}') } } catch { return DESK_DEFAULT }
}
const cairoHour = (now: number) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)))
/** close may pass midnight: 10 → 2 means until 2 am. */
export function deskOpen(c: DeskCfg, now = Date.now()) {
  const h = cairoHour(now), close = c.close % 24
  return c.open === close ? true : c.open < (close || 24) ? h >= c.open && h < (close || 24) : h >= c.open || h < close
}
const hour = (h: number) => { const x = h % 24; return `${x % 12 || 12} ${x < 12 ? (x === 0 ? 'بالليل' : 'الصبح') : x < 18 ? 'الضهر' : 'بالليل'}` }
export const nightText = (c: DeskCfg) => `وصلتنا رسالتك 👌 مواعيد الرد من ${hour(c.open)} لـ ${hour(c.close)}، وأول ما نفتح هنرد عليك هنا.`

/** A person answered (CRM or phone app): nothing is waiting in this chat any more. */
export const answered = (db: SupabaseClient, number: string, channel = 'whatsapp') =>
  db.from('inbox_desk').update({ waiting_since: null, alerted_at: null, updated_at: new Date().toISOString() }).eq('channel', channel).eq('ext_id', number)

type Hooks = { send: (body: string) => Promise<unknown>; notify: (body: string) => Promise<unknown> }
/** Nothing automatic handled this message, so it waits for a person. */
export async function waitForPerson(db: SupabaseClient, number: string, label: string, text: string, hooks: Hooks, now = Date.now()) {
  const at = new Date(now).toISOString()
  await db.from('inbox_desk').upsert({ channel: 'whatsapp', ext_id: number }, { onConflict: 'channel,ext_id', ignoreDuplicates: true })
  await db.from('inbox_desk').update({ waiting_since: at, alerted_at: null, updated_at: at }).eq('channel', 'whatsapp').eq('ext_id', number).is('waiting_since', null)
  // Minutes matter around a session, whatever the hour.
  if (await sessionNow(db, number, now)) {
    const { data: claimed } = await db.from('inbox_desk').update({ alerted_at: at }).eq('channel', 'whatsapp').eq('ext_id', number).is('alerted_at', null).select('ext_id')
    if (claimed?.length) await hooks.notify(`🕐 *${label}* (+${number}) بعت رسالة وعنده حصة دلوقتي أو قريبة:\n"${text.slice(0, 300)}"\nhttps://axiomacademyeg.com/admin/inbox`)
    return
  }
  const cfg = await deskCfg(db)
  if (deskOpen(cfg, now)) return
  const { data: first } = await db.from('inbox_desk').update({ night_sent_at: at }).eq('channel', 'whatsapp').eq('ext_id', number)
    .or(`night_sent_at.is.null,night_sent_at.lt.${new Date(now - NIGHT_GAP_H * 3600e3).toISOString()}`).select('ext_id')
  if (first?.length) await hooks.send(nightText(cfg))
}

/** A session running now or starting within 30 minutes, for this number (student or tutor). */
async function sessionNow(db: SupabaseClient, number: string, now: number) {
  const { data: people } = await db.from('profiles').select('id, phone').in('role', ['student', 'tutor']).not('phone', 'is', null)
  const me = (people ?? []).find((p) => String(p.phone).replace(/\D/g, '').replace(/^00/, '') === number)
  if (!me) return false
  const { data } = await db.from('sessions').select('starts_at, duration').or(`student_id.eq.${me.id},tutor_id.eq.${me.id}`).eq('status', 'scheduled').eq('schedule_state', 'confirmed')
    .gte('starts_at', new Date(now - 4 * 3600e3).toISOString()).lte('starts_at', new Date(now + 30 * 60000).toISOString())
  return (data ?? []).some((s) => Date.parse(s.starts_at) + s.duration * 60000 > now)
}

/** Every minute, in working hours: one alert per chat that has waited too long. Night messages alert at opening time. */
export async function deskTick(db: SupabaseClient, notify: Hooks['notify'], now = Date.now()) {
  const cfg = await deskCfg(db)
  if (!deskOpen(cfg, now)) return
  const { data } = await db.from('inbox_desk').select('ext_id, waiting_since').eq('channel', 'whatsapp').is('alerted_at', null)
    .lte('waiting_since', new Date(now - cfg.wait_min * 60000).toISOString()).order('waiting_since').limit(50)
  const late: string[] = []
  for (const c of data ?? []) {
    const { data: claimed } = await db.from('inbox_desk').update({ alerted_at: new Date(now).toISOString() }).eq('channel', 'whatsapp').eq('ext_id', c.ext_id).is('alerted_at', null).not('waiting_since', 'is', null).select('ext_id')
    if (!claimed?.length) continue
    const [{ data: t }, { data: last }] = await Promise.all([
      db.from('academy_threads').select('name').eq('number', c.ext_id).maybeSingle(),
      db.from('academy_messages').select('body').eq('number', c.ext_id).eq('direction', 'in').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    ])
    late.push(`• ${t?.name ?? `+${c.ext_id}`} · ${Math.round((now - Date.parse(c.waiting_since)) / 60000)} دقيقة: "${String(last?.body ?? '').slice(0, 120)}"`)
  }
  if (late.length) await notify(`🕐 *${late.length === 1 ? 'محادثة مستنية رد' : `${late.length} محادثات مستنية رد`}*\n${late.join('\n').slice(0, 2500)}\nhttps://axiomacademyeg.com/admin/inbox`)
}
