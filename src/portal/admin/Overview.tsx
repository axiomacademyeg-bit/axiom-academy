import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Clock, Eye, EyeOff, Video } from 'lucide-react'
import { Link } from '../../lib/router'
import { useAuth } from '../../lib/auth'
import { supabase } from '../../lib/supabase'
import { DAY, useCrm, useS } from './data'
import { Avatar, Empty, Kpi, PageHeader, Panel } from './ui'
import { useTick } from '../motion'

type Pulse = { heartbeat_age_s: number | null; errors_15m: number; classes_today: number }
const PULSE_T = {
  en: { live: 'Automation live', stalled: 'Automation stalled', tick: 'last tick', errors: 'Errors 15m', today: 'Classes today', cairo: 'Cairo' },
  ar: { live: 'الأتمتة شغالة', stalled: 'الأتمتة واقفة', tick: 'آخر نبضة', errors: 'أخطاء ١٥ دقيقة', today: 'جلسات النهارده', cairo: 'القاهرة' },
}

/** One-line live readout: the minute-by-minute automation, recent errors, today's classes, Cairo time. */
function SystemPulse() {
  const { lang } = useS()
  const t = lang === 'ar' ? PULSE_T.ar : PULSE_T.en
  const now = useTick(1000)
  const [pulse, setPulse] = useState<Pulse | null>(null)
  const [at, setAt] = useState(0)
  useEffect(() => {
    let live = true
    const load = () => { if (document.visibilityState !== 'visible') return; void supabase.rpc('system_pulse' as never).then(({ data }) => { if (live && data) { setPulse(data as unknown as Pulse); setAt(Date.now()) } }) }
    load()
    const id = setInterval(load, 20000)
    return () => { live = false; clearInterval(id) }
  }, [])
  if (!pulse) return null
  const age = pulse.heartbeat_age_s == null ? null : pulse.heartbeat_age_s + Math.round((now - at) / 1000)
  const ok = age != null && age < 180
  const clock = new Date(now).toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return (
    <div className="ax-pulse" role="status">
      <span className={ok ? 'ok' : 'bad'}><i aria-hidden />{ok ? t.live : t.stalled}{age != null && <> · {t.tick} <b dir="ltr">{age}s</b></>}</span>
      <span className={pulse.errors_15m ? 'bad' : 'ok'}>{t.errors} <b dir="ltr">{pulse.errors_15m}</b></span>
      <span>{t.today} <b dir="ltr">{pulse.classes_today}</b></span>
      <span>{t.cairo} <b dir="ltr">{clock}</b></span>
    </div>
  )
}

type ZHost = { id: string; label: string; zoom_user_id: string; active: boolean; priority: number; last_sync_at: string | null; last_error: string | null }
const ZOOM_T = {
  en: { title: 'Zoom capacity', hosts: 'Licensed hosts', week: 'Next 7 days', classes: 'classes', peak: 'at once', ok: 'fits', clash: 'clash', synced: 'synced', never: 'not synced yet', add: 'Add licence', label: 'Name', email: 'Licensed user email', on: 'Active', off: 'Off', hint: 'Each Pro licence hosts one class at a time. Buy a second licence on the same Zoom account, then add its email here; new classes use it automatically.', scope: 'Zoom app is missing a scope, so only Axiom classes are counted.' },
  ar: { title: 'سعة زوم', hosts: 'الرخص', week: 'الأيام السبعة الجاية', classes: 'حصص', peak: 'في نفس الوقت', ok: 'كفاية', clash: 'تعارض', synced: 'آخر مزامنة', never: 'لسه متزامنش', add: 'إضافة رخصة', label: 'الاسم', email: 'إيميل المستخدم المرخّص', on: 'شغالة', off: 'موقوفة', hint: 'كل رخصة Pro بتشغّل حصة واحدة في نفس الوقت. اشتري رخصة تانية على نفس حساب زوم وضيف إيميلها هنا، والحصص الجديدة هتستخدمها لوحدها.', scope: 'تطبيق زوم ناقصه صلاحية، فبنحسب حصص أكسيوم بس.' },
}

/** Most classes at once among windows (same sweep as _shared/zoom-capacity.ts peakDuring). */
function peakOf(list: { s: number; e: number }[], bufMs: number) {
  const ev = list.flatMap((x) => [[x.s - bufMs / 2, 1], [x.e + bufMs / 2, -1]] as [number, number][]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let cur = 0, peak = 0
  for (const [, d] of ev) { cur += d; peak = Math.max(peak, cur) }
  return peak
}

/** Licensed Zoom hosts and how full the next week is; adding a licence here is all a second account needs (scenario 59). */
function ZoomPanel() {
  const { lang, fmtDate } = useS()
  const t = lang === 'ar' ? ZOOM_T.ar : ZOOM_T.en
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [hosts, setHosts] = useState<ZHost[]>([])
  const [load, setLoad] = useState<{ capacity: number; buffer_min: number; busy: { s: string; e: string }[] } | null>(null)
  const [label, setLabel] = useState('')
  const [email, setEmail] = useState('')
  const [err, setErr] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any
  const refresh = () => {
    void db.from('zoom_hosts').select('*').order('priority').order('created_at').then(({ data }: { data: ZHost[] | null }) => setHosts(data ?? []))
    const from = new Date(), to = new Date(Date.now() + 7 * DAY)
    void supabase.rpc('zoom_busy_times' as never, { p_from: from.toISOString(), p_to: to.toISOString() } as never).then(({ data }) => setLoad(data as never))
  }
  useEffect(refresh, []) // eslint-disable-line react-hooks/exhaustive-deps
  const days = useMemo(() => {
    if (!load) return []
    const key = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
    const by = new Map<string, { s: number; e: number }[]>()
    for (let i = 0; i < 7; i++) by.set(key(Date.now() + i * DAY), [])
    for (const b of load.busy) { const w = { s: Date.parse(b.s), e: Date.parse(b.e) }; by.get(key(w.s))?.push(w) }
    return [...by].map(([day, list]) => ({ day, n: list.length, peak: peakOf(list, load.buffer_min * 60000) }))
  }, [load])
  const add = async () => {
    setErr('')
    const mail = email.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) { setErr(t.email); return }
    const { error } = await db.from('zoom_hosts').insert({ label: label.trim() || mail, zoom_user_id: mail, priority: 100 + hosts.length * 10 })
    if (error) { setErr(error.message); return }
    setLabel(''); setEmail(''); refresh()
  }
  const toggle = async (h: ZHost) => { await db.from('zoom_hosts').update({ active: !h.active }).eq('id', h.id); refresh() }
  const cap = load?.capacity ?? Math.max(1, hosts.filter((h) => h.active).length)
  const scopeMissing = hosts.some((h) => h.active && /4711|scope/i.test(h.last_error ?? ''))
  return (
    <Panel title={<>{t.title} <span className="ax-zcap" dir="ltr">×{cap}</span></>}>
      <div className="ax-zoom">
        <ol className="ax-zweek" aria-label={t.week}>
          {days.map((d) => (
            <li key={d.day} className={d.peak > cap ? 'clash' : d.n ? 'busy' : ''}>
              <small>{new Date(`${d.day}T12:00`).toLocaleDateString(locale, { weekday: 'short' })}</small>
              <b dir="ltr">{d.n}</b>
              <span className="ax-zbar" aria-hidden><i style={{ transform: `scaleY(${Math.min(1, d.peak / Math.max(cap, 1) / 1.5)})` }} /></span>
              <small>{d.peak > cap ? t.clash : `${d.peak}/${cap} ${t.peak}`}</small>
            </li>
          ))}
        </ol>
        <ul className="rows">
          {hosts.map((h) => (
            <li key={h.id}>
              <div className="grow">
                <b dir="auto">{h.label}</b>
                <small><bdi dir="ltr">{h.zoom_user_id === 'me' ? 'account owner' : h.zoom_user_id}</bdi> · {h.last_sync_at ? `${t.synced} ${fmtDate(h.last_sync_at)}` : t.never}</small>
                {h.last_error && <small className="red" dir="ltr">{h.last_error.slice(0, 140)}</small>}
              </div>
              <button type="button" className={`btn sm ${h.active ? '' : 'danger'}`} onClick={() => void toggle(h)} aria-pressed={h.active}>{h.active ? t.on : t.off}</button>
            </li>
          ))}
        </ul>
        {scopeMissing && <p className="ax-znote">{t.scope}</p>}
        <p className="ax-znote">{t.hint}</p>
        <form className="ax-zadd" onSubmit={(e) => { e.preventDefault(); void add() }}>
          <label className="field"><span>{t.label}</span><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Zoom 2" /></label>
          <label className="field"><span>{t.email}</span><input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <button type="submit" className="btn primary sm">{t.add}</button>
        </form>
        {err && <small className="red" role="alert">{err}</small>}
      </div>
    </Panel>
  )
}

/** Every alert, including those that stay out of WhatsApp. */
function ActivityLog() {
  const { s, fmtDate } = useS()
  const [rows, setRows] = useState<{ id: string; body: string; created_at: string }[]>([])
  useEffect(() => {
    supabase.from('assistant_log').select('id, body, created_at').eq('role', 'assistant').eq('conversation_key', 'whatsapp')
      .order('created_at', { ascending: false }).limit(50)
      .then(({ data }) => setRows(data ?? []))
  }, [])
  return (
    <Panel title={s.activityLog}>
      {rows.length === 0 ? <Empty>{s.nothing}</Empty> : (
        <ul className="rows" style={{ maxHeight: 360, overflowY: 'auto' }}>
          {rows.map((r) => (
            <li key={r.id}>
              <div className="grow">
                <span dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{r.body.slice(0, 300)}</span>
                <small>{fmtDate(r.created_at)}</small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

type CapiRow = { event_name: string; status: string; pixel_id: string; created_at: string }
type MetaLead = { id: string; full_name: string | null; campaign_name: string | null; ad_name: string | null; created_at: string }

const T = {
  en: { month: 'Month', newContacts: 'New contacts', newContactsHint: 'first message on WhatsApp, Messenger or a form', signups: 'Student sign-ups', requests: 'Session requests', requestsHint: 'cancelled', paidCount: 'Payments completed', revenue: 'Revenue', sessionsDone: 'Sessions held', adLeads: 'Lead ads (Meta campaigns)', adLeadsHint: 'Only leads from Facebook / Instagram lead-form campaigns', byCampaign: 'By campaign', noAds: 'No lead-ad leads this month.', vsPrev: 'vs previous month', sources: 'Where contacts came from', tracking: 'Meta tracking', pixel: 'Website pixel', pixelOn: 'Installed on the homepage and the portal', capi: 'Server events sent to Meta this month', capiNone: 'No server events yet this month.', sent: 'sent', failed: 'failed', pending: 'waiting', src: { whatsapp: 'WhatsApp', website: 'Website form', messenger: 'Messenger', instagram: 'Instagram', meta_lead_ad: 'Lead ad' } as Record<string, string> },
  ar: { month: 'الشهر', newContacts: 'تواصل جديد', newContactsHint: 'أول رسالة على الواتساب أو ماسنجر أو فورم', signups: 'طلاب سجّلوا', requests: 'طلبات جلسات', requestsHint: 'اتلغت', paidCount: 'مدفوعات تمت', revenue: 'الإيراد', sessionsDone: 'جلسات اتعملت', adLeads: 'ليدز الإعلانات (كامبينات Meta)', adLeadsHint: 'الليدز اللي جت من فورمات إعلانات فيسبوك وانستجرام بس', byCampaign: 'حسب الكامبين', noAds: 'مفيش ليدز من الإعلانات الشهر ده.', vsPrev: 'مقارنة بالشهر اللي فات', sources: 'التواصل جه منين', tracking: 'تتبّع Meta', pixel: 'بيكسل الموقع', pixelOn: 'متركّب على الصفحة الرئيسية والبوابة', capi: 'أحداث السيرفر اللي اتبعتت لميتا الشهر ده', capiNone: 'مفيش أحداث سيرفر لسه الشهر ده.', sent: 'اتبعت', failed: 'فشل', pending: 'مستني', src: { whatsapp: 'واتساب', website: 'فورم الموقع', messenger: 'ماسنجر', instagram: 'انستجرام', meta_lead_ad: 'إعلان ليدز' } as Record<string, string> },
}
const PIXEL = '2043131853311080'
const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
const range = (key: string) => { const [y, mo] = key.split('-').map(Number); return [new Date(y, mo - 1, 1).getTime(), new Date(y, mo, 1).getTime()] as const }
const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null)

export default function Overview() {
  const { s, fmtDate, fmtMoney, lang } = useS()
  const t = lang === 'ar' ? T.ar : T.en
  const { profile } = useAuth()
  const { data, nameOf } = useCrm()
  const [now] = useState(() => Date.now())
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const [metaLeads, setMetaLeads] = useState<MetaLead[]>([])
  const [capi, setCapi] = useState<CapiRow[]>([])
  useEffect(() => {
    supabase.from('meta_capi_events').select('event_name, status, pixel_id, created_at').order('created_at', { ascending: false }).limit(2000)
      .then(({ data: rows }) => setCapi((rows as CapiRow[] | null) ?? []))
  }, [])
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(supabase as any).from('meta_leads').select('id, full_name, campaign_name, ad_name, created_at').order('created_at', { ascending: false }).limit(2000)
      .then(({ data: rows }: { data: MetaLead[] | null }) => setMetaLeads(rows ?? []))
  }, [])

  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => { const d = new Date(new Date(now).getFullYear(), new Date(now).getMonth() - i, 1); return monthKey(d) }), [now])

  const m = useMemo(() => {
    const stats = (key: string) => {
      const [a, b] = range(key)
      const inM = (iso?: string | null) => { if (!iso) return false; const x = new Date(iso).getTime(); return x >= a && x < b }
      const contacts = data.leads.filter((l) => inM(l.created_at)).length
      const signups = data.profiles.filter((p) => p.role === 'student' && inM(p.created_at)).length
      const real = data.sessions.filter((x) => !x.is_test)
      const reqs = real.filter((x) => inM((x as { created_at?: string }).created_at))
      const cancelled = reqs.filter((x) => x.status === 'cancelled').length
      const held = real.filter((x) => x.status !== 'cancelled' && inM(x.starts_at) && new Date(x.starts_at).getTime() < now).length
      const rev: Record<string, number> = {}
      let paid = 0
      for (const p of data.payments) if (p.status === 'paid' && inM(p.paid_at)) { paid++; rev[p.currency] = (rev[p.currency] ?? 0) + Number(p.amount) }
      for (const x of real) if (x.payment_state === 'paid' && inM(x.paid_at) && x.payment_amount) { paid++; const c = x.payment_currency ?? 'EGP'; rev[c] = (rev[c] ?? 0) + Number(x.payment_amount) }
      const ads = metaLeads.filter((l) => inM(l.created_at))
      const bySource = Object.entries(data.leads.filter((l) => inM(l.created_at)).reduce<Record<string, number>>((acc, l) => { acc[l.source || '—'] = (acc[l.source || '—'] ?? 0) + 1; return acc }, {})).sort((p, q) => q[1] - p[1])
      const events = Object.entries(capi.filter((e) => e.pixel_id === PIXEL && inM(e.created_at)).reduce<Record<string, Record<string, number>>>((acc, e) => { (acc[e.event_name] ??= {})[e.status] = (acc[e.event_name]?.[e.status] ?? 0) + 1; return acc }, {}))
      return { contacts, signups, requests: reqs.length, cancelled, held, paid, rev, ads, bySource, events }
    }
    const [y, mo] = month.split('-').map(Number)
    const cur = stats(month), prev = stats(monthKey(new Date(y, mo - 2, 1)))
    const byCampaign = Object.entries(cur.ads.reduce<Record<string, number>>((acc, l) => { const k = l.campaign_name || '—'; acc[k] = (acc[k] ?? 0) + 1; return acc }, {})).sort((p, q) => q[1] - p[1])
    const upcoming = data.sessions.filter((x) => x.status === 'scheduled' && new Date(x.starts_at).getTime() >= now).slice(0, 6)
    const attention = data.followUps.filter((f) => !f.done && new Date(f.due_at).getTime() < now + DAY).slice(0, 6)
    return { cur, prev, byCampaign, upcoming, attention }
  }, [data, now, month, metaLeads, capi])

  const { cur, prev } = m
  const [showRev, setShowRev] = useState(() => localStorage.getItem('ax_show_revenue') === '1')
  const toggleRev = () => setShowRev((v) => { localStorage.setItem('ax_show_revenue', v ? '0' : '1'); return !v })
  const revenueText = Object.entries(cur.rev).map(([c, n]) => fmtMoney(n, c)).join(' · ') || '—'
  const maxCamp = Math.max(1, ...m.byCampaign.map(([, n]) => n))
  const first = profile?.full_name?.split(' ')[0]
  const monthLabel = (k: string) => { const [y, mo] = k.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' }) }

  return (
    <>
      <PageHeader
        title={`${s.hello}${first ? `${lang === 'ar' ? '، ' : ', '}${first}` : ''}`}
        subtitle={new Date(now).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
        actions={<label className="field" style={{ margin: 0 }}><span className="sr-only">{t.month}</span>
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label={t.month}>{months.map((k) => <option key={k} value={k}>{monthLabel(k)}</option>)}</select></label>}
      />
      <SystemPulse />

      <div className="kpis">
        <Kpi label={t.newContacts} value={cur.contacts} trend={pct(cur.contacts, prev.contacts)} hint={t.vsPrev} />
        <Kpi label={t.signups} value={cur.signups} trend={pct(cur.signups, prev.signups)} hint={t.vsPrev} />
        <Kpi label={t.requests} value={cur.requests} trend={pct(cur.requests, prev.requests)} hint={cur.cancelled ? `${cur.cancelled} ${t.requestsHint}` : t.vsPrev} />
        <Kpi label={t.paidCount} value={cur.paid} trend={pct(cur.paid, prev.paid)} hint={t.vsPrev} />
        <Kpi label={<>{t.revenue} <button type="button" className="icon-btn" onClick={toggleRev} aria-label={showRev ? 'Hide revenue' : 'Show revenue'} title={showRev ? 'Hide' : 'Show'} style={{ marginInlineStart: 6, background: 'none', border: 0, color: 'inherit', cursor: 'pointer', verticalAlign: 'middle' }}>{showRev ? <EyeOff size={15} /> : <Eye size={15} />}</button></>} value={<span style={{ fontSize: showRev && Object.keys(cur.rev).length > 1 ? 20 : undefined }}>{showRev ? revenueText : '••••••'}</span>} />
        <Kpi label={t.sessionsDone} value={cur.held} />
      </div>

      <div className="grid-2">
        <Panel title={t.adLeads} action={<Link href="/admin/form-leads" className="more">{s.viewAll} <ArrowRight size={14} className="flip" /></Link>}>
          <p className="muted" style={{ marginTop: 0 }}>{t.adLeadsHint} · <b className="num">{cur.ads.length}</b> <span className="muted">({prev.ads.length} {t.vsPrev})</span></p>
          {cur.ads.length === 0 ? <Empty>{t.noAds}</Empty> : (
            <>
              <div className="funnel">
                {m.byCampaign.slice(0, 6).map(([name, n]) => (
                  <div key={name} className="funnel-row">
                    <span dir="auto">{name}</span>
                    <div className="bar"><div className="fill fill-new" style={{ inlineSize: `${(n / maxCamp) * 100}%` }} /></div>
                    <b>{n}</b>
                  </div>
                ))}
              </div>
              <ul className="rows">
                {cur.ads.slice(0, 5).map((l) => (
                  <li key={l.id}>
                    <Avatar name={l.full_name ?? '—'} />
                    <div className="grow"><b dir="auto">{l.full_name ?? '—'}</b><small dir="auto">{[l.campaign_name, fmtDate(l.created_at)].filter(Boolean).join(' · ')}</small></div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>

        <Panel title={t.tracking}>
          <ul className="rows">
            <li><span className="dot-ok" aria-hidden style={{ inlineSize: 10, blockSize: 10, borderRadius: 99, background: '#7bd88f', flex: 'none' }} />
              <div className="grow"><b>{t.pixel} · <span className="num">{PIXEL}</span></b><small>{t.pixelOn}</small></div></li>
          </ul>
          <h4 style={{ margin: '12px 0 6px' }}>{t.capi}</h4>
          {cur.events.length === 0 ? <Empty>{t.capiNone}</Empty> : (
            <ul className="rows">{cur.events.map(([name, st]) => (
              <li key={name}><div className="grow"><b>{name}</b><small>{(st.sent ?? 0)} {t.sent}{st.failed ? ` · ${st.failed} ${t.failed}` : ''}{st.pending ? ` · ${st.pending} ${t.pending}` : ''}</small></div></li>
            ))}</ul>
          )}
          <h4 style={{ margin: '12px 0 6px' }}>{t.sources}</h4>
          {cur.bySource.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <div className="funnel">{cur.bySource.map(([src, n]) => (
              <div key={src} className="funnel-row"><span>{t.src[src] ?? src}</span>
                <div className="bar"><div className="fill fill-contacted" style={{ inlineSize: `${(n / Math.max(1, cur.bySource[0][1])) * 100}%` }} /></div><b>{n}</b></div>
            ))}</div>
          )}
        </Panel>

        <Panel title={s.overdue} action={<Link href="/admin/follow-ups" className="more">{s.viewAll} <ArrowRight size={14} className="flip" /></Link>}>
          {m.attention.length === 0 ? <Empty>{s.allClear}</Empty> : (
            <ul className="rows">
              {m.attention.map((f) => {
                const late = new Date(f.due_at).getTime() < now
                return (
                  <li key={f.id}>
                    <Clock size={16} className={late ? 'red' : 'amber'} aria-hidden />
                    <div className="grow">
                      <b dir="auto">{f.note}</b>
                      <small><bdi>{f.lead_id ? data.leads.find((l) => l.id === f.lead_id)?.name : nameOf(f.student_id)}</bdi> · {fmtDate(f.due_at)}</small>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>

        <Panel title={s.upcoming} action={<Link href="/admin/sessions" className="more">{s.viewAll} <ArrowRight size={14} className="flip" /></Link>}>
          {m.upcoming.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <ul className="rows">
              {m.upcoming.map((x) => (
                <li key={x.id}>
                  <div className="date-chip">
                    <b>{new Date(x.starts_at).toLocaleDateString(locale, { day: 'numeric' })}</b>
                    <small>{new Date(x.starts_at).toLocaleDateString(locale, { month: 'short' })}</small>
                  </div>
                  <div className="grow">
                    <b><bdi>{nameOf(x.student_id)}</bdi></b>
                    <small>
                      {new Date(x.starts_at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })} · <bdi>{data.subjects.find((sub) => sub.id === x.subject_id)?.title ?? '—'}</bdi> · <bdi>{nameOf(x.tutor_id)}</bdi>
                    </small>
                  </div>
                  {x.zoom_link && <a className="btn sm" href={x.zoom_link} target="_blank" rel="noreferrer"><Video size={14} /> {s.join}</a>}
                </li>
              ))}
            </ul>
          )}
        </Panel>

      </div>
      <ZoomPanel />
      <ActivityLog />
    </>
  )
}
