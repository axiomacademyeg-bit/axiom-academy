import { useCallback, useEffect, useState } from 'react'
import { COURSES_ENABLED } from '../../lib/features'
import { CalendarClock, ChevronRight, LifeBuoy, Video } from 'lucide-react'
import { Link } from '../../lib/router'
import { ExternalLink } from '../../lib/native'
import { call, useT, type Item, type Notice } from './api'
import { CountdownTrack, CountUp } from '../motion'

type Props = {
  items: Item[]
  unread: number
  onDone: (n: Notice) => Promise<void>
}
type Offer = { id: string; code: string; starts_at: string; duration: number; title: string; deadline: string | null }

// Classes another tutor dropped: the first matching tutor to accept takes them (the backend re-checks every claim).
function SubOffers({ onDone }: { onDone: (n: Notice) => Promise<void> }) {
  const { s, locale } = useT()
  const [offers, setOffers] = useState<Offer[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data } = await call<{ offers: Offer[] }>({ action: 'sub_offers' })
    if (data) setOffers(data.offers)
  }, [])
  useEffect(() => {
    void load()
    const id = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30000)
    return () => clearInterval(id)
  }, [load])
  const respond = async (id: string, accept: boolean) => {
    setBusy(id)
    const { error } = await call({ action: 'sub_respond', session_id: id, accept })
    const known = s.err as Record<string, string>
    await onDone(error ? { ok: false, text: known[error] ?? s.err.taken } : { ok: true, text: accept ? s.ok.subAccept : s.ok.subDecline })
    await load()
    setBusy(null)
  }
  if (!offers.length) return null
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const hm = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
  return (
    <section className="tutor-card tutor-sub-offers">
      <div className="tutor-card-head">
        <h2><LifeBuoy size={18} aria-hidden /> {s.subTitle} ({offers.length})</h2>
      </div>
      <p className="hint">{s.subSub}</p>
      <div className="tutor-mini-list">
        {offers.map((o) => (
          <div key={o.id} className="tutor-mini">
            <div className="grow">
              <b dir="auto">{o.title} <small dir="ltr">{o.code}</small></b>
              <small>{when(o.starts_at)} · {o.duration} {s.min}{o.deadline ? ` · ${s.subUntil} ${hm(o.deadline)}` : ''}</small>
            </div>
            <div className="tutor-actions">
              <button className="btn primary sm" disabled={busy !== null} onClick={() => void respond(o.id, true)}>{s.subAccept}</button>
              <button className="ink-link" disabled={busy !== null} onClick={() => void respond(o.id, false)}>{s.subDecline}</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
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

export default function Home({ items, unread, onDone }: Props) {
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
      <SubOffers onDone={onDone} />
      <div className="tutor-kpis">
        <Link href="/tutor/schedule" className={`tutor-kpi${needs.length ? ' warn' : ' muted'}`}>
          <small>{s.needsReplyCard}</small>
          <strong><CountUp value={needs.length} /></strong>
        </Link>
        <Link href="/tutor/questions" className={`tutor-kpi${unread ? ' warn' : ' muted'}`}>
          <small>{s.unreadCard}</small>
          <strong><CountUp value={unread} /></strong>
        </Link>
        <Link href="/tutor/schedule" className={`tutor-kpi${missingNotes.length ? ' warn' : ' muted'}`}>
          <small>{s.missingNotesCard}</small>
          <strong><CountUp value={missingNotes.length} /></strong>
        </Link>
      </div>

      <section className={`tutor-hero${next && now >= nextStart && now <= nextEnd ? ' is-live' : ''}`}>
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
            <CountdownTrack start={nextStart} end={nextEnd} now={now} />
            <div className="tutor-actions">
              {next.join_url ? (
                <ExternalLink className="btn primary" href={next.join_url}><Video size={16} aria-hidden /> {s.join}</ExternalLink>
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
