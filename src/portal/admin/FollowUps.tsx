import { useState, type FormEvent } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { FollowUp } from '../../lib/database.types'
import { DAY, toLocalInput, useCrm, useS } from './data'
import { Drawer, Empty, Field, PageHeader, Panel } from './ui'

export default function FollowUps() {
  const { s, fmtDate } = useS()
  const { data, run, nameOf } = useCrm()
  const [now] = useState(() => Date.now())
  const [adding, setAdding] = useState(false)

  const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999)
  const eod = endOfToday.getTime()
  const open = data.followUps.filter((f) => !f.done)
  const groups: [string, FollowUp[], string][] = [
    [s.overdueGroup, open.filter((f) => new Date(f.due_at).getTime() < now), 'red'],
    [s.todayGroup, open.filter((f) => { const t = new Date(f.due_at).getTime(); return t >= now && t <= eod }), 'amber'],
    [s.laterGroup, open.filter((f) => new Date(f.due_at).getTime() > eod), 'blue'],
    [s.doneGroup, data.followUps.filter((f) => f.done).slice(-20).reverse(), 'grey'],
  ]
  const target = (f: FollowUp) => (f.lead_id ? `${data.leads.find((l) => l.id === f.lead_id)?.name ?? '—'} · ${s.lead}` : `${nameOf(f.student_id)} · ${s.student}`)

  return (
    <>
      <PageHeader title={s.followUps} actions={<button className="btn primary" onClick={() => setAdding(true)}><Plus size={16} /> {s.addFollowUp}</button>} />
      {data.followUps.length === 0 && <Panel><Empty>{s.allClear}</Empty></Panel>}
      {groups.map(([title, list, tone]) => list.length > 0 && (
        <Panel key={title} title={<span className={`group-title ${tone}`}>{title} <b>{list.length}</b></span>} flush>
          <ul className="rows tasks">
            {list.map((f) => (
              <li key={f.id} className={f.done ? 'done' : ''}>
                <input type="checkbox" checked={f.done} aria-label={f.done ? s.reopen : s.markDone}
                  onChange={() => run(() => supabase.from('follow_ups').update({ done: !f.done }).eq('id', f.id))} />
                <div className="grow">
                  <b dir="auto">{f.note}</b>
                  <small><bdi>{target(f)}</bdi> · {fmtDate(f.due_at)}</small>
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
