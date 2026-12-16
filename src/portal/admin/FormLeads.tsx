// Meta Lead Ads (Instant Form) leads — Migration 75, filled by the meta-leads-webhook function.
// The page lists them with a status dropdown and a WhatsApp button; FormLeadAlerts (mounted once in the
// CRM layout) shows a toast with a sound on every new lead, on any admin page, through Supabase Realtime.
import { useEffect, useMemo, useState } from 'react'
import { MessageCircle, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { Link } from '../../lib/router'
import { matches, useS } from './data'
import { Avatar, Chips, Empty, PageHeader, SearchBox } from './ui'

type Status = 'new' | 'contacted' | 'booked' | 'paid' | 'junk'
const STATUSES: Status[] = ['new', 'contacted', 'booked', 'paid', 'junk']
type MetaLead = {
  id: string; leadgen_id: string; full_name: string | null; phone: string | null; email: string | null
  need: string | null; subject: string | null; campaign_name: string | null; ad_name: string | null
  status: Status; whatsapp_welcome_sent: boolean; welcome_error: string | null; created_at: string
}
const COLS = 'id, leadgen_id, full_name, phone, email, need, subject, campaign_name, ad_name, status, whatsapp_welcome_sent, welcome_error, created_at'
// Untyped table access: meta_leads isn't in the generated database types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = () => (supabase as any).from('meta_leads')

const T = {
  en: { title: 'Form leads', sub: 'Meta Instant Form', need: 'Need', subject: 'Subject', ad: 'Ad', status: 'Status', when: 'Received', wa: 'WhatsApp', welcomed: 'Welcome sent', fresh: 'New lead', open: 'Open', all: 'all', s: { new: 'New', contacted: 'Contacted', booked: 'Booked', paid: 'Paid', junk: 'Junk' } },
  ar: { title: 'عملاء الفورم', sub: 'فورم ميتا', need: 'المطلوب', subject: 'المادة', ad: 'الإعلان', status: 'الحالة', when: 'وصل', wa: 'واتساب', welcomed: 'اتبعت الترحيب', fresh: 'عميل جديد', open: 'افتح', all: 'الكل', s: { new: 'جديد', contacted: 'اتكلمنا معاه', booked: 'حجز', paid: 'دفع', junk: 'غير مهتم' } },
}

const waLink = (phone: string | null) => { const d = (phone ?? '').replace(/\D/g, '').replace(/^00/, ''); return d.length >= 8 && !d.startsWith('0') ? `https://wa.me/${d}` : null }

function beep() {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
    for (const [i, f] of [880, 1320].entries()) {
      const o = ctx.createOscillator(), g = ctx.createGain()
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination)
      const t = ctx.currentTime + i * 0.16
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15)
      o.start(t); o.stop(t + 0.16)
    }
  } catch { /* sound is optional */ }
}

export default function FormLeads() {
  const { lang, fmtDate } = useS()
  const t = T[lang === 'ar' ? 'ar' : 'en']
  const [rows, setRows] = useState<MetaLead[]>([])
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Status | 'all'>('all')
  const [focus] = useState(() => new URLSearchParams(window.location.search).get('id'))

  useEffect(() => {
    let live = true
    table().select(COLS).order('created_at', { ascending: false }).limit(500).then(({ data }: { data: MetaLead[] | null }) => { if (live && data) setRows(data) })
    const ch = supabase.channel('meta_leads_page')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meta_leads' }, (p) => {
        const row = p.new as MetaLead
        if (!row?.id) return
        setRows((r) => [row, ...r.filter((x) => x.id !== row.id)].sort((a, b) => b.created_at.localeCompare(a.created_at)))
      })
      .subscribe()
    return () => { live = false; supabase.removeChannel(ch) }
  }, [])

  useEffect(() => { if (focus) document.getElementById(`ml-${focus}`)?.scrollIntoView({ block: 'center' }) }, [focus, rows.length])

  const searched = useMemo(() => rows.filter((l) => matches(q, l.full_name, l.phone, l.email, l.need, l.subject, l.campaign_name)), [rows, q])
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((st) => [st, searched.filter((l) => l.status === st).length])), [searched])
  const shown = filter === 'all' ? searched : searched.filter((l) => l.status === filter)

  async function setStatus(id: string, status: Status) {
    setRows((r) => r.map((x) => (x.id === id ? { ...x, status } : x)))
    const { error } = await table().update({ status }).eq('id', id)
    if (error) alert(error.message)
  }

  return (
    <>
      <PageHeader title={t.title} subtitle={`${rows.length} · ${t.sub}`} />
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        <Chips value={filter} options={STATUSES} counts={counts} label={(v) => t.s[v]} onChange={setFilter} />
      </div>
      <div className="table-wrap">
        {shown.length === 0 ? <Empty>—</Empty> : (
          <table className="tbl">
            <thead><tr><th>{t.title}</th><th>{t.need}</th><th>{t.subject}</th><th className="hide-md">{t.ad}</th><th>{t.status}</th><th className="hide-sm">{t.when}</th><th /></tr></thead>
            <tbody>
              {shown.map((l) => {
                const wa = waLink(l.phone)
                return (
                  <tr key={l.id} id={`ml-${l.id}`} style={focus === l.id ? { outline: '2px solid var(--accent, #3A3A38)' } : undefined}>
                    <td><div className="cell-person"><Avatar name={l.full_name || '?'} /><div><b dir="auto">{l.full_name || '—'}</b><small dir="ltr">{l.phone ?? l.email ?? ''}</small>{l.whatsapp_welcome_sent && <small>✓ {t.welcomed}</small>}</div></div></td>
                    <td dir="auto">{l.need ?? '—'}</td>
                    <td dir="auto">{l.subject ?? '—'}</td>
                    <td className="hide-md muted" dir="auto">{[l.campaign_name, l.ad_name].filter(Boolean).join(' · ') || '—'}</td>
                    <td>
                      <select value={l.status} onChange={(e) => setStatus(l.id, e.target.value as Status)} aria-label={t.status}>
                        {STATUSES.map((st) => <option key={st} value={st}>{t.s[st]}</option>)}
                      </select>
                    </td>
                    <td className="hide-sm muted">{fmtDate(l.created_at)}</td>
                    <td>{wa && <a className="btn" href={wa} target="_blank" rel="noreferrer"><MessageCircle size={15} /> {t.wa}</a>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

/** Mounted once in the CRM layout: a toast + sound for each new form lead, on any admin page. */
export function FormLeadAlerts() {
  const { lang } = useS()
  const t = T[lang === 'ar' ? 'ar' : 'en']
  const [toasts, setToasts] = useState<MetaLead[]>([])
  useEffect(() => {
    const ch = supabase.channel('meta_leads_alerts')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'meta_leads' }, (p) => {
        const row = p.new as MetaLead
        setToasts((x) => [row, ...x].slice(0, 3))
        beep()
        setTimeout(() => setToasts((x) => x.filter((y) => y.id !== row.id)), 15000)
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [])
  if (!toasts.length) return null
  return (
    <div style={{ position: 'fixed', insetInlineEnd: 16, bottom: 16, zIndex: 1000, display: 'grid', gap: 8, maxWidth: 'calc(100vw - 32px)' }} role="status" aria-live="polite">
      {toasts.map((l) => (
        <div key={l.id} style={{ background: 'var(--surface, #232322)', color: 'inherit', border: '1px solid var(--line, #333331)', borderRadius: 12, padding: '12px 14px', boxShadow: '0 8px 24px rgba(0,0,0,.15)', width: 320, maxWidth: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <b>🎓 {t.fresh}</b>
            <button className="icon" onClick={() => setToasts((x) => x.filter((y) => y.id !== l.id))} aria-label="Close"><X size={14} /></button>
          </div>
          <div dir="auto" style={{ margin: '4px 0 8px' }}>{[l.full_name, l.need, l.subject].filter(Boolean).join(' — ')}</div>
          <Link href={`/admin/form-leads?id=${l.id}`} className="btn primary">{t.open}</Link>
        </div>
      ))}
    </div>
  )
}
