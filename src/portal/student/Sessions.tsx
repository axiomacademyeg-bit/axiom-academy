import SessionCoordination from '../SessionCoordination'
import { showNotes } from '../notes'
import { PosterPlay, WatchRecording } from './RecordingPlayer'
import SessionJourney from '../SessionJourney'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, BookOpen, CalendarPlus, FileText, MessageCircleQuestion, Paperclip, Pencil, Play, PlayCircle, Sparkles, Star, Upload, Video } from 'lucide-react'
import { supabase, filesOfSession, ALLOWED_TYPES, downloadMaterial } from '../../lib/supabase'
import { Link } from '../../lib/router'
import type { Session } from '../../lib/database.types'
import { Empty } from '../admin/ui'
import GroupInvite from './GroupInvite'
import GroupPayment from './GroupPayment'
import { deviceTimeZone } from '../../lib/time'
import LateNote from '../LateNote'
import Stamp from './Stamp'
import { sizeLabel, useStudent, useT } from './data'

const ACCEPT = Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',')
type Tab = 'upcoming' | 'requests' | 'past'

export default function Sessions() {
  const { s } = useT()
  const { data } = useStudent()
  const [now] = useState(() => Date.now())
  const ended = (x: Session) => new Date(x.starts_at).getTime() + x.duration * 60000 < now

  const lists: Record<Tab, Session[]> = {
    upcoming: data.sessions.filter((x) => x.status === 'scheduled' && !ended(x)),
    requests: data.sessions.filter((x) => x.status === 'requested' && !ended(x)),
    past: data.sessions.filter((x) => ended(x) || x.status === 'completed' || x.status === 'cancelled' || x.status === 'no_show').reverse(),
  }
  // Until the student picks a tab, open the one that has something (decided after data loads, not before).
  const [picked, setTab] = useState<Tab | null>(null)
  const tab: Tab = picked ?? (lists.upcoming.length ? 'upcoming' : lists.requests.length ? 'requests' : 'past')

  return (
    <>
      <div className="page-head">
        <div><h1>{s.sessions}</h1></div>
        <Link href="/dashboard/book" className="btn primary"><CalendarPlus size={16} /> {s.book}</Link>
      </div>
      <div className="toolbar">
        <div className="ledger-tabs" role="tablist">
          {(['past', 'requests', 'upcoming'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {s[k]}<b>{lists[k].length}</b>
            </button>
          ))}
        </div>
      </div>
      {lists[tab].length === 0 ? <section className="entry-empty"><Empty>{s.noSessions}</Empty></section> : (
        <div className="planner">
          {lists[tab].map((x) => tab === 'past' && x.status === 'completed' ? <PastSessionCard key={x.id} session={x} /> : <SessionCard key={x.id} session={x} past={tab === 'past'} />)}
        </div>
      )}
    </>
  )
}

function SessionCard({ session: x, past }: { session: Session; past: boolean }) {
  const { s, lang, fmtDate } = useT()
  const { me, data, waiting, reload, uploadAll } = useStudent()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const input = useRef<HTMLInputElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [now] = useState(() => Date.now())

  const start = new Date(x.starts_at)
  const subject = data.subjects.find((sub) => sub.id === x.subject_id)
  const files = filesOfSession(data.files, data.links, x.id)
  const owner = x.student_id === me.id
  const canCancel = owner && !past && (x.status === 'requested' || (x.status === 'scheduled' && start.getTime() - now > 24 * 3600000))
  const lateScheduled = !past && x.status === 'scheduled' && !canCancel

  const cancel = async () => {
    setBusy(true)
    const { error } = await supabase.from('sessions').update({ status: 'cancelled' }).eq('id', x.id)
    setMsg(error ? (error.message.includes('late_cancel') ? s.lateCancel : s.errGeneric) : null)
    setBusy(false); setConfirming(false)
    reload()
  }

  const add = async (list: FileList | null) => {
    if (!list?.length || !x.subject_id) return
    setBusy(true)
    const failed = await uploadAll(Array.from(list), x.subject_id, x.id)
    setMsg(failed.length ? `${s.errFile}: ${failed.map((f) => f.name).join(', ')}` : null)
    setBusy(false)
    if (input.current) input.current.value = ''
  }

  const end = new Date(start.getTime() + x.duration * 60000)
  const t = (d: Date) => d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })

  return (
    <article className={`entry st-${x.status}`}>
      <div className="entry-date" aria-hidden>
        <span>{start.toLocaleDateString(locale, { weekday: 'short' })}</span>
        <b>{start.getDate()}</b>
        <span>{start.toLocaleDateString(locale, { month: 'short' })}</span>
      </div>

      <div className="entry-main">
        {!past && owner && <SessionCoordination key={waiting.find((w) => w.session_id === x.id)?.revision ?? 0} id={x.id} state={x.schedule_state} minutes={x.duration} onChanged={reload} />}
        {!past && owner && <SessionJourney session={x} onChanged={reload} />}
        {!past && !owner && x.is_group && <GroupPayment sessionId={x.id} meId={me.id} />}
        <div className="entry-time">{t(start)} — {t(end)} · {x.duration} {s.minutesShort}</div>
        <h3 dir="auto">{subject?.title ?? '—'}{x.is_group && <small className="muted"> · {s.groupBadge} {x.student_count ?? 1}/{x.group_size}</small>}</h3>
        {x.is_group && owner && x.invite_code && !past && <GroupInvite code={x.invite_code} subject={subject?.title ?? ''} start={start} />}

        {x.request_note && <p className="entry-note" dir="auto">“{x.request_note}”</p>}
        {past && showNotes(x.notes) && <p className="entry-note tutor" dir="auto"><b>{s.notesFrom}</b> {showNotes(x.notes)}</p>}

        {files.length > 0 && (
          <ul className="paper-tags">
            {files.map((f) => (
              <li key={f.id}>
                <button onClick={() => downloadMaterial(f)} title={s.download}>
                  <Paperclip size={14} aria-hidden /><span className="truncate" dir="auto">{f.original_name}</span>{f.from_tutor && <em className="tag-tutor">{s.fromTutor}</em>}<small>{sizeLabel(f.size)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="entry-actions">
          {x.status === 'scheduled' && x.admin_approval_status === 'APPROVED' && x.schedule_state === 'confirmed' && !past && (
            (x.links_dispatched_at || start.getTime() - now <= 5 * 60000) && (x.student_join_url ?? x.zoom_link) ? (
              <>
                <a className="ink-btn solid" href={(x.student_join_url ?? x.zoom_link)!} target="_blank" rel="noreferrer"><Video size={15} /> {s.join}</a>
                {x.zoom_meeting_id && <small className="muted">{s.meetingId} {x.zoom_meeting_id}{x.zoom_passcode && <> · {s.passcode} {x.zoom_passcode}</>}</small>}
              </>
            ) : (
              <small className="muted">{s.joinTMinus5}</small>
            )
          )}
          {past && x.tutor_id && x.status !== 'cancelled' && x.status !== 'no_show' && <Link href="/dashboard/ask" className="ink-link"><MessageCircleQuestion size={14} /> {s.ask}</Link>}
          {past && x.recording_drive_id && <WatchRecording sessionId={x.id} label={s.recording} />}
          {past && !x.recording_drive_id && x.recording_url && ((x.replacement_links ?? 0) > 0 ? <RecordingParts sessionId={x.id} label={s.recording} part={s.part} /> : <a className="ink-btn" href={x.recording_url} target="_blank" rel="noreferrer"><PlayCircle size={15} /> {s.recording}</a>)}
          {past && x.recording_url && x.recording_ready_at && <small className="muted">{s.recordingUntil} {fmtDate(new Date(Date.parse(x.recording_ready_at) + 48 * 3600e3).toISOString())}</small>}
          {!past && x.subject_id && (
            <>
              <button className="ink-link" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} /> {s.addFiles}</button>
              <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => add(e.target.files)} />
            </>
          )}
          {owner && x.status === 'requested' && !past && !editing && <button className="ink-link" onClick={() => setEditing(true)}><Pencil size={14} /> {s.editRequest}</button>}
          {canCancel && !confirming && <button className="ink-link danger" onClick={() => setConfirming(true)}>{s.cancel}</button>}
          {confirming && (
            <span className="confirm-inline">
              {s.cancelConfirm}
              <button className="ink-btn danger" disabled={busy} onClick={cancel}>{s.yesCancel}</button>
              <button className="ink-link" onClick={() => setConfirming(false)}>{s.keep}</button>
            </span>
          )}
          {lateScheduled && <small className="muted">{s.lateCancel}</small>}
        </div>
        {editing && <EditRequest session={x} onDone={() => { setEditing(false); reload() }} />}
        {msg && <p className="hint red" role="alert">{msg}</p>}
        {past && !x.recording_url && !x.notes && x.status === 'completed' && <p className="hint">{fmtDate(x.starts_at)}</p>}
      </div>

      <Stamp value={x.status} />
    </article>
  )
}

/** A finished session: what was said, the files (tutor's and lecture), the recording as a video card, a recap and "ask your tutor". */
function PastSessionCard({ session: x }: { session: Session }) {
  const { s, lang, fmtDate } = useT()
  const { data } = useStudent()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const start = new Date(x.starts_at)
  const subject = data.subjects.find((sub) => sub.id === x.subject_id)
  const files = filesOfSession(data.files, data.links, x.id)
  const fromTutor = files.filter((f) => f.from_tutor)
  const lectures = files.filter((f) => !f.from_tutor)
  const note = showNotes(x.notes)
  const recap = x.study_summary?.summary?.trim()
  const topics = x.study_summary?.topics ?? []
  const hasRecording = Boolean(x.recording_drive_id || x.recording_url)
  const fileList = (list: typeof files) => list.length ? (
    <ul className="pc-list">
      {list.map((f) => <li key={f.id}><button onClick={() => downloadMaterial(f)} title={s.download}><Paperclip size={14} aria-hidden /><span className="truncate" dir="auto">{f.original_name}</span><small>{sizeLabel(f.size)}</small></button></li>)}
    </ul>
  ) : null
  return (
    <article className="pc">
      <header className="pc-head">
        <time className="pc-date" aria-hidden><b>{start.getDate()}</b><span>{start.toLocaleDateString(locale, { month: 'short' })}</span></time>
        <div className="pc-title">
          <h3 dir="auto">{subject?.title ?? '—'}</h3>
          <span>{start.toLocaleDateString(locale, { weekday: 'long' })} · {start.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })} · {x.duration} {s.minutesShort}</span>
        </div>
        <Stamp value={x.status} />
      </header>

      {(recap || topics.length > 0) && (
        <div className="pc-recap">
          <span className="pc-label"><Sparkles size={14} aria-hidden /> {s.coveredTitle}</span>
          {recap && <p dir="auto">{recap}</p>}
          {topics.length > 0 && <p className="pc-topics" dir="auto">{topics.join('  ·  ')}</p>}
        </div>
      )}

      <div className="pc-body">
        <div className={`pc-video${hasRecording ? '' : ' none'}`}>
          {x.recording_drive_id ? <PosterPlay sessionId={x.id} label={s.watch} />
            : x.recording_url && !((x.replacement_links ?? 0) > 0) ? <a className="pc-poster play" href={x.recording_url} target="_blank" rel="noreferrer" aria-label={s.watch}><span className="pc-play"><Play size={34} fill="currentColor" /></span></a>
            : <div className="pc-poster" aria-hidden>{hasRecording ? <PlayCircle size={56} strokeWidth={1.25} /> : <Video size={34} strokeWidth={1.25} />}</div>}
          <div className="pc-video-bar">
            <span className="pc-label"><Video size={14} aria-hidden /> {s.recording}</span>
            {hasRecording ? (
              <>
                {!x.recording_drive_id && (x.replacement_links ?? 0) > 0 && <RecordingParts sessionId={x.id} label={s.watch} part={s.part} />}
                {x.recording_url && x.recording_ready_at && <small className="muted">{s.recordingUntil} {fmtDate(new Date(Date.parse(x.recording_ready_at) + 48 * 3600e3).toISOString())}</small>}
              </>
            ) : <small className="muted">{s.noneYet}</small>}
          </div>
        </div>

        <div className="pc-files">
          <section>
            <h4><FileText size={14} aria-hidden /> {s.notesFromTutor}</h4>
            {note && <p dir="auto">{note}</p>}
            {fileList(fromTutor)}
            {!note && fromTutor.length === 0 && <small className="muted">{s.noneYet}</small>}
          </section>
          <section>
            <h4><BookOpen size={14} aria-hidden /> {s.lectureNotes}</h4>
            {fileList(lectures)}
            {lectures.length === 0 && <small className="muted">{s.noneYet}</small>}
          </section>
        </div>
      </div>

      {x.tutor_id && <RateClass sessionId={x.id} />}
      {x.tutor_id && <Link href="/dashboard/ask" className="pc-ask"><MessageCircleQuestion size={20} aria-hidden /><span><b>{s.ask}</b><small>{s.askHint}</small></span><ArrowRight size={18} className="flip" aria-hidden /></Link>}
      {x.tutor_id && x.status !== 'cancelled' && x.status !== 'no_show' && <Link href={`/dashboard/book?${x.subject_id ? `subject=${x.subject_id}&` : ''}again=${x.id}`} className="pc-ask"><CalendarPlus size={20} aria-hidden /><span><b>{s.bookAgain}</b><small>{s.bookAgainHint}</small></span><ArrowRight size={18} className="flip" aria-hidden /></Link>}
    </article>
  )
}

/** Scenario 45: 1–5 stars and an optional comment for a finished class (a low rating reaches the admin). */
function RateClass({ sessionId }: { sessionId: string }) {
  const { s } = useT()
  const { me } = useStudent()
  const [stars, setStars] = useState(0)
  const [saved, setSaved] = useState<{ stars: number; comment: string } | null>(null)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let live = true
    void supabase.from('session_ratings').select('stars, comment').eq('session_id', sessionId).eq('student_id', me.id).maybeSingle().then(({ data }) => {
      if (!live || !data) return
      setStars(data.stars); setComment(data.comment ?? ''); setSaved({ stars: data.stars, comment: data.comment ?? '' })
    })
    return () => { live = false }
  }, [sessionId, me.id])
  const save = async (n: number, text: string) => {
    setBusy(true); setErr(false)
    const row = { stars: n, comment: text.trim() || null }
    const { error } = saved
      ? await supabase.from('session_ratings').update(row).eq('session_id', sessionId).eq('student_id', me.id)
      : await supabase.from('session_ratings').insert({ session_id: sessionId, student_id: me.id, ...row })
    setBusy(false)
    if (error) return setErr(true)
    setSaved({ stars: n, comment: text.trim() })
  }
  const changed = !saved || saved.stars !== stars || saved.comment !== comment.trim()
  return (
    <section className="pc-rate" aria-label={s.rateTitle}>
      <span className="pc-label"><Star size={14} aria-hidden /> {s.rateTitle}</span>
      <div className="pc-stars" role="radiogroup" aria-label={s.rateTitle}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} / 5`} className={n <= stars ? 'on' : ''} disabled={busy}
            onClick={() => { setStars(n); if (!saved && n >= 4 && !comment.trim()) void save(n, '') }}>
            <Star size={22} fill={n <= stars ? 'currentColor' : 'none'} aria-hidden />
          </button>
        ))}
      </div>
      {stars > 0 && (
        <div className="pc-rate-more">
          <textarea rows={2} maxLength={1000} dir="auto" placeholder={stars <= 2 ? s.rateWhat : s.rateComment} value={comment} onChange={(e) => setComment(e.target.value)} />
          {changed ? <button type="button" className="ink-btn" disabled={busy} onClick={() => void save(stars, comment)}>{s.rateSave}</button> : <small className="muted">{s.rateThanks}</small>}
          {err && <small className="hint red" role="alert">{s.errGeneric}</small>}
        </div>
      )}
    </section>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')
const LENGTHS = [30, 45, 60, 90, 120, 180]

/** Edit a request that is still waiting for approval: date, time, length, subject and note. */
function EditRequest({ session: x, onDone }: { session: Session; onDone: () => void }) {
  const { s } = useT()
  const { data } = useStudent()
  const start = new Date(x.starts_at)
  const [date, setDate] = useState(`${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`)
  const [time, setTime] = useState(`${pad(start.getHours())}:${pad(start.getMinutes())}`)
  const [minutes, setMinutes] = useState(x.duration)
  const [subjectId, setSubjectId] = useState(x.subject_id ?? '')
  const [note, setNote] = useState(x.request_note ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const lengths = LENGTHS.includes(x.duration) ? LENGTHS : [...LENGTHS, x.duration].sort((a, b) => a - b)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const at = new Date(`${date}T${time}`)               // the student's own device time
    if (!(at.getTime() > Date.now())) return setErr(s.errSoon)
    setBusy(true); setErr(null)
    const { error } = await supabase.from('sessions').update({
      starts_at: at.toISOString(), duration: minutes, subject_id: subjectId || null,
      request_note: note.trim() || null, student_timezone: deviceTimeZone(),
    }).eq('id', x.id)
    setBusy(false)
    if (error) return setErr(error.message.includes('in_past') ? s.errSoon : s.errGeneric)
    void supabase.functions.invoke('request-edited', { body: { session_id: x.id } })   // tells the admin (and the tutor, if attached)
    onDone()
  }

  return (
    <form className="edit-request" onSubmit={save}>
      <div className="form-grid">
        <label className="f"><span>{s.date}</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
        <label className="f"><span>{s.time}</span><input type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} required /></label>
        <label className="f"><span>{s.duration}</span>
          <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {lengths.map((m) => <option key={m} value={m}>{m < 60 ? `${m} ${s.minutesShort}` : `${m / 60} ${s.hoursShort}`}</option>)}
          </select>
        </label>
        <label className="f"><span>{s.subject}</span>
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            {!subjectId && <option value="">—</option>}
            {data.subjects.map((sub) => <option key={sub.id} value={sub.id}>{sub.title}</option>)}
          </select>
        </label>
        <label className="f full"><span>{s.note}</span><textarea rows={3} dir="auto" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <LateNote at={new Date(`${date}T${time}`)} minutes={minutes} />
      {err && <p className="hint red" role="alert">{err}</p>}
      <div className="entry-actions">
        <button className="ink-btn solid" disabled={busy}>{busy ? s.saving : s.save}</button>
        <button type="button" className="ink-link" onClick={onDone}>{s.keep}</button>
      </div>
    </form>
  )
}

/** A booking that moved to new Zoom links has one recording per meeting: shown in order. */
function RecordingParts({ sessionId, label, part }: { sessionId: string; label: string; part: string }) {
  const [parts, setParts] = useState<string[]>([])
  useEffect(() => {
    let live = true
    void supabase.from('session_meetings').select('part, recording_url').eq('session_id', sessionId).not('recording_url', 'is', null).order('part')
      .then(({ data }) => { if (live) setParts((data ?? []).map((m) => m.recording_url!)) })
    return () => { live = false }
  }, [sessionId])
  return <>{parts.map((url, i) => <a key={url} className="ink-btn" href={url} target="_blank" rel="noreferrer"><PlayCircle size={15} /> {parts.length > 1 ? `${label} · ${part} ${i + 1}` : label}</a>)}</>
}
