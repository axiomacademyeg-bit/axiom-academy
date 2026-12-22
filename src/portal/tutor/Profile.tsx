import { useEffect, useState, type FormEvent } from 'react'
import { Globe, LogOut, Plus, X } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { call, localDay, useT } from './api'

type Slot = { day: number; start: string; end: string }
type Avail = { timezone: string; weekly: Slot[]; days_off: string[] }

// Saturday-first order matching Egypt's week.
const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5]

// Courses this tutor can cover; the substitute search matches on these. Teaching a class adds its course automatically.
function Courses() {
  const { s } = useT()
  const [courses, setCourses] = useState<string[]>([])
  const [subs, setSubs] = useState(true)
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    let active = true
    void call<{ courses: string[]; accepts_substitutes: boolean }>({ action: 'get_courses' }).then(({ data }) => {
      if (!active) return
      if (data) { setCourses(data.courses ?? []); setSubs(data.accepts_substitutes !== false) }
      setLoading(false)
    })
    return () => { active = false }
  }, [])
  const add = () => {
    const c = draft.replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!c || courses.some((x) => x.toLowerCase() === c.toLowerCase())) { setDraft(''); return }
    setCourses((p) => [...p, c].slice(0, 40))
    setDraft('')
  }
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setMsg(null)
    const { data, error } = await call<{ courses: string[] }>({ action: 'save_courses', courses, accepts_substitutes: subs })
    setSaving(false)
    if (data?.courses) setCourses(data.courses)
    setMsg(error ? { ok: false, text: s.err.generic } : { ok: true, text: s.coursesSaved })
  }
  return (
    <section className="tutor-card">
      <div className="tutor-card-head"><h2>{s.coursesTitle}</h2></div>
      <p className="hint">{s.coursesSub}</p>
      {msg && <p className={`tutor-notice ${msg.ok ? '' : 'bad'}`} role="status">{msg.text}</p>}
      {loading ? <p className="hint">{s.loading}</p> : (
        <form className="tutor-avail-form" onSubmit={save}>
          <div className="tutor-dayoff-add">
            <input dir="auto" maxLength={60} placeholder={s.coursesPlaceholder} value={draft} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
            <button type="button" className="btn sm" disabled={!draft.trim()} onClick={add}><Plus size={14} aria-hidden /> {s.coursesAdd}</button>
          </div>
          {courses.length === 0 ? <p className="hint">{s.coursesNone}</p> : (
            <ul className="tutor-dayoff-list">
              {courses.map((c) => (
                <li key={c}>
                  <span dir="auto">{c}</span>
                  <button type="button" aria-label={s.availRemove} onClick={() => setCourses((p) => p.filter((x) => x !== c))}><X size={13} aria-hidden /></button>
                </li>
              ))}
            </ul>
          )}
          <label className="tutor-avail-toggle">
            <input type="checkbox" checked={subs} onChange={(e) => setSubs(e.target.checked)} />
            <b>{s.coursesSubs}</b>
          </label>
          <div className="tutor-actions">
            <button className="btn primary" disabled={saving}>{saving ? s.availSaving : s.coursesSave}</button>
          </div>
        </form>
      )}
    </section>
  )
}

export default function Profile() {
  const { s, toggle } = useT()
  const { profile, signOut } = useAuth()
  const defaultTz = profile?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo'

  const [weekly, setWeekly] = useState<Record<number, { on: boolean; start: string; end: string }>>(() =>
    Object.fromEntries(DAY_ORDER.map((d) => [d, { on: false, start: '14:00', end: '22:00' }])),
  )
  const [daysOff, setDaysOff] = useState<string[]>([])
  const [newOff, setNewOff] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let active = true
    void call<{ availability: Avail }>({ action: 'get_availability' }).then(({ data }) => {
      if (!active) return
      if (data?.availability) {
        const next = Object.fromEntries(DAY_ORDER.map((d) => [d, { on: false, start: '14:00', end: '22:00' }]))
        for (const slot of data.availability.weekly ?? []) {
          if (next[slot.day]) next[slot.day] = { on: true, start: slot.start, end: slot.end }
        }
        setWeekly(next)
        setDaysOff(data.availability.days_off ?? [])
      }
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setMsg(null)
    const slots: Slot[] = DAY_ORDER.filter((d) => weekly[d]?.on).map((d) => ({
      day: d,
      start: weekly[d].start,
      end: weekly[d].end,
    }))
    const { error } = await call({ action: 'save_availability', timezone: defaultTz, weekly: slots, days_off: daysOff })
    setSaving(false)
    const known = s.err as Record<string, string>
    setMsg(error ? { ok: false, text: known[error] ?? s.err.generic } : { ok: true, text: s.availSaved })
  }

  const addDayOff = () => {
    if (!newOff || daysOff.includes(newOff)) return
    setDaysOff((prev) => [...prev, newOff].sort())
    setNewOff('')
  }

  return (
    <div className="tutor-home">
      <section className="tutor-card">
        <div className="tutor-card-head">
          <h2>{s.profileTitle}</h2>
        </div>
        <p className="hint">{s.profileSub}</p>
        <div className="tutor-kv">
          <div><span>{s.profileName}</span><b dir="auto">{profile?.full_name ?? '—'}</b></div>
          <div><span>{s.profileTimezone}</span><b dir="ltr">{defaultTz}</b></div>
          <div>
            <span>{s.profileLanguage}</span>
            <button className="btn sm" onClick={toggle}><Globe size={15} aria-hidden /> {s.lang}</button>
          </div>
        </div>
        <p className="hint">{s.profileHint}</p>
        <div className="tutor-actions">
          <button className="btn" onClick={signOut}><LogOut size={16} className="flip" aria-hidden /> {s.signOut}</button>
        </div>
      </section>

      <Courses />

      <section className="tutor-card">
        <div className="tutor-card-head">
          <h2>{s.availTitle}</h2>
        </div>
        <p className="hint">{s.availSub}</p>
        {msg && <p className={`tutor-notice ${msg.ok ? '' : 'bad'}`} role="status">{msg.text}</p>}
        {loading ? (
          <p className="hint">{s.loading}</p>
        ) : (
          <form className="tutor-avail-form" onSubmit={save}>
            <div className="tutor-avail-days">
              {DAY_ORDER.map((d) => {
                const row = weekly[d]
                return (
                  <div key={d} className={`tutor-avail-row${row.on ? ' on' : ''}`}>
                    <label className="tutor-avail-toggle">
                      <input
                        type="checkbox"
                        checked={row.on}
                        onChange={(e) => setWeekly((p) => ({ ...p, [d]: { ...p[d], on: e.target.checked } }))}
                      />
                      <b>{s.availDays[d]}</b>
                    </label>
                    {row.on ? (
                      <div className="tutor-avail-times">
                        <input
                          type="time"
                          aria-label={s.availFrom}
                          value={row.start}
                          onChange={(e) => setWeekly((p) => ({ ...p, [d]: { ...p[d], start: e.target.value } }))}
                        />
                        <span>–</span>
                        <input
                          type="time"
                          aria-label={s.availTo}
                          value={row.end}
                          onChange={(e) => setWeekly((p) => ({ ...p, [d]: { ...p[d], end: e.target.value } }))}
                        />
                      </div>
                    ) : (
                      <small className="hint">{s.availOff}</small>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="tutor-section">
              <h3>{s.availDaysOff}</h3>
              <div className="tutor-dayoff-add">
                <input type="date" min={localDay(new Date())} value={newOff} onChange={(e) => setNewOff(e.target.value)} />
                <button type="button" className="btn sm" disabled={!newOff} onClick={addDayOff}>
                  <Plus size={14} aria-hidden /> {s.availAddDayOff}
                </button>
              </div>
              {daysOff.length === 0 ? (
                <p className="hint">{s.availNoDaysOff}</p>
              ) : (
                <ul className="tutor-dayoff-list">
                  {daysOff.map((d) => (
                    <li key={d}>
                      <span dir="ltr">{d}</span>
                      <button type="button" aria-label={s.availRemove} onClick={() => setDaysOff((p) => p.filter((x) => x !== d))}>
                        <X size={13} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="tutor-actions">
              <button className="btn primary" disabled={saving}>{saving ? s.availSaving : s.availSave}</button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}
