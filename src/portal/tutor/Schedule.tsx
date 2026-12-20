import { useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, List } from 'lucide-react'
import { Link } from '../../lib/router'
import SessionItem from './SessionItem'
import { addDays, localDay, startOfWeek, TAB_OF, useT, type Item, type Notice, type Tab } from './api'

type Props = {
  items: Item[]
  onDone: (n: Notice) => Promise<void>
}

export default function Schedule({ items, onDone }: Props) {
  const { s, locale } = useT()
  const [view, setView] = useState<'list' | 'week'>('list')
  const [picked, setPicked] = useState<Tab | null>(null)
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))

  const lists: Record<Tab, Item[]> = { needs: [], upcoming: [], past: [] }
  for (const x of items) lists[TAB_OF[x.state]].push(x)
  lists.past.reverse()
  const tab = picked ?? (lists.needs.length ? 'needs' : 'upcoming')

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const todayKey = localDay(new Date())
  const byDay = new Map<string, Item[]>()
  for (const x of items) {
    if (x.state === 'cancelled') continue
    const k = localDay(new Date(x.at))
    const arr = byDay.get(k) ?? []
    arr.push(x)
    byDay.set(k, arr)
  }

  return (
    <div>
      <div className="toolbar">
        {view === 'list' ? (
          <div className="ledger-tabs" role="tablist">
            {(['needs', 'upcoming', 'past'] as const).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setPicked(k)}>
                {s[k]}<b>{lists[k].length}</b>
              </button>
            ))}
          </div>
        ) : <div />}
        <div className="tutor-view-switch" role="group">
          <button type="button" className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><List size={15} aria-hidden /> {s.viewList}</button>
          <button type="button" className={view === 'week' ? 'on' : ''} onClick={() => setView('week')}><CalendarDays size={15} aria-hidden /> {s.viewWeek}</button>
        </div>
      </div>

      {view === 'list' ? (
        lists[tab].length === 0 ? (
          <p className="tutor-empty">{tab === 'needs' ? s.emptyNeeds : tab === 'upcoming' ? s.emptyUpcoming : s.emptyPast}</p>
        ) : (
          lists[tab].map((x) => <SessionItem key={`${x.id}:${x.revision}:${x.state}`} item={x} onDone={onDone} />)
        )
      ) : (
        <div>
          <div className="tutor-week-bar">
            <div className="tutor-actions">
              <button className="btn sm" onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label={s.prevWeek}><ChevronLeft size={16} className="flip" /></button>
              <button className="btn sm" onClick={() => setWeekStart(startOfWeek(new Date()))}>{s.thisWeek}</button>
              <button className="btn sm" onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label={s.nextWeek}><ChevronRight size={16} className="flip" /></button>
            </div>
            <span className="hint">
              {days[0].toLocaleDateString(locale, { day: 'numeric', month: 'short' })} – {days[6].toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          </div>
          <div className="tutor-week-grid">
            {days.map((d) => {
              const key = localDay(d)
              const list = byDay.get(key) ?? []
              return (
                <section key={key} className={`tutor-day${key === todayKey ? ' today' : ''}`}>
                  <div className="tutor-day-head">
                    <span>{d.toLocaleDateString(locale, { weekday: 'short' })}</span>
                    <b>{d.getDate()}</b>
                  </div>
                  {list.length === 0 ? (
                    <small className="hint">{s.noSessionsDay}</small>
                  ) : (
                    list.map((x) => (
                      <Link key={x.id} href={`/tutor/sessions/${x.id}`} className={`tutor-slot s-${x.state}`}>
                        <b>{new Date(x.at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}</b>
                        <span className="truncate" dir="auto">{x.subject ?? '—'}</span>
                        <small className="truncate"><bdi>{x.student}</bdi></small>
                      </Link>
                    ))
                  )}
                </section>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
