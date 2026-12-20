import { useEffect, useState } from 'react'
import { showNotes } from '../notes'
import { ArrowRight, CalendarClock, CalendarPlus, Check, Clock, FolderUp, PlayCircle, Video } from 'lucide-react'
import { Link } from '../../lib/router'
import { Empty, Kpi, Panel, Pill } from '../admin/ui'
import { useStudent, useT } from './data'

/** Live "starts in" label, ticking each minute. */
function useNow(stepMs = 60000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), stepMs); return () => clearInterval(id) }, [stepMs])
  return now
}

function until(ms: number, lang: string) {
  const mins = Math.max(0, Math.round(ms / 60000))
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60
  const ar = lang === 'ar'
  if (d > 0) return ar ? `${d} يوم ${h} ساعة` : `${d}d ${h}h`
  if (h > 0) return ar ? `${h} ساعة ${m} دقيقة` : `${h}h ${m}m`
  return ar ? `${m} دقيقة` : `${m} min`
}

export default function Home() {
  const { s, lang, fmtDate } = useT()
  const { me, data, waiting } = useStudent()
  const now = useNow()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'

  const subjectOf = (id: string | null) => data.subjects.find((x) => x.id === id)?.title ?? '—'
  const future = data.sessions.filter((x) => new Date(x.starts_at).getTime() + x.duration * 60000 > now)
  const next = future.find((x) => x.status === 'scheduled')
  const requested = future.filter((x) => x.status === 'requested')
  const completed = data.sessions.filter((x) => x.status === 'completed')
  const hours = Math.round(completed.reduce((a, x) => a + x.duration, 0) / 6) / 10
  const recordings = data.sessions.filter((x) => x.recording_url || showNotes(x.notes)).slice(-4).reverse()

  const steps = [
    { done: Boolean(me.phone && me.university), label: s.stepProfile, href: '/dashboard/profile' },
    { done: data.subjects.length > 0, label: s.stepSubject, href: '/dashboard/materials' },
    { done: data.sessions.length > 0, label: s.stepBook, href: '/dashboard/book' },
  ]
  const onboarding = steps.some((x) => !x.done)
  const first = me.full_name?.split(' ')[0]

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{data.sessions.length ? s.hi : s.hiNew}{first ? `${lang === 'ar' ? '، ' : ', '}${first}` : ''}</h1>
          <p>{new Date(now).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
      </div>

      {waiting.map((w) => (
        <section key={w.session_id} className="time-banner" role="status">
          <CalendarClock size={20} aria-hidden />
          <div><b>{s.tutorSuggested}</b><small><bdi>{subjectOf(data.sessions.find((x) => x.id === w.session_id)?.subject_id ?? null)}</bdi> · {fmtDate(w.proposed_at)}</small></div>
          <Link href="/dashboard/sessions" className="btn primary">{s.reviewTime}</Link>
        </section>
      ))}

      {/* Next session hero */}
      <section className="hero-card">
        {next ? (
          <>
            <div className="hero-main">
              <span className="eyebrow">{s.nextSession}</span>
              <h2 dir="auto">{subjectOf(next.subject_id)}</h2>
              <p>{fmtDate(next.starts_at)} · {next.duration} {s.minutesShort}</p>
            </div>
            <div className="hero-side">
              <div className="countdown"><small>{s.startsIn}</small><b>{until(new Date(next.starts_at).getTime() - now, lang)}</b></div>
              {(next.student_join_url ?? next.zoom_link) && next.admin_approval_status === 'APPROVED' && next.schedule_state === 'confirmed' && (next.links_dispatched_at || new Date(next.starts_at).getTime() - now <= 5 * 60000)
                ? <a className="btn hero-btn" href={(next.student_join_url ?? next.zoom_link)!} target="_blank" rel="noreferrer"><Video size={17} /> {s.join}</a>
                : <small className="hero-hint">{next.admin_approval_status === 'APPROVED' ? s.joinTMinus5 : s.joinSoon}</small>}
            </div>
          </>
        ) : (
          <>
            <div className="hero-main">
              <span className="eyebrow">{s.nextSession}</span>
              <h2>{s.noNext}</h2>
              <p>{s.noNextHint}</p>
            </div>
            <div className="hero-side">
              <Link href="/dashboard/book" className="btn hero-btn"><CalendarPlus size={17} /> {s.bookNow}</Link>
            </div>
          </>
        )}
      </section>

      {onboarding && (
        <Panel title={s.onboarding}>
          <ol className="steps">
            {steps.map((x, i) => (
              <li key={x.label} className={x.done ? 'done' : ''}>
                <span className="dot">{x.done ? <Check size={14} /> : i + 1}</span>
                {x.done ? <span>{x.label}</span> : <Link href={x.href}>{x.label} <ArrowRight size={14} className="flip" /></Link>}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      <div className="kpis">
        <Kpi label={s.statUpcoming} value={future.filter((x) => x.status !== 'cancelled').length} />
        <Kpi label={s.statDone} value={completed.length} />
        <Kpi label={s.statHours} value={hours} />
        <Kpi label={s.statFiles} value={data.files.length} />
      </div>

      <div className="grid-2">
        <Panel title={s.waiting} action={<Link href="/dashboard/sessions" className="more">{s.sessions} <ArrowRight size={14} className="flip" /></Link>}>
          {requested.length === 0 ? <Empty>{s.noSessions}</Empty> : (
            <>
              <ul className="rows">
                {requested.map((x) => (
                  <li key={x.id}>
                    <Clock size={16} className="amber" aria-hidden />
                    <div className="grow"><b dir="auto">{subjectOf(x.subject_id)}</b><small>{fmtDate(x.starts_at)}</small></div>
                    <Pill value="requested" />
                  </li>
                ))}
              </ul>
              <p className="hint">{s.waitingHint}</p>
            </>
          )}
        </Panel>

        <Panel title={s.recent}>
          {recordings.length === 0 ? (
            <div className="quick">
              <Link href="/dashboard/book" className="quick-btn"><CalendarPlus size={20} /><span>{s.bookNow}</span></Link>
              <Link href="/dashboard/materials" className="quick-btn"><FolderUp size={20} /><span>{s.uploadNow}</span></Link>
            </div>
          ) : (
            <ul className="rows">
              {recordings.map((x) => (
                <li key={x.id}>
                  <PlayCircle size={18} className="blue" aria-hidden />
                  <div className="grow">
                    <b dir="auto">{subjectOf(x.subject_id)}</b>
                    <small>{fmtDate(x.starts_at)}{showNotes(x.notes) && <> · <span dir="auto">{showNotes(x.notes).slice(0, 60)}</span></>}</small>
                  </div>
                  {x.recording_url && <a className="btn sm" href={x.recording_url} target="_blank" rel="noreferrer">{s.watch}</a>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  )
}
