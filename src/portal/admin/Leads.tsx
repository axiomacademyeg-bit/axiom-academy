import { useMemo, useState, type FormEvent } from 'react'
import { Columns3, Mail, MessageCircle, Phone, Plus, Rows3, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import { navigate } from '../../lib/router'
import type { Lead, LeadStatus } from '../../lib/database.types'
import { DAY, matches, toLocalInput, useCrm, useJourney, useS } from './data'
import { Avatar, Chips, Drawer, Empty, Field, Kpi, PageHeader, Pill, SearchBox } from './ui'

const STATUSES: LeadStatus[] = ['new', 'contacted', 'trial', 'paid', 'lost']
// Numbers on top filter the table / board to the leads behind them (click again for everyone). "Signed up / booked /
// paid" match the lead to a student by phone or email (useJourney), the same as the Overview funnel.
const SEGS = ['new30', 'untouched', 'due', 'notSigned', 'signed', 'booked', 'paid'] as const
type Seg = (typeof SEGS)[number]
const TT = {
  en: {
    all: 'All leads', hint: 'Click any number to show only those leads', showing: 'Showing', showAll: 'Show all', journey: 'Journey',
    step: { signed: 'Signed up', booked: 'Requested a class', paid: 'Paid' }, openStudent: 'Open the student',
    label: { new30: 'New this month', untouched: 'Not contacted yet', due: 'Follow-up due', notSigned: 'Not signed up', signed: 'Signed up', booked: 'Requested a class', paid: 'Paid' } as Record<Seg, string>,
    hintOf: { new30: 'came in the last 30 days', untouched: 'status still New', due: 'follow-up time has come', notSigned: 'over 2 days, no account, not lost', signed: 'has a student account', booked: 'asked for a class', paid: 'paid at least once' } as Record<Seg, string>,
  },
  ar: {
    all: 'كل الليدز', hint: 'دوس على أي رقم يعرضلك الليدز دول بس', showing: 'معروض', showAll: 'اعرض الكل', journey: 'وصل لفين',
    step: { signed: 'سجّل', booked: 'طلب حصة', paid: 'دفع' }, openStudent: 'افتح الطالب',
    label: { new30: 'جداد الشهر ده', untouched: 'محدش كلمهم لسه', due: 'جه ميعاد متابعتهم', notSigned: 'ما سجّلوش', signed: 'سجّلوا', booked: 'طلبوا حصة', paid: 'دفعوا' } as Record<Seg, string>,
    hintOf: { new30: 'جم آخر 30 يوم', untouched: 'لسه حالتهم جديد', due: 'ميعاد المتابعة جه أو عدّى', notSigned: 'عدّى يومين، مفيش حساب، ومش خسرانين', signed: 'عندهم حساب طالب', booked: 'طلبوا حصة', paid: 'دفعوا مرة على الأقل' } as Record<Seg, string>,
  },
}

export default function Leads() {
  const { s, status, fmtDate, lang } = useS()
  const { data, nameOf } = useCrm()
  const journey = useJourney()
  const T = TT[lang === 'ar' ? 'ar' : 'en']
  const [seg, setSeg] = useState<Seg | null>(null)
  const [now] = useState(() => Date.now())
  const dueLeads = useMemo(() => new Set(data.followUps.filter((f) => f.lead_id && !f.done && new Date(f.due_at).getTime() <= now).map((f) => f.lead_id as string)), [data.followUps, now])
  const inSeg = (l: Lead, k: Seg) => {
    const st = journey.studentOf(l)
    if (k === 'new30') return new Date(l.created_at).getTime() >= now - 30 * DAY
    if (k === 'untouched') return l.status === 'new'
    if (k === 'due') return dueLeads.has(l.id)
    if (k === 'notSigned') return !st && l.status !== 'lost' && new Date(l.created_at).getTime() < now - 2 * DAY
    if (k === 'signed') return Boolean(st)
    if (k === 'booked') return journey.booked(st?.id)
    return journey.paid(st?.id)
  }
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<LeadStatus | 'all'>(() => {
    const p = new URLSearchParams(window.location.search).get('status')
    return STATUSES.includes(p as LeadStatus) ? (p as LeadStatus) : 'all'
  })
  const [view, setView] = useState<'table' | 'board'>('table')
  const [openId, setOpenId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open'))  // deep link from the Overview drill-down
  const [creating, setCreating] = useState(false)

  const searched = data.leads.filter((l) => matches(q, l.name, l.phone, l.email, l.subject, l.country, l.source) && (!seg || inSeg(l, seg)))
  const counts = Object.fromEntries(STATUSES.map((st) => [st, searched.filter((l) => l.status === st).length]))
  const rows = filter === 'all' ? searched : searched.filter((l) => l.status === filter)
  const open = data.leads.find((l) => l.id === openId) ?? null

  return (
    <>
      <PageHeader
        title={s.leads}
        subtitle={`${data.leads.length} ${s.rows}`}
        actions={<button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> {s.newLead}</button>}
      />

      <div className="kpis">
        <Kpi label={T.all} value={data.leads.length} onClick={() => setSeg(null)} active={seg === null} />
        {SEGS.map((k) => { const n = data.leads.filter((l) => inSeg(l, k)).length; return (
          <Kpi key={k} label={T.label[k]} value={<span className={(k === 'due' || k === 'untouched') && n ? 'red' : ''}>{n}</span>} hint={T.hintOf[k]} onClick={() => setSeg((x) => (x === k ? null : k))} active={seg === k} />) })}
      </div>
      <p className="ax-clickhint muted">{T.hint}</p>

      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        {seg && <span className="st-seg">{T.showing}: <b>{T.label[seg]}</b> <span dir="ltr">({searched.length})</span>
          <button type="button" className="icon" onClick={() => setSeg(null)} aria-label={T.showAll} title={T.showAll}><X size={14} /></button></span>}
        {view === 'table' && <Chips value={filter} options={STATUSES} counts={counts} label={status} onChange={setFilter} />}
        <div className="seg" role="group">
          <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')} aria-pressed={view === 'table'}><Rows3 size={15} /> {s.table}</button>
          <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')} aria-pressed={view === 'board'}><Columns3 size={15} /> {s.board}</button>
        </div>
      </div>

      {view === 'table' ? (
        <div className="table-wrap">
          {rows.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <table className="tbl">
              <thead>
                <tr><th>{s.name}</th><th>{s.subject}</th><th className="hide-md">{s.country}</th><th className="hide-md">{s.source}</th><th>{s.status}</th><th className="hide-sm">{T.journey}</th><th className="hide-md">{s.assigned}</th><th className="hide-sm">{s.created}</th></tr>
              </thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id} onClick={() => setOpenId(l.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenId(l.id)}>
                    <td><div className="cell-person"><Avatar name={l.name} /><div><b dir="auto">{l.name}</b><small dir="ltr">{l.phone ?? l.email ?? ''}</small></div></div></td>
                    <td dir="auto">{l.subject ?? '—'}</td>
                    <td className="hide-md">{l.country ?? '—'}</td>
                    <td className="hide-md"><span className="tag">{l.source}</span></td>
                    <td><Pill value={l.status} /></td>
                    <td className="hide-sm">{(() => { const st = journey.studentOf(l); const b = journey.booked(st?.id), pd = journey.paid(st?.id); return (
                      <span className="ax-steps">
                        {st ? <button type="button" className="ax-step on" title={T.openStudent} onClick={(e) => { e.stopPropagation(); navigate(`/admin/students?open=${st.id}`) }}>{T.step.signed}</button> : <span className="ax-step">{T.step.signed}</span>}
                        <span className={`ax-step ${b ? 'on' : ''}`}>{T.step.booked}</span>
                        <span className={`ax-step ${pd ? 'on' : ''}`}>{T.step.paid}</span>
                      </span>) })()}</td>
                    <td className="hide-md"><bdi>{l.assigned_to ? nameOf(l.assigned_to) : <span className="muted">{s.unassigned}</span>}</bdi></td>
                    <td className="hide-sm muted">{fmtDate(l.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <Board leads={searched} onOpen={setOpenId} />
      )}

      <LeadDrawer lead={open} onClose={() => setOpenId(null)} />
      <NewLead open={creating} onClose={() => setCreating(false)} />
    </>
  )
}

function Board({ leads, onOpen }: { leads: Lead[]; onOpen: (id: string) => void }) {
  const { status, s } = useS()
  const { run } = useCrm()
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<LeadStatus | null>(null)

  const drop = (st: LeadStatus) => {
    const id = dragId
    setDragId(null); setOver(null)
    if (id) run(() => supabase.from('leads').update({ status: st }).eq('id', id))
  }

  return (
    <div className="board">
      {STATUSES.map((st) => {
        const items = leads.filter((l) => l.status === st)
        return (
          <div key={st} className={`col ${over === st ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(st) }} onDragLeave={() => setOver(null)} onDrop={() => drop(st)}>
            <div className="col-head"><Pill value={st} /><b>{items.length}</b></div>
            {items.length === 0 && <div className="col-empty">{s.nothing}</div>}
            {items.map((l) => (
              <button key={l.id} className="card" draggable onDragStart={() => setDragId(l.id)} onClick={() => onOpen(l.id)}>
                <b dir="auto">{l.name}</b>
                <small dir="auto">{[l.subject, l.country].filter(Boolean).join(' · ') || status(l.status)}</small>
              </button>
            ))}
          </div>
        )
      })}
    </div>
  )
}

function LeadDrawer({ lead, onClose }: { lead: Lead | null; onClose: () => void }) {
  const { s, status, fmtDate } = useS()
  const { data, run } = useCrm()
  const staff = data.profiles.filter((p) => p.role !== 'student')
  const [now] = useState(() => Date.now())
  const [fu, setFu] = useState(() => ({ due: toLocalInput(new Date(Date.now() + DAY)), note: '' }))

  if (!lead) return null
  const update = (patch: Partial<Pick<Lead, 'status' | 'assigned_to' | 'notes'>>) => run(() => supabase.from('leads').update(patch).eq('id', lead.id))
  const followUps = data.followUps.filter((f) => f.lead_id === lead.id)
  const wa = lead.phone?.replace(/\D/g, '')

  const addFollowUp = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await run(() => supabase.from('follow_ups').insert({ lead_id: lead.id, due_at: new Date(fu.due).toISOString(), note: fu.note.trim() }))
    if (ok) setFu({ ...fu, note: '' })
  }

  return (
    <Drawer open title={lead.name} subtitle={`${lead.source} · ${fmtDate(lead.created_at)}`} onClose={onClose}>
      <div className="contact-row">
        {wa && <ExternalLink className="btn" href={`https://wa.me/${wa}`}><MessageCircle size={15} /> WhatsApp</ExternalLink>}
        {lead.phone && <a className="btn" href={`tel:${lead.phone}`}><Phone size={15} /> <span dir="ltr">{lead.phone}</span></a>}
        {lead.email && <a className="btn" href={`mailto:${lead.email}`}><Mail size={15} /> {s.email}</a>}
      </div>

      <div className="stage">
        {STATUSES.map((st) => (
          <button key={st} className={lead.status === st ? `on st-${st}` : ''} onClick={() => update({ status: st })} aria-pressed={lead.status === st}>{status(st)}</button>
        ))}
      </div>

      <dl className="facts">
        <dt>{s.subject}</dt><dd dir="auto">{lead.subject ?? '—'}</dd>
        <dt>{s.country}</dt><dd>{lead.country ?? '—'}</dd>
        <dt>{s.email}</dt><dd dir="ltr">{lead.email ?? '—'}</dd>
        {lead.message && <><dt>{s.message}</dt><dd dir="auto" style={{ whiteSpace: 'pre-line' }}>{lead.message}</dd></>}
      </dl>

      <Field label={s.assigned}>
        <select value={lead.assigned_to ?? ''} onChange={(e) => update({ assigned_to: e.target.value || null })}>
          <option value="">{s.unassigned}</option>
          {staff.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
        </select>
      </Field>

      <Field label={s.notes}>
        <textarea key={lead.id} rows={4} dir="auto" defaultValue={lead.notes ?? ''}
          onBlur={(e) => e.target.value !== (lead.notes ?? '') && update({ notes: e.target.value || null })} />
      </Field>

      <h3 className="sub">{s.followUps}</h3>
      {followUps.length > 0 && (
        <ul className="rows compact">
          {followUps.map((f) => (
            <li key={f.id} className={f.done ? 'done' : ''}>
              <input type="checkbox" checked={f.done} aria-label={s.markDone}
                onChange={() => run(() => supabase.from('follow_ups').update({ done: !f.done }).eq('id', f.id))} />
              <div className="grow"><b dir="auto">{f.note}</b><small className={!f.done && new Date(f.due_at).getTime() < now ? 'red' : ''}>{fmtDate(f.due_at)}</small></div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={addFollowUp} className="inline-form">
        <input type="datetime-local" required value={fu.due} onChange={(e) => setFu({ ...fu, due: e.target.value })} aria-label={s.due} />
        <input required dir="auto" placeholder={s.note} value={fu.note} onChange={(e) => setFu({ ...fu, note: e.target.value })} />
        <button className="btn">{s.addFollowUp}</button>
      </form>
    </Drawer>
  )
}

function NewLead({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { s } = useS()
  const { run } = useCrm()
  const blank = { name: '', phone: '', email: '', country: '', subject: '', source: 'whatsapp' }
  const [f, setF] = useState(blank)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await run(() => supabase.from('leads').insert({
      name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null,
      country: f.country.trim() || null, subject: f.subject.trim() || null, source: f.source,
    }))
    if (ok) { setF(blank); onClose() }
  }

  return (
    <Drawer open={open} title={s.newLead} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label={s.name} full><input required dir="auto" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={s.phone}><input dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={s.email}><input type="email" dir="ltr" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={s.country}><input dir="auto" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} /></Field>
        <Field label={s.source}>
          <select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
            {['whatsapp', 'instagram', 'twitter', 'referral', 'website', 'other'].map((x) => <option key={x}>{x}</option>)}
          </select>
        </Field>
        <Field label={s.subject} full><input dir="auto" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
        <div className="form-actions full"><button type="button" className="btn" onClick={onClose}>{s.cancel}</button><button className="btn primary">{s.save}</button></div>
      </form>
    </Drawer>
  )
}
