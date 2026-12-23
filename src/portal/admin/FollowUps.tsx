import { useState, type FormEvent } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { navigate } from '../../lib/router'
import type { FollowUp } from '../../lib/database.types'
import { DAY, toLocalInput, useCrm, useS } from './data'
import { Drawer, Empty, Field, Kpi, PageHeader, Panel } from './ui'

// Numbers on top filter the groups below (click again for everything); the name on each follow-up opens that lead or student.
const SEGS = ['overdue', 'today', 'later', 'leads', 'students', 'done'] as const
type Seg = (typeof SEGS)[number]
const TT = {
  en: {
    hint: 'Click any number to show only those follow-ups', showing: 'Showing', showAll: 'Show all', open: 'Open',
    label: { overdue: 'Overdue', today: 'Due today', later: 'Coming up', leads: 'About leads', students: 'About students', done: 'Done' } as Record<Seg, string>,
    hintOf: { overdue: 'time has passed', today: 'later today', later: 'after today', leads: 'open, about a lead', students: 'open, about a student', done: 'ticked off' } as Record<Seg, string>,
  },
  ar: {
    hint: 'دوس على أي رقم يعرضلك المتابعات دي بس', showing: 'معروض', showAll: 'اعرض الكل', open: 'افتح',
    label: { overdue: 'متأخرة', today: 'النهارده', later: 'جاية', leads: 'عن ليدز', students: 'عن طلبة', done: 'خلصت' } as Record<Seg, string>,
    hintOf: { overdue: 'ميعادها عدّى', today: 'باقي النهارده', later: 'بعد النهارده', leads: 'مفتوحة، عن ليد', students: 'مفتوحة، عن طالب', done: 'اتعلّم عليها' } as Record<Seg, string>,
  },
}

export default function FollowUps() {
  const { s, fmtDate, lang } = useS()
  const { data, run, nameOf } = useCrm()
  const [now] = useState(() => Date.now())
  const [adding, setAdding] = useState(false)
  const T = TT[lang === 'ar' ? 'ar' : 'en']
  const [seg, setSeg] = useState<Seg | null>(null)

  const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999)
  const eod = endOfToday.getTime()
  const open = data.followUps.filter((f) => !f.done)
  const due = (f: FollowUp) => new Date(f.due_at).getTime()
  const bySeg: Record<Seg, FollowUp[]> = {
    overdue: open.filter((f) => due(f) < now),
    today: open.filter((f) => due(f) >= now && due(f) <= eod),
    later: open.filter((f) => due(f) > eod),
    leads: open.filter((f) => f.lead_id),
    students: open.filter((f) => !f.lead_id && f.student_id),
    done: data.followUps.filter((f) => f.done),
  }
  const about = (list: FollowUp[]) => (seg === 'leads' ? list.filter((f) => f.lead_id) : seg === 'students' ? list.filter((f) => !f.lead_id && f.student_id) : list)
  const show = (k: Seg) => !seg || seg === k || seg === 'leads' || seg === 'students'
  const groups: [string, FollowUp[], string][] = [
    [s.overdueGroup, show('overdue') && seg !== 'done' ? about(bySeg.overdue) : [], 'red'],
    [s.todayGroup, show('today') && seg !== 'done' ? about(bySeg.today) : [], 'amber'],
    [s.laterGroup, show('later') && seg !== 'done' ? about(bySeg.later) : [], 'blue'],
    [s.doneGroup, !seg ? bySeg.done.slice(-20).reverse() : seg === 'done' ? [...bySeg.done].reverse() : [], 'grey'],
  ]
  const shown = groups.reduce((n, g) => n + g[1].length, 0)
  const target = (f: FollowUp) => (f.lead_id ? `${data.leads.find((l) => l.id === f.lead_id)?.name ?? '—'} · ${s.lead}` : `${nameOf(f.student_id)} · ${s.student}`)
  const hrefOf = (f: FollowUp) => (f.lead_id ? `/admin/leads?open=${f.lead_id}` : f.student_id ? `/admin/students?open=${f.student_id}` : null)

  return (
    <>
      <PageHeader title={s.followUps} actions={<button className="btn primary" onClick={() => setAdding(true)}><Plus size={16} /> {s.addFollowUp}</button>} />
      <div className="kpis">
        {SEGS.map((k) => <Kpi key={k} label={T.label[k]} value={<span className={k === 'overdue' && bySeg[k].length ? 'red' : ''}>{bySeg[k].length}</span>} hint={T.hintOf[k]} onClick={() => setSeg((x) => (x === k ? null : k))} active={seg === k} />)}
      </div>
      <p className="ax-clickhint muted">{T.hint}</p>
      {seg && <div className="toolbar"><span className="st-seg">{T.showing}: <b>{T.label[seg]}</b> <span dir="ltr">({shown})</span>
        <button type="button" className="icon" onClick={() => setSeg(null)} aria-label={T.showAll} title={T.showAll}><X size={14} /></button></span></div>}
      {(data.followUps.length === 0 || (seg && shown === 0)) && <Panel><Empty>{s.allClear}</Empty></Panel>}
      {groups.map(([title, list, tone]) => list.length > 0 && (
        <Panel key={title} title={<span className={`group-title ${tone}`}>{title} <b>{list.length}</b></span>} flush>
          <ul className="rows tasks">
            {list.map((f) => (
              <li key={f.id} className={f.done ? 'done' : ''}>
                <input type="checkbox" checked={f.done} aria-label={f.done ? s.reopen : s.markDone}
                  onChange={() => run(() => supabase.from('follow_ups').update({ done: !f.done }).eq('id', f.id))} />
                <div className="grow">
                  <b dir="auto">{f.note}</b>
                  <small>{hrefOf(f) ? <button type="button" className="ax-lnk" title={T.open} onClick={() => navigate(hrefOf(f) as string)}><bdi>{target(f)}</bdi></button> : <bdi>{target(f)}</bdi>} · {fmtDate(f.due_at)}</small>
                </div>
                <button className="icon" aria-label={s.delete} title={s.delete} onClick={() => run(() => supabase.from('follow_ups').delete().eq('id', f.id))}><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        </Panel>
      ))}
      {adding && <AddFollowUp onClose={() => setAdding(false)} />}
    </>
  )
}

function AddFollowUp({ onClose }: { onClose: () => void }) {
  const { s } = useS()
  const { data, run, nameOf } = useCrm()
  const [f, setF] = useState(() => ({ target: '', due: toLocalInput(new Date(Date.now() + DAY)), note: '' }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const [kind, id] = f.target.split(':')
    const ok = await run(() => supabase.from('follow_ups').insert({
      lead_id: kind === 'lead' ? id : null, student_id: kind === 'student' ? id : null, due_at: new Date(f.due).toISOString(), note: f.note.trim(),
    }))
    if (ok) onClose()
  }

  return (
    <Drawer open title={s.addFollowUp} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label={s.regarding} full>
          <select required value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })}>
            <option value="">—</option>
            <optgroup label={s.leads}>{data.leads.map((l) => <option key={l.id} value={`lead:${l.id}`}>{l.name}</option>)}</optgroup>
            <optgroup label={s.students}>{data.profiles.filter((p) => p.role === 'student').map((p) => <option key={p.id} value={`student:${p.id}`}>{nameOf(p.id)}</option>)}</optgroup>
          </select>
        </Field>
        <Field label={s.due} full><input type="datetime-local" required value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
        <Field label={s.note} full><textarea required rows={3} dir="auto" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <div className="form-actions full"><button type="button" className="btn" onClick={onClose}>{s.cancel}</button><button className="btn primary">{s.save}</button></div>
      </form>
    </Drawer>
  )
}
