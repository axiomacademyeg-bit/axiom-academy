import { useEffect, useState } from 'react'
import { COURSES_ENABLED } from '../../lib/features'
import { CalendarClock, ChevronRight, Video } from 'lucide-react'
import { Link } from '../../lib/router'
import { useT, type Item } from './api'

type Props = {
  items: Item[]
  unread: number
}

function countdown(ms: number, d: string, h: string, m: string) {
  const total = Math.floor(ms / 60000)
  const days = Math.floor(total / 1440)
  const hours = Math.floor((total % 1440) / 60)
  const mins = total % 60
  if (days > 0) return `${days}${d} ${hours}${h}`
  if (hours > 0) return `${hours}${h} ${mins}${m}`
  return `${Math.max(1, mins)}${m}`
}

export default function Home({ items, unread }: Props) {
  const { s, locale } = useT()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(id)
  }, [])

  const confirmed = items
    .filter((x) => x.state === 'confirmed' && Date.parse(x.at) + x.duration * 60000 >= now)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const next = confirmed[0] ?? null
  const needs = items.filter((x) => x.state === 'respond' || x.state === 'suggest')
  const missingNotes = items.filter((x) => x.state === 'past' && !x.has_notes).reverse()

  const nextStart = next ? Date.parse(next.at) : 0
  const nextEnd = next ? nextStart + next.duration * 60000 : 0
  const t = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  const day = (iso: string) => new Date(iso).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })

  return (
    <div className="tutor-home">
      {COURSES_ENABLED && <Link href="/tutor/courses" className="btn" style={{ minHeight: 44, justifyContent: 'center' }}>{s.teachCourse}</Link>}
      <div className="tutor-kpis">
        <Link href="/tutor/schedule" className={`tutor-kpi${needs.length ? ' warn' : ' muted'}`}>
          <small>{s.needsReplyCard}</small>
          <strong>{needs.length}</strong>
        </Link>
        <Link href="/tutor/questions" className={`tutor-kpi${unread ? ' warn' : ' muted'}`}>
          <small>{s.unreadCard}</small>
          <strong>{unread}</strong>
        </Link>
        <Link href="/tutor/schedule" className={`tutor-kpi${missingNotes.length ? ' warn' : ' muted'}`}>
          <small>{s.missingNotesCard}</small>
          <strong>{missingNotes.length}</strong>
        </Link>
      </div>

      <section className="tutor-hero">
        <div className="tutor-hero-head">
          <small>{s.nextSession}</small>
          {next && (
            <span className="tutor-countdown">
              {now >= nextStart && now <= nextEnd
                ? s.inProgress
                : nextStart - now <= 60000
                  ? s.startingNow
                  : `${s.startsIn} ${countdown(nextStart - now, s.d, s.h, s.m)}`}
            </span>
          )}
        </div>
        {next ? (
          <>
            <h2 dir="auto">{next.subject ?? '—'}{next.course_code && <small dir="ltr"> {next.course_code}</small>}</h2>
            <p className="tutor-when">
              <CalendarClock size={16} aria-hidden /> {day(next.at)}, {t(next.at)} – {t(new Date(nextEnd).toISOString())} · {next.duration} {s.min} · {s.with} <bdi>{next.student}</bdi>
            </p>
            <div className="tutor-actions">
              {next.join_url ? (
                <a className="btn primary" href={next.join_url} target="_blank" rel="noreferrer"><Video size={16} aria-hidden /> {s.join}</a>
              ) : (
                <span className="hint">{s.joinSoon}</span>
              )}
              <Link className="btn" href={`/tutor/sessions/${next.id}`}>{s.openSession}</Link>
            </div>
          </>
        ) : (
          <p className="hint">{s.noNextSession}</p>
        )}
      </section>

      {needs.length > 0 && (
        <section className="tutor-card">
          <div className="tutor-card-head">
            <h2>{s.needsReplyCard} ({needs.length})</h2>
            <Link className="ink-link" href="/tutor/schedule">{s.viewAll}</Link>
          </div>
          <div className="tutor-mini-list">
            {needs.slice(0, 5).map((x) => (
              <Link key={x.id} className="tutor-mini" href={`/tutor/sessions/${x.id}`}>
                <div className="grow">
                  <b dir="auto">{x.subject ?? '—'} · {s.with} <bdi>{x.student}</bdi></b>
                  <small>{day(x.at)}, {t(x.at)} · {s.state[x.state]}</small>
                </div>
                <ChevronRight size={16} className="flip" aria-hidden />
              </Link>
            ))}
          </div>
        </section>
      )}

      {missingNotes.length > 0 && (
        <section className="tutor-card">
          <div className="tutor-card-head">
            <h2>{s.missingNotesTitle} ({missingNotes.length})</h2>
          </div>
          <div className="tutor-mini-list">
            {missingNotes.slice(0, 5).map((x) => (
              <Link key={x.id} className="tutor-mini" href={`/tutor/sessions/${x.id}`}>
                <div className="grow">
                  <b dir="auto">{x.subject ?? '—'} · {s.with} <bdi>{x.student}</bdi></b>
                  <small>{day(x.at)}, {t(x.at)}</small>
                </div>
                <ChevronRight size={16} className="flip" aria-hidden />
              </Link>
            ))}
          </div>
        </section>
      )}

      {!next && needs.length === 0 && unread === 0 && missingNotes.length === 0 && (
        <p className="tutor-empty">{s.nothingWaiting}</p>
      )}
    </div>
  )
}
