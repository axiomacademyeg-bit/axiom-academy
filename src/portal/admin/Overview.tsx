import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, Clock, Minus, X } from 'lucide-react'
import { Link, navigate } from '../../lib/router'
import { useAuth } from '../../lib/auth'
import { supabase } from '../../lib/supabase'
import { DAY, useCrm, useJourney, useS, type Journey } from './data'
import { Avatar, Empty, PageHeader, Panel } from './ui'
import type { Lead, Profile, Session } from '../../lib/database.types'
import { useTick } from '../motion'
import { AxiomBento } from '../../components/ui/axiom-bento'
import type { AxiomBentoProps, BentoEvent, BentoMetric, BentoPass, BentoSlot } from '../../components/ui/axiom-bento.types'
import { cairoMinutes, cairoMidnight, cairoMonthKey, chartSeries, dailyContacts, heldBars, latestEvents, moneyDisplay, monthBounds, monthKeysEndingAt, peakOf, statsForMonth, todaySessions, zoomPeaks } from './overview-bento'

type Pulse = { heartbeat_age_s: number | null; errors_15m: number; classes_today: number }
/** One-line live readout: the minute-by-minute automation, recent errors, today's classes, Cairo time. */
function useSystemPulse() {
  const [pulse, setPulse] = useState<Pulse | null>(null)
  const [at, setAt] = useState(0)
  useEffect(() => {
    let live = true
    const load = () => { if (document.visibilityState !== 'visible') return; void supabase.rpc('system_pulse' as never).then(({ data }) => { if (live && data) { setPulse(data as unknown as Pulse); setAt(Date.now()) } }) }
    load()
    const id = setInterval(load, 20000)
    return () => { live = false; clearInterval(id) }
  }, [])
  return { pulse, at }
}

type ZHost = { id: string; label: string; zoom_user_id: string; active: boolean; priority: number; last_sync_at: string | null; last_error: string | null }
const ZOOM_T = {
  en: { title: 'Zoom capacity', hosts: 'Licensed hosts', week: 'Next 7 days', classes: 'classes', peak: 'at once', ok: 'fits', clash: 'clash', synced: 'synced', never: 'not synced yet', add: 'Add licence', label: 'Name', email: 'Licensed user email', on: 'Active', off: 'Off', hint: 'Each Pro licence hosts one class at a time. Buy a second licence on the same Zoom account, then add its email here; new classes use it automatically.', scope: 'Zoom app is missing a scope, so only Axiom classes are counted.' },
  ar: { title: 'سعة زوم', hosts: 'الرخص', week: 'الأيام السبعة الجاية', classes: 'حصص', peak: 'في نفس الوقت', ok: 'كفاية', clash: 'تعارض', synced: 'آخر مزامنة', never: 'لسه متزامنش', add: 'إضافة رخصة', label: 'الاسم', email: 'إيميل المستخدم المرخّص', on: 'شغالة', off: 'موقوفة', hint: 'كل رخصة Pro بتشغّل حصة واحدة في نفس الوقت. اشتري رخصة تانية على نفس حساب زوم وضيف إيميلها هنا، والحصص الجديدة هتستخدمها لوحدها.', scope: 'تطبيق زوم ناقصه صلاحية، فبنحسب حصص أكسيوم بس.' },
}

/** Licensed Zoom hosts and how full the next week is; adding a licence here is all a second account needs (scenario 59). */
function ZoomPanel({ load }: { load: { capacity: number; buffer_min: number; busy: { s: string; e: string }[] } | null }) {
  const { lang, fmtDate } = useS()
  const t = lang === 'ar' ? ZOOM_T.ar : ZOOM_T.en
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [hosts, setHosts] = useState<ZHost[]>([])
  const [clock] = useState(() => Date.now())
  const [label, setLabel] = useState('')
  const [email, setEmail] = useState('')
  const [err, setErr] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any
  const refresh = () => {
    void db.from('zoom_hosts').select('*').order('priority').order('created_at').then(({ data }: { data: ZHost[] | null }) => setHosts(data ?? []))
  }
  useEffect(refresh, []) // eslint-disable-line react-hooks/exhaustive-deps
  const days = useMemo(() => {
    if (!load) return []
    const key = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
    const by = new Map<string, { s: number; e: number }[]>()
    for (let i = 0; i < 7; i++) by.set(key(clock + i * DAY), [])
    for (const b of load.busy) { const w = { s: Date.parse(b.s), e: Date.parse(b.e) }; by.get(key(w.s))?.push(w) }
    return [...by].map(([day, list]) => ({ day, n: list.length, peak: peakOf(list, load.buffer_min * 60000) }))
  }, [clock, load])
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
  en: { month: 'Month', newContacts: 'New contacts', newContactsHint: 'first message on WhatsApp, Messenger or a form', signups: 'Student sign-ups', requests: 'Session requests', requestsHint: 'cancelled', paidCount: 'Payments completed', revenue: 'Revenue', sessionsDone: 'Sessions held', adLeads: 'Lead ads (Meta campaigns)', adLeadsHint: 'Only leads from Facebook / Instagram lead-form campaigns', byCampaign: 'By campaign', noAds: 'No lead-ad leads this month.', vsPrev: 'vs previous month', sources: 'Where contacts came from', tracking: 'Meta tracking', pixel: 'Website pixel', pixelOn: 'Installed on the homepage and the portal', capi: 'Server events sent to Meta this month', capiNone: 'No server events yet this month.', sent: 'sent', failed: 'failed', pending: 'waiting', src: { whatsapp: 'WhatsApp', website: 'Website form', messenger: 'Messenger', instagram: 'Instagram', meta_lead_ad: 'Lead ad' } as Record<string, string>,
    funnel: 'From first contact to payment', funnelHint: 'Contacts who first reached us this month, and how far each got', signedUp: 'Signed up', booked: 'Requested a class', paidStep: 'Paid',
    clickHint: 'Click any number to see who is behind it', close: 'Close', openPage: 'Open the full page', who: 'Name', from: 'Came from', when: 'Date', journey: 'Journey', status: 'Status', subject: 'Subject', amount: 'Amount', tutor: 'Tutor', direct: 'Signed up directly',
    noRows: 'Nobody here this month.', fromSource: (x: string) => `from ${x}`,
    drill: { contacts: 'New contacts', signups: 'Student sign-ups', requests: 'Session requests', paid: 'Payments completed', held: 'Sessions held' } as Record<string, string>,
    step: { signed: 'who signed up', booked: 'who requested a class', paid: 'who paid' } as Record<string, string> },
  ar: { month: 'الشهر', newContacts: 'تواصل جديد', newContactsHint: 'أول رسالة على الواتساب أو ماسنجر أو فورم', signups: 'طلاب سجّلوا', requests: 'طلبات جلسات', requestsHint: 'اتلغت', paidCount: 'مدفوعات تمت', revenue: 'الإيراد', sessionsDone: 'جلسات اتعملت', adLeads: 'ليدز الإعلانات (كامبينات Meta)', adLeadsHint: 'الليدز اللي جت من فورمات إعلانات فيسبوك وانستجرام بس', byCampaign: 'حسب الكامبين', noAds: 'مفيش ليدز من الإعلانات الشهر ده.', vsPrev: 'مقارنة بالشهر اللي فات', sources: 'التواصل جه منين', tracking: 'تتبّع Meta', pixel: 'بيكسل الموقع', pixelOn: 'متركّب على الصفحة الرئيسية والبوابة', capi: 'أحداث السيرفر اللي اتبعتت لميتا الشهر ده', capiNone: 'مفيش أحداث سيرفر لسه الشهر ده.', sent: 'اتبعت', failed: 'فشل', pending: 'مستني', src: { whatsapp: 'واتساب', website: 'فورم الموقع', messenger: 'ماسنجر', instagram: 'انستجرام', meta_lead_ad: 'إعلان ليدز' } as Record<string, string>,
    funnel: 'من أول تواصل لحد الدفع', funnelHint: 'اللي كلّمونا أول مرة الشهر ده، وكل واحد وصل لفين', signedUp: 'سجّلوا', booked: 'طلبوا حصة', paidStep: 'دفعوا',
    clickHint: 'دوس على أي رقم تشوف مين وراه', close: 'اقفل', openPage: 'افتح الصفحة كاملة', who: 'الاسم', from: 'جه منين', when: 'التاريخ', journey: 'وصل لفين', status: 'الحالة', subject: 'المادة', amount: 'المبلغ', tutor: 'المدرّس', direct: 'سجّل مباشرة',
    noRows: 'مفيش حد هنا الشهر ده.', fromSource: (x: string) => `من ${x}`,
    drill: { contacts: 'التواصل الجديد', signups: 'الطلاب اللي سجّلوا', requests: 'طلبات الجلسات', paid: 'المدفوعات', held: 'الجلسات اللي اتعملت' } as Record<string, string>,
    step: { signed: 'اللي سجّلوا', booked: 'اللي طلبوا حصة', paid: 'اللي دفعوا' } as Record<string, string> },
}
const PIXEL = '2043131853311080'
const monthKey = (d: Date) => cairoMonthKey(d)
const range = (key: string) => monthBounds(key)
const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null)
/** Same person across a lead and a student account: the last 10 digits of the phone, or the email. */
type PaidRow = { id: string; student_id: string; amount: number; currency: string; at: string; session_id: string | null }
type DrillKind = 'contacts' | 'signups' | 'requests' | 'paid' | 'held'
type Drill = { kind: DrillKind; source?: string; step?: 'signed' | 'booked' | 'paid' } | null

type Stats = { contactsL: Lead[]; signupsL: Profile[]; reqsL: Session[]; heldL: Session[]; paidL: PaidRow[] }

/** Steps a person has reached: signed up → requested a class → paid. */
function Steps({ signed, booked, paid, t }: { signed: boolean; booked: boolean; paid: boolean; t: typeof T.en }) {
  const one = (on: boolean, label: string) => <span className={`ax-step ${on ? 'on' : ''}`}>{on ? <Check size={12} aria-hidden /> : <Minus size={12} aria-hidden />}{label}</span>
  return <span className="ax-steps">{one(signed, t.signedUp)}{one(booked, t.booked)}{one(paid, t.paidStep)}</span>
}

/** The people behind a dashboard number, each one clickable to its record. */
function DrillPanel({ drill, cur, journey, t, onClose }: { drill: NonNullable<Drill>; cur: Stats; journey: Journey; t: typeof T.en; onClose: () => void }) {
  const { fmtDate, fmtMoney, status } = useS()
  const { data, nameOf } = useCrm()
  const subject = (id?: string | null) => data.subjects.find((x) => x.id === id)?.title ?? '—'
  const page = { contacts: '/admin/leads', signups: '/admin/students', requests: '/admin/sessions', paid: '/admin/payments', held: '/admin/sessions' }[drill.kind]
  let rows: Lead[] | Profile[] | Session[] | PaidRow[]
  if (drill.kind === 'contacts') {
    rows = cur.contactsL.filter((l) => !drill.source || (l.source || '—') === drill.source).filter((l) => {
      const st = journey.studentOf(l)
      return !drill.step || (drill.step === 'signed' ? Boolean(st) : drill.step === 'booked' ? journey.booked(st?.id) : journey.paid(st?.id))
    })
  } else if (drill.kind === 'signups') rows = cur.signupsL
  else if (drill.kind === 'requests') rows = cur.reqsL
  else if (drill.kind === 'held') rows = cur.heldL
  else rows = cur.paidL
  const title = `${t.drill[drill.kind]}${drill.step ? ` · ${t.step[drill.step]}` : ''}${drill.source ? ` · ${t.fromSource(t.src[drill.source] ?? drill.source)}` : ''}`
  const go = (href: string) => () => navigate(href)
  return (
    <Panel title={<>{title} <span className="ax-drill-n" dir="ltr">{rows.length}</span></>} action={
      <span className="ax-drill-act"><Link href={page} className="more">{t.openPage} <ArrowRight size={14} className="flip" /></Link>
        <button type="button" className="icon" onClick={onClose} aria-label={t.close} title={t.close}><X size={16} /></button></span>} flush>
      <div className="ax-drill">
        {rows.length === 0 ? <Empty>{t.noRows}</Empty> : (
          <div className="table-wrap">
            <table className="tbl">
              {drill.kind === 'contacts' && <>
                <thead><tr><th>{t.who}</th><th>{t.from}</th><th className="hide-sm">{t.when}</th><th>{t.journey}</th></tr></thead>
                <tbody>{(rows as Lead[]).map((l) => { const st = journey.studentOf(l); return (
                  <tr key={l.id} onClick={go(st ? `/admin/students?open=${st.id}` : `/admin/leads?open=${l.id}`)} style={{ cursor: 'pointer' }}>
                    <td><div className="cell-person"><Avatar name={l.name || '?'} /><div><b dir="auto">{l.name || '—'}</b><small dir="ltr">{l.phone ?? l.email ?? ''}</small></div></div></td>
                    <td>{t.src[l.source] ?? l.source}</td>
                    <td className="hide-sm">{fmtDate(l.created_at)}</td>
                    <td><Steps signed={Boolean(st)} booked={journey.booked(st?.id)} paid={journey.paid(st?.id)} t={t} /></td>
                  </tr>) })}</tbody>
              </>}
              {drill.kind === 'signups' && <>
                <thead><tr><th>{t.who}</th><th>{t.from}</th><th className="hide-sm">{t.when}</th><th>{t.journey}</th></tr></thead>
                <tbody>{(rows as Profile[]).map((p) => { const ld = journey.leadOf(p); return (
                  <tr key={p.id} onClick={go(`/admin/students?open=${p.id}`)} style={{ cursor: 'pointer' }}>
                    <td><div className="cell-person"><Avatar name={p.full_name || p.email || '?'} /><div><b dir="auto">{p.full_name || '—'}</b><small dir="ltr">{p.phone ?? p.email ?? ''}</small></div></div></td>
                    <td>{ld ? <Link href={`/admin/leads?open=${ld.id}`} onClick={(e) => e.stopPropagation()}>{t.src[ld.source] ?? ld.source} · {fmtDate(ld.created_at).split(',')[0]}</Link> : <span className="muted">{t.direct}</span>}</td>
                    <td className="hide-sm">{fmtDate(p.created_at)}</td>
                    <td><Steps signed booked={journey.booked(p.id)} paid={journey.paid(p.id)} t={t} /></td>
                  </tr>) })}</tbody>
              </>}
              {(drill.kind === 'requests' || drill.kind === 'held') && <>
                <thead><tr><th>#</th><th>{t.who}</th><th className="hide-sm">{t.subject}</th><th className="hide-sm">{t.tutor}</th><th>{t.when}</th><th>{t.status}</th></tr></thead>
                <tbody>{(rows as Session[]).map((x) => (
                  <tr key={x.id} onClick={go(`/admin/sessions?open=${x.id}`)} style={{ cursor: 'pointer' }}>
                    <td dir="ltr">S-{x.ref}</td>
                    <td><b dir="auto">{nameOf(x.student_id)}</b></td>
                    <td className="hide-sm" dir="auto">{subject(x.subject_id)}</td>
                    <td className="hide-sm" dir="auto">{x.tutor_id ? nameOf(x.tutor_id) : '—'}</td>
                    <td>{fmtDate(x.starts_at)}</td>
                    <td><span className={`pill pill-${x.status === 'completed' ? 'green' : x.status === 'cancelled' ? 'grey' : x.status === 'scheduled' ? 'blue' : 'amber'}`}><i />{status(x.status)}</span></td>
                  </tr>))}</tbody>
              </>}
              {drill.kind === 'paid' && <>
                <thead><tr><th>{t.who}</th><th>{t.amount}</th><th>{t.when}</th><th className="hide-sm">#</th></tr></thead>
                <tbody>{(rows as PaidRow[]).map((r) => (
                  <tr key={r.id} onClick={go(r.session_id ? `/admin/sessions?open=${r.session_id}` : `/admin/students?open=${r.student_id}`)} style={{ cursor: 'pointer' }}>
                    <td><b dir="auto">{nameOf(r.student_id)}</b></td>
                    <td dir="ltr">{fmtMoney(r.amount, r.currency)}</td>
                    <td>{fmtDate(r.at)}</td>
                    <td className="hide-sm" dir="ltr">{r.session_id ? `S-${data.sessions.find((x) => x.id === r.session_id)?.ref ?? ''}` : '—'}</td>
                  </tr>))}</tbody>
              </>}
            </table>
          </div>
        )}
      </div>
    </Panel>
  )
}

export default function Overview() {
  const { s, fmtDate, fmtMoney, status, lang } = useS()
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

  const months = useMemo(() => monthKeysEndingAt(new Date(now), 12).reverse(), [now])

  const m = useMemo(() => {
    const stats = (key: string) => {
      const [a, b] = range(key)
      const inM = (iso?: string | null) => { if (!iso) return false; const x = new Date(iso).getTime(); return x >= a && x < b }
      const month = statsForMonth(data, key, now)
      const { contacts: contactsL, signups: signupsL, requests: reqs, held: heldL, revenue: rev, sources: bySource } = month
      const cancelled = reqs.filter((x) => x.status === 'cancelled').length
      const paidL: PaidRow[] = month.paid.map((p) => ({ id: p.id, student_id: p.studentId, amount: p.amount, currency: p.currency, at: p.at, session_id: p.sessionId }))
      const contacts = contactsL.length, signups = signupsL.length, held = heldL.length, paid = paidL.length
      const ads = metaLeads.filter((l) => inM(l.created_at))
      const events = Object.entries(capi.filter((e) => e.pixel_id === PIXEL && inM(e.created_at)).reduce<Record<string, Record<string, number>>>((acc, e) => { (acc[e.event_name] ??= {})[e.status] = (acc[e.event_name]?.[e.status] ?? 0) + 1; return acc }, {}))
      return { contacts, signups, requests: reqs.length, cancelled, held, paid, rev, ads, bySource, events, contactsL, signupsL, reqsL: reqs, heldL, paidL }
    }
    const cur = stats(month), prev = stats(monthKey(new Date(range(month)[0] - DAY)))
    const byCampaign = Object.entries(cur.ads.reduce<Record<string, number>>((acc, l) => { const k = l.campaign_name || '—'; acc[k] = (acc[k] ?? 0) + 1; return acc }, {})).sort((p, q) => q[1] - p[1])
    const upcoming = data.sessions.filter((x) => !x.is_test && x.status === 'scheduled' && new Date(x.starts_at).getTime() >= now).slice(0, 6)
    const attention = data.followUps.filter((f) => !f.done && new Date(f.due_at).getTime() < now + DAY).slice(0, 6)
    return { cur, prev, byCampaign, upcoming, attention }
  }, [data, now, month, metaLeads, capi])

  const { cur, prev } = m
  const [zoomLoad, setZoomLoad] = useState<{ capacity: number; buffer_min: number; busy: { s: string; e: string }[] } | null>(null)
  const { pulse, at: pulseAt } = useSystemPulse()
  const pulseNow = useTick(5000)
  useEffect(() => {
    const from = new Date(now)
    const to = new Date(now + 7 * DAY)
    void supabase.rpc('zoom_busy_times' as never, { p_from: from.toISOString(), p_to: to.toISOString() } as never).then(({ data }) => setZoomLoad(data as never))
  }, [now])

  // Who became what: a lead is matched to the student account with the same phone or email.
  const journey = useJourney()
  const funnel = useMemo(() => {
    const signed = cur.contactsL.filter((l) => journey.studentOf(l))
    const booked = signed.filter((l) => journey.booked(journey.studentOf(l)?.id))
    const paid = booked.filter((l) => journey.paid(journey.studentOf(l)?.id))
    return { all: cur.contactsL.length, signed: signed.length, booked: booked.length, paid: paid.length }
  }, [cur.contactsL, journey])
  const [drill, setDrill] = useState<Drill>(null)
  const pick = useCallback((d: NonNullable<Drill>) => setDrill((x) => (x && x.kind === d.kind && x.source === d.source && x.step === d.step ? null : d)), [])
  const isOn = useCallback((kind: DrillKind) => drill?.kind === kind && !drill.source && !drill.step, [drill])
  const [showRev, setShowRev] = useState(() => localStorage.getItem('ax_show_revenue') === '1')
  const toggleRev = useCallback(() => setShowRev((v) => { localStorage.setItem('ax_show_revenue', v ? '0' : '1'); return !v }), [])
  const revenueText = Object.entries(cur.rev).map(([c, n]) => fmtMoney(n, c)).join(' · ') || '—'
  const maxCamp = Math.max(1, ...m.byCampaign.map(([, n]) => n))
  const first = profile?.full_name?.split(' ')[0]
  const monthLabel = (k: string) => { const [y, mo] = k.split('-').map(Number); return new Date(cairoMidnight(y, mo, 1)).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }) }
  const base = useMemo<Omit<AxiomBentoProps, 'pulse' | 'today'> & { today: Omit<AxiomBentoProps['today'], 'nowMinutes'> }>(() => {
    const daily = dailyContacts(data, month, now)
    const scheduled = data.sessions.filter((x) => !x.is_test && x.status === 'scheduled' && Date.parse(x.starts_at) >= now).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)).slice(0, 4)
    const todays = todaySessions(data.sessions, now)
    const z = zoomLoad ? zoomPeaks(zoomLoad.busy, zoomLoad.buffer_min, now) : null
    const formatDay = (value: string) => new Date(value).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Cairo' })
    const formatTime = (value: string) => new Date(value).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' })
    const eventName = (event: ReturnType<typeof latestEvents>[number]) => {
      if (event.kind === 'contact') return data.leads.find((x) => x.id === event.personId)?.name ?? '—'
      return event.personId ? nameOf(event.personId) : '—'
    }
    // What happened, in words. Never an amount: money shows only through `amount`, which follows the hide switch.
    const kinds = lang === 'ar' ? { contact: 'تواصل جديد', signup: 'سجّل حساب', request: 'طلب حصة', payment: 'دفعة' } : { contact: 'New contact', signup: 'Signed up', request: 'Class request', payment: 'Payment' }
    const eventDetail = (event: ReturnType<typeof latestEvents>[number]) => {
      const ref = event.sessionId ? data.sessions.find((x) => x.id === event.sessionId)?.ref : null
      const source = event.kind === 'contact' ? data.leads.find((x) => x.id === event.personId)?.source : null
      return [kinds[event.kind], ref ? `S-${ref}` : null, source ? t.src[source] ?? source : null].filter(Boolean).join(' · ')
    }
    const eventOpen = (event: ReturnType<typeof latestEvents>[number]) => event.kind === 'contact' ? `/admin/leads?open=${event.personId ?? ''}` : event.kind === 'signup' ? `/admin/students?open=${event.personId ?? ''}` : event.kind === 'request' ? `/admin/sessions?open=${event.sessionId ?? ''}` : event.payment?.sessionId ? `/admin/sessions?open=${event.payment.sessionId}` : `/admin/students?open=${event.personId ?? ''}`
    const tB = lang === 'ar' ? {
      daily: 'التواصل اليومي', money: 'الإيراد', metrics: ['تواصل جديد', 'سجّلوا', 'طلبات حصص', 'مدفوعات', 'جلسات اتعملت'], passes: 'الحصص الجاية', empty: 'مفيش حصص جاية.', open: 'افتح الحصة', bring: 'قدّمها', zoom: 'سعة زوم', classes: 'حصص', clash: 'تعارض', fits: 'كفاية', chart: 'التواصل والمدفوعات', contacts: 'التواصل', paid: 'المدفوعات', sources: 'مصادر التواصل', total: 'الإجمالي', sourceEmpty: 'مفيش تواصل هنا.', funnelTitle: 'من أول تواصل لحد الدفع', rate: 'نسبة التحويل', funnelHint: 'كل رقم قابل للفتح', today: 'حصص النهارده', todayEmpty: 'مفيش حصص النهارده.', events: 'آخر النشاط', eventEmpty: 'مفيش نشاط لسه.', hidden: 'إظهار الإيراد', shown: 'إخفاء الإيراد', capacity: 'الرخص' }
      : { daily: 'New contacts per day', money: 'Revenue', metrics: ['New contacts', 'Sign-ups', 'Class requests', 'Payments', 'Sessions held'], passes: 'Upcoming classes', empty: 'No upcoming classes.', open: 'Open class', bring: 'Bring forward', zoom: 'Zoom capacity', classes: 'classes', clash: 'clash', fits: 'fits', chart: 'Contacts and payments', contacts: 'Contacts', paid: 'Payments', sources: 'Contact sources', total: 'Total', sourceEmpty: 'No contacts here.', funnelTitle: 'From first contact to payment', rate: 'Conversion rate', funnelHint: 'Every number opens its records', today: "Today's classes", todayEmpty: 'No classes today.', events: 'Latest activity', eventEmpty: 'No activity yet.', hidden: 'Show revenue', shown: 'Hide revenue', capacity: 'Licences' }
    const metrics: BentoMetric[] = [
      { id: 'contacts', label: tB.metrics[0], value: cur.contacts, trend: pct(cur.contacts, prev.contacts), active: isOn('contacts'), onClick: () => pick({ kind: 'contacts' }) },
      { id: 'signups', label: tB.metrics[1], value: cur.signups, trend: pct(cur.signups, prev.signups), active: isOn('signups'), onClick: () => pick({ kind: 'signups' }) },
      { id: 'requests', label: tB.metrics[2], value: cur.requests, trend: pct(cur.requests, prev.requests), hint: cur.cancelled ? `${cur.cancelled} ${t.requestsHint}` : undefined, active: isOn('requests'), onClick: () => pick({ kind: 'requests' }) },
      { id: 'paid', label: tB.metrics[3], value: cur.paid, trend: pct(cur.paid, prev.paid), active: isOn('paid'), onClick: () => pick({ kind: 'paid' }) },
      { id: 'held', label: tB.metrics[4], value: cur.held, trend: pct(cur.held, prev.held), active: isOn('held'), onClick: () => pick({ kind: 'held' }) },
    ]
    const latest = latestEvents(data, now)
    const eventItems: BentoEvent[] = latest.map((event) => ({ id: event.id, kind: event.kind, title: eventName(event), detail: eventDetail(event), time: fmtDate(event.at), amount: event.kind === 'payment' && showRev && event.payment ? fmtMoney(event.payment.amount, event.payment.currency) : undefined, onOpen: () => navigate(eventOpen(event)) }))
    const steps = [
      { id: 'all', label: lang === 'ar' ? 'كل التواصل' : 'All contacts', value: funnel.all, active: drill?.kind === 'contacts' && !drill.step && !drill.source, onClick: () => pick({ kind: 'contacts' }) },
      { id: 'signed', label: t.signedUp, value: funnel.signed, active: drill?.step === 'signed', onClick: () => pick({ kind: 'contacts', step: 'signed' }) },
      { id: 'booked', label: t.booked, value: funnel.booked, active: drill?.step === 'booked', onClick: () => pick({ kind: 'contacts', step: 'booked' }) },
      { id: 'paid', label: t.paidStep, value: funnel.paid, active: drill?.step === 'paid', onClick: () => pick({ kind: 'contacts', step: 'paid' }) },
    ]
    const slots: BentoSlot[] = todays.map((session) => ({ id: session.id, label: `${nameOf(session.student_id)} · ${data.subjects.find((subject) => subject.id === session.subject_id)?.title ?? '—'}`, start: cairoMinutes(session.starts_at), end: Math.min(1440, cairoMinutes(session.starts_at) + session.duration), onOpen: () => navigate(`/admin/sessions?open=${session.id}`) }))
    const chartLabel = (key: string, id: string) => new Date(`${key.length === 7 ? `${key}-15` : key}T12:00:00Z`).toLocaleDateString(locale, id === '1W' ? { weekday: 'short', timeZone: 'UTC' } : id === '1Y' ? { month: 'short', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' })
    const dailyLabel = (key: string) => { const [year, monthNumber, day] = key.split('-').map(Number); return formatDay(new Date(cairoMidnight(year, monthNumber, day)).toISOString()) }
    return { dir: lang === 'ar' ? 'rtl' : 'ltr', locale, hero: { greeting: s.hello, name: first ?? '', subtitle: new Date(now).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }), moneyLabel: tB.money, money: moneyDisplay(revenueText, showRev), moneyHidden: !showRev, onToggleMoney: toggleRev, toggleLabel: showRev ? tB.shown : tB.hidden, daily: daily.map((x) => ({ label: dailyLabel(x.key), value: x.value })), dailyLabel: tB.daily, metrics }, passes: { title: tB.passes, items: scheduled.map((x): BentoPass => ({ id: x.id, ref: `S-${x.ref ?? ''}`, subject: data.subjects.find((subject) => subject.id === x.subject_id)?.title ?? '—', student: nameOf(x.student_id), tutor: nameOf(x.tutor_id), day: formatDay(x.starts_at), time: formatTime(x.starts_at), status: status(x.status), onOpen: () => navigate(`/admin/sessions?open=${x.id}`) })), empty: tB.empty, openLabel: tB.open, bringForward: tB.bring }, zoom: z ? { title: tB.zoom, unit: tB.capacity, options: z.map((x) => ({ id: x.id, label: x.id === 'today' ? (lang === 'ar' ? 'النهارده' : 'Today') : x.id === 'tomorrow' ? (lang === 'ar' ? 'بكرة' : 'Tomorrow') : (lang === 'ar' ? '٧ أيام' : '7 days'), peak: x.peak, classes: x.classes })), capacity: zoomLoad?.capacity ?? 0, classesLabel: tB.classes, clash: tB.clash, fits: tB.fits } : null, chart: { title: tB.chart, contactsLabel: tB.contacts, paidLabel: tB.paid, ranges: (['1W', '1M', '1Y'] as const).map((id) => ({ id, label: (lang === 'ar' ? { '1W': 'أسبوع', '1M': 'شهر', '1Y': 'سنة' } : { '1W': '7 days', '1M': '30 days', '1Y': '12 months' })[id], points: chartSeries(data, id, now).map((x) => ({ ...x, label: chartLabel(x.label, id) })) })), empty: tB.sourceEmpty }, sources: { title: tB.sources, items: cur.bySource.map(([id, value]) => ({ id, label: t.src[id] ?? id, value, active: drill?.source === id, onClick: () => pick({ kind: 'contacts', source: id }) })), totalLabel: tB.total, empty: tB.sourceEmpty }, funnel: { title: tB.funnelTitle, rateLabel: tB.rate, steps, hint: tB.funnelHint }, today: { title: tB.today, slots, summary: lang === 'ar' ? `${todays.length} حصص · توقيت القاهرة` : `${todays.length} classes · Cairo time`, empty: tB.todayEmpty }, events: { title: tB.events, items: eventItems, empty: tB.eventEmpty } }
  }, [data, month, now, lang, locale, s.hello, t.signedUp, t.booked, t.paidStep, t.requestsHint, funnel, drill, zoomLoad, showRev, revenueText, first, fmtDate, fmtMoney, nameOf, isOn, pick, toggleRev, status, t.src, cur, prev])
  const bars = useMemo(() => heldBars(data.sessions, now).map((x) => ({ ...x, label: new Date(`${x.label}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }) })), [data.sessions, now, locale])
  const pulseAge = pulse?.heartbeat_age_s == null ? null : pulse.heartbeat_age_s + Math.max(0, Math.round((pulseNow - pulseAt) / 1000))
  const pulseOk = pulseAge != null && pulseAge < 180
  const tP = lang === 'ar'
    ? { title: 'نبض النظام', on: 'الأتمتة شغالة', off: 'الأتمتة واقفة', beat: 'آخر نبضة', errors: 'أخطاء ١٥ دقيقة', today: 'حصص النهارده', bars: 'جلسات اتعملت · ٤٢ يوم' }
    : { title: 'System pulse', on: 'Automation live', off: 'Automation stalled', beat: 'Last heartbeat', errors: 'Errors, 15 min', today: 'Classes today', bars: 'Classes held · 42 days' }
  const bento: AxiomBentoProps = {
    ...base,
    today: { ...base.today, nowMinutes: cairoMinutes(pulseNow) },
    pulse: pulse ? { title: tP.title, status: pulseOk ? tP.on : tP.off, ok: pulseOk, facts: [{ label: tP.beat, value: pulseAge == null ? '—' : `${pulseAge}s`, bad: !pulseOk }, { label: tP.errors, value: String(pulse.errors_15m), bad: pulse.errors_15m > 0 }, { label: tP.today, value: String(pulse.classes_today) }], bars, barsLabel: tP.bars } : null,
  }
  // The names behind a figure open under the board, so bring them into view.
  const drillRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (drill) drillRef.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) }, [drill])

  return (
    <>
      <PageHeader
        title={s.overview}
        subtitle={t.clickHint}
        actions={<label className="field" style={{ margin: 0 }}><span className="sr-only">{t.month}</span>
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label={t.month}>{months.map((k) => <option key={k} value={k}>{monthLabel(k)}</option>)}</select></label>}
      />
      <AxiomBento {...bento} />

      <div ref={drillRef} style={{ scrollMarginTop: 80, marginBlock: 16 }}>{drill && <DrillPanel drill={drill} cur={cur} journey={journey} t={t} onClose={() => setDrill(null)} />}</div>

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

      </div>
      <ZoomPanel load={zoomLoad} />
      <ActivityLog />
    </>
  )
}
