import { useEffect, useState } from 'react'
import { COURSES_ENABLED } from '../../lib/features'
import { showNotes } from '../notes'
import { ArrowRight, BookOpen, CalendarClock, CalendarPlus, Check, Clock, FolderUp, PlayCircle, Video } from 'lucide-react'
import { Link } from '../../lib/router'
import { ExternalLink } from '../../lib/native'
import { Pill } from '../admin/ui'
import { useStudent, useT } from './data'
import { supabase } from '../../lib/supabase'
import type { Course } from '../../lib/database.types'
import FriendRequestsBanner from './FriendRequestsBanner'
import { CountdownTrack, CountUp } from '../motion'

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
  const [learning, setLearning] = useState<Course[]>([])
  useEffect(() => { if (!COURSES_ENABLED || !me.id) return; let live = true; void (async () => { const { data: rows } = await supabase.from('enrollments').select('course_id').eq('student_id', me.id).limit(3); const ids = (rows ?? []).map((x) => x.course_id); if (!ids.length) return; const { data: courses } = await supabase.from('courses').select('*').in('id', ids); if (live) setLearning((courses ?? []) as Course[]) })(); return () => { live = false } }, [me.id])
  const locale = lang === 'ar' ? 'ar' : 'en-GB'

  const subjectOf = (id: string | null) => data.subjects.find((x) => x.id === id)?.title ?? '—'
  const future = data.sessions.filter((x) => new Date(x.starts_at).getTime() + x.duration * 60000 > now)
  const next = future.find((x) => x.status === 'scheduled')
  const requested = future.filter((x) => x.status === 'requested')
  const completed = data.sessions.filter((x) => x.status === 'completed')
  const hours = Math.round(completed.reduce((a, x) => a + x.duration, 0) / 6) / 10

  const steps = [
    { done: Boolean(me.phone && me.university), label: s.stepProfile, href: '/dashboard/profile' },
    { done: data.subjects.length > 0, label: s.stepSubject, href: '/dashboard/materials' },
    { done: data.sessions.length > 0, label: s.stepBook, href: '/dashboard/book' },
  ]
  const onboarding = steps.some((x) => !x.done)
  const first = me.full_name?.split(' ')[0]

  const log = [...completed].sort((x, y) => Date.parse(y.starts_at) - Date.parse(x.starts_at)).slice(0, 5)
  const nextStart = next ? new Date(next.starts_at) : null
  const nextEndMs = next && nextStart ? nextStart.getTime() + next.duration * 60000 : 0
  const live = Boolean(nextStart && now >= nextStart.getTime() && now <= nextEndMs)
  const canJoin = next && (next.student_join_url ?? next.zoom_link) && next.admin_approval_status === 'APPROVED' && next.schedule_state === 'confirmed' && (next.links_dispatched_at || new Date(next.starts_at).getTime() - now <= 5 * 60000)
  const figures: [string, number][] = [
    [s.statDone, completed.length], [s.statHours, hours],
    [s.statUpcoming, future.filter((x) => x.status !== 'cancelled').length], [s.statFiles, data.files.length],
  ]

  return (
    <>
      <header className="sh-head">
        <span className="sh-date">{new Date(now).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        <h1>{data.sessions.length ? s.hi : s.hiNew}{first ? `${lang === 'ar' ? '، ' : ', '}${first}` : ''}</h1>
      </header>
      <FriendRequestsBanner />

      {waiting.map((w) => (
        <section key={w.session_id} className="time-banner" role="status">
          <CalendarClock size={20} aria-hidden />
          <div><b>{s.tutorSuggested}</b><small><bdi>{subjectOf(data.sessions.find((x) => x.id === w.session_id)?.subject_id ?? null)}</bdi> · {fmtDate(w.proposed_at)}</small></div>
          <Link href="/dashboard/sessions" className="btn primary">{s.reviewTime}</Link>
        </section>
      ))}

      <section className={`sh-next${live ? ' is-live' : ''}`}>
        <span className="sh-label">{s.nextSession}</span>
        {next && nextStart ? (
          <div className="sh-next-body">
            <div className="sh-clock" dir="ltr">
              <b>{nextStart.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</b>
              <span>{nextStart.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'short' })}</span>
            </div>
            <div className="sh-what">
              <h2 dir="auto">{subjectOf(next.subject_id)}</h2>
              <p>{next.duration} {s.minutesShort} · {live ? <b>{s.liveNow}</b> : <>{s.startsIn} <b>{until(new Date(next.starts_at).getTime() - now, lang)}</b></>}</p>
              <CountdownTrack start={nextStart.getTime()} end={nextEndMs} now={now} />
            </div>
            <div className="sh-act">
              {canJoin
                ? <ExternalLink className="sh-cta" href={(next.student_join_url ?? next.zoom_link)!}><Video size={18} /> {s.join}</ExternalLink>
                : <small>{next.admin_approval_status === 'APPROVED' ? s.joinTMinus5 : s.joinSoon}</small>}
            </div>
          </div>
        ) : (
          <div className="sh-next-body none">
            <div className="sh-what"><h2>{s.noNext}</h2><p>{s.noNextHint}</p></div>
            <div className="sh-act"><Link href="/dashboard/book" className="sh-cta"><CalendarPlus size={18} /> {s.bookNow}</Link></div>
          </div>
        )}
      </section>

      {COURSES_ENABLED && learning.length > 0 && <section className="sh-learning"><div className="sh-sec-head"><span className="sh-label">{s.myCourses}</span><Link href="/dashboard/learning" className="more">{s.myCourses} <ArrowRight size={14} /></Link></div><div className="sh-learning-row">{learning.map((c) => <Link key={c.id} href={`/dashboard/learning/${c.slug}`}><BookOpen size={18} /><span>{c.title}</span><ArrowRight size={16} /></Link>)}</div></section>}
      {COURSES_ENABLED && learning.length === 0 && <section className="sh-learning"><div className="sh-sec-head"><span className="sh-label">{s.myCourses}</span></div><div className="sh-learning-row"><Link href="/courses"><BookOpen size={18} /><span>{s.browseCourses}</span><ArrowRight size={16} /></Link></div></section>}

      {onboarding && (
        <ol className="sh-steps" aria-label={s.onboarding}>
          {steps.map((x, i) => (
            <li key={x.label} className={x.done ? 'done' : ''}>
              <span className="dot">{x.done ? <Check size={13} /> : i + 1}</span>
              {x.done ? <span>{x.label}</span> : <Link href={x.href}>{x.label} <ArrowRight size={14} className="flip" /></Link>}
            </li>
          ))}
        </ol>
      )}

      <div className="sh-cols">
        <section className="sh-log">
          <div className="sh-sec-head"><span className="sh-label">{s.recent}</span><Link href="/dashboard/sessions" className="more">{s.sessions} <ArrowRight size={14} className="flip" /></Link></div>
          {log.length === 0 ? (
            <div className="sh-empty">
              <p>{s.noNextHint}</p>
              <div className="quick">
                <Link href="/dashboard/book" className="quick-btn"><CalendarPlus size={20} /><span>{s.bookNow}</span></Link>
                <Link href="/dashboard/materials" className="quick-btn"><FolderUp size={20} /><span>{s.uploadNow}</span></Link>
              </div>
            </div>
          ) : (
            <ul>
              {log.map((x) => {
                const d = new Date(x.starts_at)
                const line = x.study_summary?.summary?.trim() || showNotes(x.notes)
                return (
                  <li key={x.id}>
                    <time dir="ltr"><b>{d.getDate()}</b><span>{d.toLocaleDateString('en-GB', { month: 'short' })}</span></time>
                    <div>
                      <Link href="/dashboard/sessions" dir="auto">{subjectOf(x.subject_id)}</Link>
                      {line && <small dir="auto">{line.slice(0, 110)}</small>}
                    </div>
                    {(x.recording_drive_id || x.recording_url) && <Link href="/dashboard/sessions" className="sh-play" aria-label={s.watch}><PlayCircle size={22} strokeWidth={1.5} /></Link>}
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <aside className="sh-side">
          <dl className="sh-figures">
            {figures.map(([k, v]) => <div key={k}><dd dir="ltr"><CountUp value={v} /></dd><dt>{k}</dt></div>)}
          </dl>
          {requested.length > 0 && (
            <div className="sh-wait">
              <span className="sh-label">{s.waiting}</span>
              <ul>
                {requested.map((x) => (
                  <li key={x.id}><Clock size={15} aria-hidden /><div><b dir="auto">{subjectOf(x.subject_id)}</b><small>{fmtDate(x.starts_at)}</small></div><Pill value="requested" /></li>
                ))}
              </ul>
              <p className="hint">{s.waitingHint}</p>
            </div>
          )}
        </aside>
      </div>
    </>
  )
}
