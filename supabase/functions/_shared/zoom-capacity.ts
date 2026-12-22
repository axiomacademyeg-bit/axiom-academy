// Zoom capacity: one licensed Zoom user (host) runs one meeting at a time on a Pro plan.
// zoom_busy mirrors every upcoming meeting on each host (the account is shared with the sister academy,
// so their classes count too). Used to pick a free host, warn the admin about clashes, steer bookings to
// free times and say when another licence is worth buying.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin } from './relay.ts'

const MIN = 60000
export type Win = { s: number; e: number }
export type Host = { id: string; label: string; zoom_user_id: string; priority: number }

/** Two windows clash when they come closer than the buffer. */
export const clashes = (a: Win, b: Win, bufMs: number) => a.s < b.e + bufMs && b.s < a.e + bufMs

/** Most meetings from `busy` running at the same moment inside `slot` (buffer included). */
export function peakDuring(slot: Win, busy: Win[], bufMs: number): number {
  // Each meeting holds its host until end + buffer; two meetings 15 min apart with a 10 min buffer can share one.
  const hits = busy.filter((b) => clashes(slot, b, bufMs)).map((b) => ({ s: Math.max(b.s, slot.s), e: Math.min(b.e + bufMs, slot.e + bufMs) }))
  const ev = hits.flatMap((h) => [[h.s, 1], [h.e, -1]] as [number, number][]).sort((x, y) => x[0] - y[0] || x[1] - y[1])
  let cur = 0, peak = 0
  for (const [, d] of ev) { cur += d; peak = Math.max(peak, cur) }
  return peak
}

/** Is there a Zoom host left for this slot? */
export const slotFree = (slot: Win, busy: Win[], capacity: number, bufMs: number) => peakDuring(slot, busy, bufMs) < capacity

const cairoHour = (ms: number) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)))
const cairoDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(ms))

/** Nearest free starts on the same Cairo day (08:00 to 23:00), every 30 min, closest first. */
export function nearestFree(slot: Win, busy: Win[], capacity: number, bufMs: number, limit = 3, notBefore = Date.now() + 2 * 3600e3): number[] {
  const dur = slot.e - slot.s, day = cairoDay(slot.s), out: number[] = []
  for (let k = 1; k <= 30 && out.length < limit; k++) {
    for (const dir of [-1, 1]) {
      const s = slot.s + dir * k * 30 * MIN
      if (s < notBefore || cairoDay(s) !== day || cairoHour(s) < 8 || cairoHour(s + dur - MIN) >= 23) continue
      if (slotFree({ s, e: s + dur }, busy, capacity, bufMs)) out.push(s)
      if (out.length >= limit) break
    }
  }
  return out.sort((a, b) => Math.abs(a - slot.s) - Math.abs(b - slot.s))
}

export async function bufferMs(db: SupabaseClient) {
  const { data } = await db.from('assistant_state').select('value').eq('key', 'zoom_buffer_min').maybeSingle()
  const n = Number(data?.value ?? 10)
  return (Number.isFinite(n) ? n : 10) * MIN
}

export async function activeHosts(db: SupabaseClient): Promise<Host[]> {
  const { data } = await db.from('zoom_hosts').select('id, label, zoom_user_id, priority').eq('active', true).order('priority').order('created_at')
  return (data ?? []) as Host[]
}

type BusyRow = Win & { host: string | null; session: string | null; meeting: string | null }

/** Every meeting near a window: Zoom's mirror plus Axiom classes not mirrored yet.
 *  `soft` also counts requests (not confirmed yet) so the admin sees demand, not only meetings. */
async function busyNear(db: SupabaseClient, from: number, to: number, opts: { exclude?: string; soft?: boolean } = {}): Promise<BusyRow[]> {
  const pad = 6 * 3600e3
  const [{ data: zb }, { data: ss }] = await Promise.all([
    db.from('zoom_busy').select('meeting_id, host_id, starts_at, ends_at, session_id').lt('starts_at', new Date(to + pad).toISOString()).gt('ends_at', new Date(from - pad).toISOString()),
    db.from('sessions').select('id, starts_at, duration, status, zoom_meeting_id, zoom_host_id, is_test')
      .in('status', opts.soft ? ['requested', 'scheduled'] : ['scheduled'])
      .lt('starts_at', new Date(to + pad).toISOString()).gt('starts_at', new Date(from - 2 * pad).toISOString()),
  ])
  const linkedIds = [...new Set((zb ?? []).map((b) => b.session_id).filter(Boolean))] as string[]
  const { data: linked } = linkedIds.length ? await db.from('sessions').select('id, status').in('id', linkedIds) : { data: [] }
  const cancelled = new Set((linked ?? []).filter((x) => x.status === 'cancelled').map((x) => x.id))
  const self = (ss ?? []).find((x) => x.id === opts.exclude)
  const rows: BusyRow[] = (zb ?? [])
    .filter((b) => !(opts.exclude && b.session_id === opts.exclude) && !(self?.zoom_meeting_id && b.meeting_id === self.zoom_meeting_id) && !cancelled.has(b.session_id))
    .map((b) => ({ s: Date.parse(b.starts_at), e: Date.parse(b.ends_at), host: b.host_id, session: b.session_id, meeting: b.meeting_id }))
  const mirrored = new Set(rows.map((r) => r.meeting))
  for (const x of ss ?? []) {
    if (x.is_test || x.id === opts.exclude) continue
    if (x.zoom_meeting_id && mirrored.has(x.zoom_meeting_id)) continue
    const s = Date.parse(x.starts_at)
    rows.push({ s, e: s + (x.duration ?? 60) * MIN, host: x.zoom_host_id ?? null, session: x.id, meeting: x.zoom_meeting_id ?? null })
  }
  return rows
}

/** A host with nothing clashing in this slot, best priority first (`prefer` first when given). When every
 *  host is busy: the preferred/first host, free=false, and the clashing classes so the admin can decide. */
export async function pickZoomHost(db: SupabaseClient, sessionId: string, startIso: string, durationMin: number, prefer?: string | null) {
  const hosts = await activeHosts(db)
  const buf = await bufferMs(db)
  const slot = { s: Date.parse(startIso), e: Date.parse(startIso) + durationMin * MIN }
  const busy = (await busyNear(db, slot.s, slot.e, { exclude: sessionId })).filter((b) => clashes(slot, b, buf))
  // A confirmed class without a host yet sits on the first host (that is where it was created).
  const first = hosts[0]?.id ?? null
  const onHost = (h: string) => busy.filter((b) => (b.host ?? first) === h)
  const order = prefer ? [...hosts.filter((h) => h.id === prefer), ...hosts.filter((h) => h.id !== prefer)] : hosts
  const free = order.find((h) => onHost(h.id).length === 0)
  if (free) return { host: free, free: true as const, clashWith: [] as string[] }
  return { host: order[0] ?? null, free: false as const, clashWith: busy.map((b) => b.session ?? `zoom:${b.meeting}`) }
}

/** Load for a slot from the admin's view (requests count too): used on the new-booking card. */
export async function slotLoad(db: SupabaseClient, sessionId: string, startIso: string, durationMin: number) {
  const buf = await bufferMs(db)
  const capacity = Math.max(1, (await activeHosts(db)).length)
  const slot = { s: Date.parse(startIso), e: Date.parse(startIso) + durationMin * MIN }
  const busy = await busyNear(db, slot.s, slot.e, { exclude: sessionId, soft: true })
  const peak = peakDuring(slot, busy, buf)
  return { capacity, peak, free: peak < capacity, suggestions: peak < capacity ? [] : nearestFree(slot, busy, capacity, buf) }
}

export const fmtCairo = (ms: number) => new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(ms))
const fmtTime = (ms: number) => new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit' }).format(new Date(ms))
const fmtDay = (ms: number) => new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'numeric' }).format(new Date(ms))

/** One line for the new-booking card. */
export function loadLine(l: { capacity: number; peak: number; free: boolean; suggestions: number[] }) {
  if (l.free) return l.peak ? `فاضي (${l.peak} حصة تانية قريبة، عندنا ${l.capacity} حساب)` : 'فاضي'
  return `زحمة: ${l.peak} حصة في نفس الوقت وعندنا ${l.capacity} حساب زوم بس.${l.suggestions.length ? ` أقرب مواعيد فاضية: ${l.suggestions.map(fmtTime).join(' · ')}` : ''}`
}

/** Card for a confirmed class that shares its time with another class while no host is free. Once per class. */
export async function alertZoomClash(db: SupabaseClient, s: { id: string; ref?: number | null; starts_at: string; duration?: number | null }, clashWith: string[]) {
  const { data: claimed } = await db.from('sessions').update({ zoom_conflict_at: new Date().toISOString() }).eq('id', s.id).is('zoom_conflict_at', null).select('id')
  if (!claimed?.length) return
  const ids = clashWith.filter((x) => !x.startsWith('zoom:'))
  const { data: other } = ids.length ? await db.from('sessions').select('ref').in('id', ids) : { data: [] }
  const refs = (other ?? []).map((x) => `S-${x.ref}`)
  const outside = clashWith.length - ids.length
  const l = await slotLoad(db, s.id, s.starts_at, s.duration ?? 60)
  const parts = [...refs, ...(outside ? [`${outside} اجتماع تاني على نفس حساب الزوم (الأكاديمية الشقيقة)`] : [])]
  await notifyAdmin(db, [
    `⚠️ *زوم: تعارض في المواعيد* (S-${s.ref ?? '?'})`,
    `${fmtCairo(Date.parse(s.starts_at))} متداخلة مع ${parts.join(' و')}.`,
    'حساب الزوم الواحد بيشغّل اجتماع واحد بس في نفس الوقت، فواحدة منهم مش هتشتغل.',
    l.suggestions.length ? `أقرب مواعيد فاضية: ${l.suggestions.map(fmtTime).join(' · ')}` : 'مفيش ميعاد فاضي قريب في نفس اليوم.',
    'الحل: حرّك واحدة منهم، أو ضيف لايسنس زوم تاني (CRM → الرئيسية → زوم).',
  ].join('\n'))
}

/** Mirror each host's upcoming Zoom meetings (at most every 10 minutes unless forced). */
export async function syncZoomBusy(db: SupabaseClient, force = false) {
  const { data: last } = await db.from('assistant_state').select('value').eq('key', 'zoom_sync_at').maybeSingle()
  if (!force && last?.value && Date.now() - Date.parse(last.value) < 10 * MIN) return { skipped: true }
  await db.from('assistant_state').upsert({ key: 'zoom_sync_at', value: new Date().toISOString(), updated_at: new Date().toISOString() })
  const { zoomToken, lastZoomScope } = await import('./sessions.ts')
  let token: string
  try { token = await zoomToken() } catch (e) { return { error: String((e as Error).message ?? e) } }
  const scope = lastZoomScope()
  if (scope) await db.from('assistant_state').upsert({ key: 'zoom_token_scope', value: scope, updated_at: new Date().toISOString() })
  const out: Record<string, number | string> = {}
  for (const h of await activeHosts(db)) {
    const started = new Date().toISOString()
    try {
      const seen: { meeting_id: string; host_id: string; starts_at: string; ends_at: string; synced_at: string }[] = []
      let next = ''
      for (let page = 0; page < 10; page++) {
        const r = await fetch(`https://api.zoom.us/v2/users/${encodeURIComponent(h.zoom_user_id)}/meetings?type=upcoming&page_size=300${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`, { headers: { Authorization: `Bearer ${token}` } })
        const d = await r.json()
        if (!r.ok) throw new Error(`${d.code ?? r.status}: ${d.message ?? ''}`)
        for (const m of d.meetings ?? []) {
          if (!m.start_time) continue
          const s = Date.parse(m.start_time)
          seen.push({ meeting_id: String(m.id), host_id: h.id, starts_at: new Date(s).toISOString(), ends_at: new Date(s + (m.duration ?? 60) * MIN).toISOString(), synced_at: started })
        }
        next = d.next_page_token ?? ''
        if (!next) break
      }
      const { data: linked } = seen.length ? await db.from('sessions').select('id, zoom_meeting_id').in('zoom_meeting_id', seen.map((x) => x.meeting_id)) : { data: [] }
      const bySession = new Map((linked ?? []).map((x) => [String(x.zoom_meeting_id), x.id]))
      if (seen.length) await db.from('zoom_busy').upsert(seen.map((x) => ({ ...x, session_id: bySession.get(x.meeting_id) ?? null })))
      await db.from('zoom_busy').delete().eq('host_id', h.id).lt('synced_at', started).gt('starts_at', new Date().toISOString())
      await db.from('zoom_hosts').update({ last_sync_at: started, last_error: null }).eq('id', h.id)
      out[h.label] = seen.length
    } catch (e) {
      const msg = String((e as Error).message ?? e).slice(0, 300)
      await db.from('zoom_hosts').update({ last_error: msg }).eq('id', h.id)
      out[h.label] = msg
    }
  }
  await db.from('zoom_busy').delete().lt('ends_at', new Date(Date.now() - 86400e3).toISOString())
  return out
}

export type DayLoad = { day: string; first: number; classes: number; peak: number }

/** Per Cairo day: number of meetings and the most running at once (buffer included). */
export function dayLoads(busy: Win[], bufMs: number): DayLoad[] {
  const byDay = new Map<string, Win[]>()
  for (const b of busy) byDay.set(cairoDay(b.s), [...(byDay.get(cairoDay(b.s)) ?? []), b])
  return [...byDay.entries()].sort().map(([day, list]) => {
    const ev = list.flatMap((b) => [[b.s, 1], [b.e + bufMs, -1]] as [number, number][]).sort((x, y) => x[0] - y[0] || x[1] - y[1])
    let cur = 0, peak = 0
    for (const [, d] of ev) { cur += d; peak = Math.max(peak, cur) }
    return { day, first: Math.min(...list.map((b) => b.s)), classes: list.length, peak }
  })
}

/** Owner's rule: spread classes over the day first; only when a busy day (5+ classes) still clashes is a
 *  second Zoom licence worth buying. Once a day after 09:00 Cairo, looking 14 days ahead. */
export async function zoomAdvisor(db: SupabaseClient, now = Date.now()) {
  if (cairoHour(now) < 9) return null
  const today = cairoDay(now)
  const { data: last } = await db.from('assistant_state').select('value').eq('key', 'zoom_advice_day').maybeSingle()
  if (last?.value === today) return null
  await db.from('assistant_state').upsert({ key: 'zoom_advice_day', value: today, updated_at: new Date().toISOString() })
  const buf = await bufferMs(db)
  const capacity = Math.max(1, (await activeHosts(db)).length)
  const busy = await busyNear(db, now, now + 14 * 86400e3, { soft: true })
  const clashDays = dayLoads(busy.filter((b) => b.s >= now && b.s < now + 14 * 86400e3), buf).filter((d) => d.peak > capacity)
  if (!clashDays.length) return { clashDays: 0, heavy: 0 }
  const heavy = clashDays.filter((d) => d.classes >= 5)
  await notifyAdmin(db, [
    `📊 *زوم: تعارض في الأسبوعين الجايين* (عندنا ${capacity} حساب زوم)`,
    ...clashDays.slice(0, 6).map((d) => `• ${fmtDay(d.first)}: ${d.classes} حصص، أقصى تداخل ${d.peak}`),
    heavy.length
      ? `💡 ${heavy.length === 1 ? 'اليوم ده زحمة فعلاً' : 'الأيام دي زحمة فعلاً'} (5 حصص أو أكتر) والتوزيع صعب: ننصح بلايسنس زوم تاني. اشتري Pro license تانية على نفس حساب الزوم، وضيف إيميلها في CRM → الرئيسية → زوم، والسيستم هيستخدمها لوحده.`
      : '💡 الأيام دي مش زحمة: الأحسن نحرّك الحصة المتداخلة لميعاد فاضي بدل ما نشتري حساب. المواعيد الفاضية بتظهر للطالب وهو بيحجز.',
  ].join('\n'))
  return { clashDays: clashDays.length, heavy: heavy.length }
}
