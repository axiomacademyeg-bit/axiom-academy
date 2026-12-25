// Capstone Lab, admin side (migration 139): every request from the site and the portal, quotes, payments, workshop
// steps and the thread with the student. Student-facing actions notify the student through the capstone function.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ListPlus, MessageCircle, Plus, Trash2, X } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { Link } from '../../lib/router'
import { ExternalLink } from '../../lib/native'
import { matches, useS } from './data'
import { Avatar, Chips, Drawer, Empty, Field, Kpi, PageHeader, SearchBox } from './ui'
import { L, STATUSES, TRACKS, cap, capNotify, daysLeft, defaultSteps, money, type CapProject, type CapStep, type CapUpdate, type Status, type Track } from '../capstone/shared'
import { StageRail, StepList, Thread } from '../capstone/parts'

const T = {
  en: {
    sub: 'Workshop requests: fabricate and guide', add: 'New project', all: 'All', project: 'Project', student: 'Student', needs: 'Needs', due: 'Deadline', status: 'Status', quote: 'Quote',
    facts: 'Request', university: 'University', idea: 'Idea', source: 'Source', src: { site: 'Website', portal: 'Portal', admin: 'Added by admin' }, phone: 'Phone',
    quoteSec: 'Quote', price: 'Price (EGP)', deposit: 'Deposit (EGP)', note: 'Note to the student', sendQuote: 'Send quote', resend: 'Update quote',
    paySec: 'Payment', paid: 'Paid so far (EGP)', save: 'Save', stepsSec: 'Workshop steps', addStep: 'Add a step', stdSteps: 'Add standard steps',
    thread: 'Messages and files', wa: 'WhatsApp', name: 'Student name', title: 'Project title', create: 'Create', cancel: 'Cancel', noAccount: 'No portal account yet (linked when they sign in with this number).',
    statusNote: 'Ready, delivered and declined are sent to the student.', days: (n: number) => (n < 0 ? `${-n}d late` : `${n}d`), del: 'Delete step',
  },
  ar: {
    sub: 'طلبات الورشة: تصنيع وإرشاد', add: 'مشروع جديد', all: 'الكل', project: 'المشروع', student: 'الطالب', needs: 'المطلوب', due: 'التسليم', status: 'الحالة', quote: 'السعر',
    facts: 'الطلب', university: 'الجامعة', idea: 'الفكرة', source: 'المصدر', src: { site: 'الموقع', portal: 'البورتال', admin: 'أضافه الأدمن' }, phone: 'الرقم',
    quoteSec: 'عرض السعر', price: 'السعر (ج.م)', deposit: 'المقدم (ج.م)', note: 'ملاحظة للطالب', sendQuote: 'ابعت عرض السعر', resend: 'عدّل عرض السعر',
    paySec: 'الدفع', paid: 'المدفوع لحد دلوقتي (ج.م)', save: 'حفظ', stepsSec: 'مراحل الشغل', addStep: 'أضف مرحلة', stdSteps: 'أضف المراحل الأساسية',
    thread: 'الرسايل والملفات', wa: 'واتساب', name: 'اسم الطالب', title: 'اسم المشروع', create: 'إنشاء', cancel: 'إلغاء', noAccount: 'لسه معندوش حساب على البورتال (هيترَبط لما يسجّل بنفس الرقم).',
    statusNote: 'جاهز واتسلّم ومرفوض بيتبعتوا للطالب.', days: (n: number) => (n < 0 ? `متأخر ${-n} يوم` : `${n} يوم`), del: 'امسح المرحلة',
  },
}
// Numbers on top filter the table to the projects behind them (click again for everything); they combine with search
// and the status chips. A student with a portal account opens from their name.
const SEGS = ['new', 'toQuote', 'awaiting', 'workshop', 'deadline', 'owed', 'delivered'] as const
type Seg = (typeof SEGS)[number]
const ST = {
  en: {
    hint: 'Click any number to show only those projects', showing: 'Showing', showAll: 'Show all', account: 'Open the student',
    label: { new: 'New requests', toQuote: 'Need a quote', awaiting: 'Waiting for the student', workshop: 'In the workshop', deadline: 'Deadline close', owed: 'Money still owed', delivered: 'Delivered' } as Record<Seg, string>,
    hintOf: { new: 'nobody looked yet', toQuote: 'new or under review, no price', awaiting: 'quote sent, not accepted', workshop: 'accepted or in progress', deadline: 'within 14 days or late', owed: 'paid less than the quote', delivered: 'handed over' } as Record<Seg, string>,
  },
  ar: {
    hint: 'دوس على أي رقم يعرضلك المشاريع دي بس', showing: 'معروض', showAll: 'اعرض الكل', account: 'افتح الطالب',
    label: { new: 'طلبات جديدة', toQuote: 'محتاجة عرض سعر', awaiting: 'مستنيين الطالب', workshop: 'في الورشة', deadline: 'التسليم قرّب', owed: 'لسه عليهم فلوس', delivered: 'اتسلّمت' } as Record<Seg, string>,
    hintOf: { new: 'محدش بصّ عليها لسه', toQuote: 'جديدة أو بتتراجع ومفيش سعر', awaiting: 'اتبعت السعر ولسه ما وافقش', workshop: 'وافق أو الشغل شغّال', deadline: 'خلال 14 يوم أو متأخرة', owed: 'دفع أقل من السعر', delivered: 'اتسلّمت للطالب' } as Record<Seg, string>,
  },
}
const OPEN_WORK: Status[] = ['accepted', 'in_progress', 'ready', 'delivered']
const inSeg = (p: CapProject, k: Seg) => {
  const d = daysLeft(p.deadline)
  if (k === 'new') return p.status === 'new'
  if (k === 'toQuote') return (p.status === 'new' || p.status === 'reviewing') && p.quote_egp == null
  if (k === 'awaiting') return p.status === 'quoted'
  if (k === 'workshop') return p.status === 'accepted' || p.status === 'in_progress'
  if (k === 'deadline') return d !== null && d <= 14 && p.status !== 'delivered' && p.status !== 'declined'
  if (k === 'owed') return OPEN_WORK.includes(p.status) && p.quote_egp != null && p.paid_egp < p.quote_egp
  return p.status === 'delivered'
}

const NOTIFY_ON: Partial<Record<Status, 'ready' | 'delivered' | 'declined'>> = { ready: 'ready', delivered: 'delivered', declined: 'declined' }
const waLink = (phone: string | null) => { const d = (phone ?? '').replace(/\D/g, '').replace(/^00/, ''); return d.length >= 8 ? `https://wa.me/${d.startsWith('0') ? `2${d}` : d}` : null }

export default function Capstone() {
  const { lang, fmtDate } = useS()
  const t = T[lang === 'ar' ? 'ar' : 'en'], lx = L[lang === 'ar' ? 'ar' : 'en']
  const [rows, setRows] = useState<CapProject[]>([])
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Status | 'all'>('all')
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open'))
  const [adding, setAdding] = useState(false)
  const sx = ST[lang === 'ar' ? 'ar' : 'en']
  const [seg, setSeg] = useState<Seg | null>(null)

  const fetchRows = useCallback(async () => {
    const { data } = await cap('capstone_projects').select('*').order('created_at', { ascending: false }).limit(500)
    return (data ?? []) as CapProject[]
  }, [])
  const load = useCallback(async () => { setRows(await fetchRows()) }, [fetchRows])
  useEffect(() => {
    let live = true
    const tick = () => { void fetchRows().then((r) => { if (live) setRows(r) }) }
    tick(); const id = setInterval(tick, 60000)
    return () => { live = false; clearInterval(id) }
  }, [fetchRows])

  const searched = useMemo(() => rows.filter((p) => matches(q, p.ref, p.title, p.name, p.phone, p.university, p.idea) && (!seg || inSeg(p, seg))), [rows, q, seg])
  const owed = rows.filter((p) => inSeg(p, 'owed')).reduce((n, p) => n + ((p.quote_egp ?? 0) - p.paid_egp), 0)
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((st) => [st, searched.filter((p) => p.status === st).length])), [searched])
  const shown = filter === 'all' ? searched : searched.filter((p) => p.status === filter)
  const current = rows.find((p) => p.id === open) ?? null

  return (
    <>
      <PageHeader title={lx.nav} subtitle={`${rows.length} · ${t.sub}`} actions={<button className="btn primary" onClick={() => setAdding(true)}><Plus size={15} /> {t.add}</button>} />
      <div className="kpis">
        {SEGS.map((k) => { const n = rows.filter((p) => inSeg(p, k)).length; return (
          <Kpi key={k} label={sx.label[k]} value={<span className={(k === 'new' || k === 'deadline') && n ? 'red' : ''}>{n}</span>}
            hint={k === 'owed' && owed > 0 ? `${sx.hintOf[k]} · ${money(owed, lx)}` : sx.hintOf[k]} onClick={() => setSeg((x) => (x === k ? null : k))} active={seg === k} />) })}
      </div>
      <p className="ax-clickhint muted">{sx.hint}</p>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        {seg && <span className="st-seg">{sx.showing}: <b>{sx.label[seg]}</b> <span dir="ltr">({shown.length})</span>
          <button type="button" className="icon" onClick={() => setSeg(null)} aria-label={sx.showAll} title={sx.showAll}><X size={14} /></button></span>}
        <Chips value={filter} options={STATUSES} counts={counts} label={(v) => lx.status[v]} onChange={setFilter} />
      </div>
      <div className="table-wrap">
        {shown.length === 0 ? <Empty>—</Empty> : (
          <table className="tbl">
            <thead><tr><th>{t.project}</th><th>{t.student}</th><th className="hide-md">{t.needs}</th><th>{t.due}</th><th>{t.status}</th><th className="hide-sm">{t.quote}</th></tr></thead>
            <tbody>
              {shown.map((p) => {
                const d = daysLeft(p.deadline)
                return (
                  <tr key={p.id} onClick={() => setOpen(p.id)} style={{ cursor: 'pointer' }}>
                    <td><b dir="auto">{p.title}</b><br /><small className="muted">{p.ref}</small></td>
                    <td><div className="cell-person"><Avatar name={p.name || '?'} /><div>{p.student_id
                      ? <Link href={`/admin/students?open=${p.student_id}`} className="ax-lnk" title={sx.account} onClick={(e) => e.stopPropagation()}><b dir="auto">{p.name || '—'}</b></Link>
                      : <b dir="auto">{p.name || '—'}</b>}<small dir="ltr">{p.phone ?? ''}</small></div></div></td>
                    <td className="hide-md">{p.tracks.map((k) => <span key={k} className="cap-tag">{lx.track[k]}</span>)}</td>
                    <td>{p.deadline ? <span className={`cap-due ${d !== null && d < 0 ? 'late' : d !== null && d <= 14 ? 'soon' : ''}`}>{p.deadline} · {t.days(d ?? 0)}</span> : '—'}</td>
                    <td><span className="cap-tag" style={p.status === 'new' ? { background: 'var(--ax-lime)', color: 'var(--ax-bg)' } : undefined}>{lx.status[p.status]}</span></td>
                    <td className="hide-sm">{money(p.quote_egp, lx)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
      {current && <ProjectDrawer key={current.id} p={current} t={t} lang={lang === 'ar' ? 'ar' : 'en'} fmtDate={fmtDate} onClose={() => setOpen(null)} onChange={load} />}
      {adding && <NewProject t={t} lang={lang === 'ar' ? 'ar' : 'en'} onClose={() => setAdding(false)} onCreated={async (id) => { setAdding(false); await load(); setOpen(id) }} />}
    </>
  )
}

type TT = typeof T.en

function ProjectDrawer({ p, t, lang, fmtDate, onClose, onChange }: { p: CapProject; t: TT; lang: 'en' | 'ar'; fmtDate: (d: string) => string; onClose: () => void; onChange: () => Promise<void> }) {
  const { profile } = useAuth()
  const lx = L[lang]
  const [steps, setSteps] = useState<CapStep[]>([])
  const [updates, setUpdates] = useState<CapUpdate[]>([])
  const [price, setPrice] = useState(p.quote_egp?.toString() ?? '')
  const [deposit, setDeposit] = useState(p.deposit_egp?.toString() ?? '')
  const [note, setNote] = useState(p.quote_note ?? '')
  const [paid, setPaid] = useState(String(p.paid_egp))
  const [stepTitle, setStepTitle] = useState('')
  const [busy, setBusy] = useState(false)

  const fetchDetail = useCallback(async () => {
    const [s, u] = await Promise.all([
      cap('capstone_steps').select('*').eq('project_id', p.id).order('position'),
      cap('capstone_updates').select('*').eq('project_id', p.id).order('created_at'),
    ])
    return { steps: (s.data ?? []) as CapStep[], updates: (u.data ?? []) as CapUpdate[] }
  }, [p.id])
  const loadDetail = useCallback(async () => { const d = await fetchDetail(); setSteps(d.steps); setUpdates(d.updates) }, [fetchDetail])
  useEffect(() => {
    let live = true
    void fetchDetail().then((d) => { if (live) { setSteps(d.steps); setUpdates(d.updates) } })
    return () => { live = false }
  }, [fetchDetail])

  async function patch(fields: Partial<CapProject>, notify?: string, text?: string) {
    setBusy(true)
    const { error } = await cap('capstone_projects').update(fields).eq('id', p.id)
    setBusy(false)
    if (error) { alert(error.message); return false }
    if (notify) capNotify(p.id, notify, text)
    await onChange()
    return true
  }

  async function setStatus(status: Status) {
    // Opening a "new" request is the first look; nothing goes to the student for that.
    await patch({ status }, NOTIFY_ON[status])
  }

  async function sendQuote() {
    const n = Number(price), dep = deposit ? Number(deposit) : null
    if (!Number.isFinite(n) || n <= 0 || (dep != null && (!Number.isFinite(dep) || dep < 0 || dep > n))) { alert(lang === 'ar' ? 'راجع السعر والمقدم.' : 'Check the price and deposit.'); return }
    const keep = ['accepted', 'in_progress', 'ready', 'delivered'].includes(p.status)
    await patch({ quote_egp: Math.round(n), deposit_egp: dep == null ? null : Math.round(dep), quote_note: note.trim() || null, quoted_at: new Date().toISOString(), ...(keep ? {} : { status: 'quoted' as Status }) }, 'quoted')
  }

  async function addSteps(titles: string[]) {
    const base = steps.length ? Math.max(...steps.map((s) => s.position)) + 1 : 1
    const { error } = await cap('capstone_steps').insert(titles.map((title, i) => ({ project_id: p.id, title, position: base + i })))
    if (error) alert(error.message)
    setStepTitle(''); await loadDetail()
  }

  async function cycle(s: CapStep) {
    const next = s.status === 'todo' ? 'doing' : s.status === 'doing' ? 'done' : 'todo'
    const { error } = await cap('capstone_steps').update({ status: next }).eq('id', s.id)
    if (error) { alert(error.message); return }
    if (next === 'done') capNotify(p.id, 'step', s.title)
    if (next === 'doing' && p.status === 'accepted') await patch({ status: 'in_progress' })
    await loadDetail()
  }

  async function removeStep(id: string) {
    await cap('capstone_steps').delete().eq('id', id)
    await loadDetail()
  }

  const wa = waLink(p.phone)
  return (
    <Drawer open title={p.title} subtitle={`${p.ref} · ${fmtDate(p.created_at)}`} onClose={onClose}
      footer={wa ? <ExternalLink className="btn" href={wa}><MessageCircle size={15} /> {t.wa}</ExternalLink> : undefined}>
      <StageRail status={p.status} lx={lx} />

      <div className="cap-sec">
        <h3>{t.facts}</h3>
        <dl className="cap-facts">
          <dt>{t.student}</dt><dd dir="auto">{p.name || '—'}{!p.student_id && <><br /><small className="muted">{t.noAccount}</small></>}</dd>
          <dt>{t.phone}</dt><dd dir="ltr" style={{ textAlign: 'start' }}>{p.phone || '—'}</dd>
          <dt>{t.university}</dt><dd dir="auto">{[p.university, p.faculty].filter(Boolean).join(' · ') || '—'}</dd>
          <dt>{t.needs}</dt><dd>{p.tracks.map((k) => <span key={k} className="cap-tag">{lx.track[k]}</span>)}</dd>
          <dt>{t.due}</dt><dd>{p.deadline || '—'}</dd>
          <dt>{t.idea}</dt><dd dir="auto">{p.idea || '—'}</dd>
          <dt>{t.source}</dt><dd>{t.src[p.source]}</dd>
        </dl>
        <Field label={t.status}>
          <select value={p.status} disabled={busy} onChange={(e) => void setStatus(e.target.value as Status)}>
            {STATUSES.map((st) => <option key={st} value={st}>{lx.status[st]}</option>)}
          </select>
        </Field>
        <small className="muted">{t.statusNote}</small>
      </div>

      <div className="cap-sec">
        <h3>{t.quoteSec}</h3>
        <div className="cap-admin-grid">
          <Field label={t.price}><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d]/g, ''))} dir="ltr" /></Field>
          <Field label={t.deposit}><input inputMode="numeric" value={deposit} onChange={(e) => setDeposit(e.target.value.replace(/[^\d]/g, ''))} dir="ltr" /></Field>
          <Field label={t.note} full><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} dir="auto" maxLength={2000} /></Field>
        </div>
        <div><button className="btn primary" disabled={busy || !price} onClick={() => void sendQuote()}>{p.quote_egp == null ? t.sendQuote : t.resend}</button></div>
      </div>

      {p.quote_egp != null && (
        <div className="cap-sec">
          <h3>{t.paySec}</h3>
          <div className="cap-inline">
            <input inputMode="numeric" value={paid} onChange={(e) => setPaid(e.target.value.replace(/[^\d]/g, ''))} dir="ltr" aria-label={t.paid} />
            <button className="btn" disabled={busy || Number(paid) === p.paid_egp} onClick={() => void patch({ paid_egp: Number(paid) || 0 })}>{t.save}</button>
            <span className="muted">{money(p.paid_egp, lx)} / {money(p.quote_egp, lx)}</span>
          </div>
        </div>
      )}

      <div className="cap-sec">
        <h3>{t.stepsSec}</h3>
        <StepList steps={steps} lx={lx} onCycle={(s) => void cycle(s)} />
        {steps.length > 0 && (
          <div className="cap-inline">
            {steps.map((s) => <button key={s.id} className="icon" title={`${t.del}: ${s.title}`} aria-label={`${t.del}: ${s.title}`} onClick={() => void removeStep(s.id)}><Trash2 size={13} /></button>)}
          </div>
        )}
        <div className="cap-inline">
          <input value={stepTitle} onChange={(e) => setStepTitle(e.target.value)} placeholder={t.addStep} dir="auto" maxLength={200}
            onKeyDown={(e) => { if (e.key === 'Enter' && stepTitle.trim()) void addSteps([stepTitle.trim()]) }} />
          <button className="btn" disabled={!stepTitle.trim()} onClick={() => void addSteps([stepTitle.trim()])}><Plus size={14} /> {t.addStep}</button>
          {!steps.length && <button className="btn" onClick={() => void addSteps(defaultSteps(p.tracks, lang))}><ListPlus size={14} /> {t.stdSteps}</button>}
        </div>
      </div>

      <div className="cap-sec">
        <h3>{t.thread}</h3>
        <Thread projectId={p.id} updates={updates} meId={profile?.id ?? ''} staff lang={lang} fmtDate={fmtDate}
          onSent={(rows, text, internal) => { setUpdates((u) => [...u, ...rows]); if (!internal) capNotify(p.id, 'staff_message', text) }} />
      </div>
    </Drawer>
  )
}

function NewProject({ t, lang, onClose, onCreated }: { t: TT; lang: 'en' | 'ar'; onClose: () => void; onCreated: (id: string) => void }) {
  const lx = L[lang]
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [title, setTitle] = useState('')
  const [tracks, setTracks] = useState<Track[]>([])
  const [busy, setBusy] = useState(false)
  async function create() {
    setBusy(true)
    const { data, error } = await cap('capstone_projects').insert({ name: name.trim() || null, phone: phone.trim() || null, title: title.trim(), tracks, source: 'admin', status: 'reviewing' }).select('id').single()
    setBusy(false)
    if (error) { alert(error.message); return }
    onCreated((data as { id: string }).id)
  }
  return (
    <Drawer open title={t.add} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t.cancel}</button><button className="btn primary" disabled={busy || !title.trim()} onClick={() => void create()}>{t.create}</button></>}>
      <div className="cap-admin-grid">
        <Field label={t.name}><input value={name} onChange={(e) => setName(e.target.value)} dir="auto" /></Field>
        <Field label={t.phone}><input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" placeholder="+20 1XX XXX XXXX" /></Field>
        <Field label={t.title} full><input value={title} onChange={(e) => setTitle(e.target.value)} dir="auto" maxLength={200} /></Field>
        <div className="full">
          <div className="cap-pick">{TRACKS.map((k) => <button key={k} type="button" aria-pressed={tracks.includes(k)} onClick={() => setTracks((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))}>{lx.track[k]}</button>)}</div>
        </div>
      </div>
    </Drawer>
  )
}
