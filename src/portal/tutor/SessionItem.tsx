import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CalendarClock, Check, Clock, Paperclip, Users, Video } from 'lucide-react'
import { downloadTutorFile } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import { Link } from '../../lib/router'
import LateNote from '../LateNote'
import { call, localDay, pad, useT, type Item, type Notice } from './api'

type Props = {
  item: Item
  standalone?: boolean
  materialsAction?: ReactNode
  materialsHint?: string
  onDone: (n: Notice) => Promise<void>
}

export default function SessionItem({ item: x, standalone = false, materialsAction, materialsHint, onDone }: Props) {
  const { s, locale } = useT()
  const start = new Date(x.at), end = new Date(start.getTime() + x.duration * 60000)
  const [mode, setMode] = useState<'idle' | 'suggest' | 'decline' | 'change' | 'cancel'>(x.state === 'suggest' ? 'suggest' : 'idle')
  const [date, setDate] = useState(() => localDay(start))
  const [time, setTime] = useState(() => `${pad(start.getHours())}:${pad(start.getMinutes())}`)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [fileError, setFileError] = useState(false)
  const [all, setAll] = useState(false)
  const [now] = useState(() => Date.now())
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const chosen = date && time ? new Date(`${date}T${time}`) : null
  const t = (d: Date) => d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })

  const send = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true)
    const { error } = await call({ session_id: x.id, ...body })
    const known = s.err as Record<string, string>
    await onDone(error ? { ok: false, text: known[error] ?? (/stale|wrong_party|declined/.test(error) ? s.err.stale : s.err.generic) } : { ok: true, text: ok })
    if (alive.current) setBusy(false)
  }
  const suggest = (e: FormEvent) => {
    e.preventDefault()
    if (chosen) void send({ action: 'respond', decision: 'propose', revision: x.revision, at: chosen.toISOString() }, s.ok.propose)
  }
  // Files for this session first; the rest of the student's library for the course sits behind a button.
  const thisSession = x.files.filter((f) => f.attached)
  const earlier = x.files.filter((f) => !f.attached)
  const files = all ? x.files : thisSession
  const head = thisSession.length
  const attendees = x.attendees && x.attendees.length ? x.attendees : [x.student]
  const actionable = x.state === 'respond' || x.state === 'suggest'

  return (
    <article className={`tutor-item is-${x.state}${standalone ? ' standalone' : ''}`}>
      {!standalone && (
        <div className="entry-date" aria-hidden>
          <span>{start.toLocaleDateString(locale, { weekday: 'short' })}</span>
          <b>{start.toLocaleDateString(locale, { day: 'numeric' })}</b>
          <span>{start.toLocaleDateString(locale, { month: 'short' })}</span>
        </div>
      )}
      <div className="tutor-body">
        <div className="tutor-top">
          <span className={`tutor-state s-${x.state}`}>{s.state[x.state]}</span>
          {x.code && <small dir="ltr">{x.code}</small>}
        </div>
        <h2 dir="auto">
          {standalone ? (
            <>{x.subject ?? '—'}{x.course_code && <small dir="ltr"> {x.course_code}</small>}</>
          ) : (
            <Link href={`/tutor/sessions/${x.id}`}>{x.subject ?? '—'}{x.course_code && <small dir="ltr"> {x.course_code}</small>}</Link>
          )}
        </h2>
        <p className="tutor-when">
          <CalendarClock size={16} aria-hidden />{' '}
          <time dateTime={x.at}>{start.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}, {t(start)} – {t(end)}</time>
          {' '}· {x.duration} {s.min} · {s.with} <bdi>{x.is_group ? s.studentsN.replace('{n}', String(attendees.length)) : x.student}</bdi>
        </p>
        <p className="tutor-who">
          <Users size={15} aria-hidden /> {x.is_group ? <><b>{s.groupClass}</b> · {attendees.length < 2 && x.seats ? `${attendees.length}/${x.seats} · ` : ''}</> : <b>{s.oneStudent}</b>}
          {x.is_group && <bdi>{attendees.join(', ')}</bdi>}
        </p>
        {x.respond_by && (
          <p className="tutor-deadline">
            <Clock size={15} aria-hidden /> {s.respondBy} {new Date(x.respond_by).toLocaleString(locale, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
          </p>
        )}
        {s.hint[x.state] && <p className="hint">{s.hint[x.state]}</p>}
        {x.state === 'respond' && x.by_student && <p className="hint">{s.studentProposed}</p>}
        {actionable && mode !== 'suggest' && <LateNote at={start} minutes={x.duration} />}

        {x.note && <div className="tutor-section"><h3>{s.asks}</h3><p dir="auto" className="tutor-text">{x.note}</p></div>}
        {(!['past', 'cancelled', 'expired'].includes(x.state) || standalone) && (
          <div className="tutor-section">
            <div className="tutor-card-head">
              <h3>{s.materials} ({head})</h3>
              {materialsAction}
            </div>
            {materialsHint && <p className="hint">{materialsHint}</p>}
            {head === 0 && !all ? <p className="hint">{s.noMaterials}</p> : (
              <ul className="paper-tags">
                {files.map((f) => (
                  <li key={f.id}>
                    <button onClick={() => { setFileError(false); downloadTutorFile(x.id, f).catch(() => setFileError(true)) }}>
                      <Paperclip size={14} aria-hidden />
                      <span className="truncate" dir="auto">{f.name}</span>
                      {f.from_tutor ? <em className="tag-tutor">{s.fromTutorTag}</em> : f.attached ? <em className="tag-tutor">{s.forSession}</em> : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!all && earlier.length > 0 && <button className="ink-link" onClick={() => setAll(true)}>{s.earlierFiles.replace('{n}', String(earlier.length))}</button>}
            {all && earlier.length > 0 && <button className="ink-link" onClick={() => setAll(false)}>{s.hideEarlier}</button>}
            {fileError && <p className="hint red" role="alert">{s.err.download}</p>}
          </div>
        )}

        {actionable && mode === 'idle' && (
          <div className="tutor-actions">
            <button className="btn primary" disabled={busy} onClick={() => send({ action: 'respond', decision: 'accept', revision: x.revision }, s.ok.accept)}><Check size={16} aria-hidden /> {s.accept}</button>
            {x.can_suggest && <button className="btn" disabled={busy} onClick={() => setMode('suggest')}>{s.suggest}</button>}
            <button className="ink-link" disabled={busy} onClick={() => setMode('decline')}>{s.decline}</button>
          </div>
        )}
        {actionable && mode === 'suggest' && (
          <form className="tutor-form" onSubmit={suggest}>
            <div className="tutor-fields">
              <label className="f"><span>{s.date}</span><input type="date" required min={localDay(new Date())} value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <label className="f"><span>{s.time}</span><input type="time" required step={300} value={time} onChange={(e) => setTime(e.target.value)} /></label>
            </div>
            <LateNote at={chosen} minutes={x.duration} />
            <div className="tutor-actions">
              <button className="btn primary" disabled={busy || !chosen || chosen.getTime() === start.getTime()}>{s.send}</button>
              {x.state === 'suggest'
                ? <button type="button" className="ink-link" disabled={busy} onClick={() => setMode('decline')}>{s.decline}</button>
                : <button type="button" className="ink-link" disabled={busy} onClick={() => setMode('idle')}>{s.back}</button>}
            </div>
          </form>
        )}
        {actionable && mode === 'decline' && (
          <div className="tutor-actions">
            <span>{s.declineAsk}</span>
            <button className="btn danger" disabled={busy} onClick={() => send({ action: 'respond', decision: 'decline', revision: x.revision }, s.ok.decline)}>{s.yesDecline}</button>
            <button className="ink-link" disabled={busy} onClick={() => setMode(x.state === 'suggest' ? 'suggest' : 'idle')}>{s.back}</button>
          </div>
        )}
        {x.state === 'confirmed' && mode === 'idle' && (
          <div className="tutor-actions">
            {x.join_url ? <ExternalLink className="btn primary" href={x.join_url}><Video size={16} aria-hidden /> {s.join}</ExternalLink> : <span className="hint">{s.joinSoon}</span>}
            <button className="ink-link" onClick={() => setMode('change')}>{s.changeConfirmed}</button>
            {x.replacing ? <span className="hint">{s.replacingNote}</span> : !x.id.startsWith('x:') && start.getTime() > now && <button className="ink-link" onClick={() => setMode('cancel')}>{s.cantAttend}</button>}
            {!standalone && <Link className="ink-link" href={`/tutor/sessions/${x.id}`}>{s.openSession}</Link>}
          </div>
        )}
        {x.state === 'confirmed' && mode === 'change' && (
          <form className="tutor-form" onSubmit={(e) => { e.preventDefault(); void send({ action: 'request_change', text }, s.ok.change).then(() => { if (alive.current) { setMode('idle'); setText('') } }) }}>
            <label className="f"><span>{s.changeHint}</span><textarea rows={3} dir="auto" required maxLength={300} placeholder={s.changePlaceholder} value={text} onChange={(e) => setText(e.target.value)} /></label>
            <div className="tutor-actions">
              <button className="btn primary" disabled={busy || !text.trim()}>{s.sendRequest}</button>
              <button type="button" className="ink-link" onClick={() => setMode('idle')}>{s.back}</button>
            </div>
          </form>
        )}
        {x.state === 'confirmed' && mode === 'cancel' && (
          <form className="tutor-form" onSubmit={(e) => { e.preventDefault(); void send({ action: 'cancel_session', reason: text }, s.ok.cantAttend).then(() => { if (alive.current) { setMode('idle'); setText('') } }) }}>
            <p className="hint">{s.cantAttendHint}</p>
            <label className="f"><span>{s.cantAttendReason}</span><textarea rows={2} dir="auto" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} /></label>
            <div className="tutor-actions">
              <button className="btn danger" disabled={busy}>{s.cantAttendConfirm}</button>
              <button type="button" className="ink-link" onClick={() => setMode('idle')}>{s.back}</button>
            </div>
          </form>
        )}
        {!standalone && !actionable && x.state !== 'confirmed' && (
          <div className="tutor-actions">
            <Link className="ink-link" href={`/tutor/sessions/${x.id}`}>{s.openSession}</Link>
          </div>
        )}
      </div>
    </article>
  )
}
