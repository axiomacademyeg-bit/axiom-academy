import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { CalendarClock, Check, Clock, Globe, LogOut, Paperclip, RefreshCw, Video } from 'lucide-react'
import { downloadTutorFile, supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { navigate, usePath } from '../../lib/router'
import Guard from '../Guard'
import LateNote from '../LateNote'
import SupportChat from '../support/SupportChat'
import { LogoMark } from '../Shell'
import { useI18n } from '../i18n'
import { TUTOR_STRINGS } from './strings'
import '../admin/crm.css'
import '../student/student.css'
import '../student/planner.css'
import '../axiom.css'
import '../student/axiom-student.css'
import './tutor.css'

type State = keyof typeof TUTOR_STRINGS.en.state
type Material = { id: string; name: string; size: number; attached: boolean }
type Item = {
  id: string; code: string | null; state: State; student: string; subject: string | null; course_code: string | null
  at: string; duration: number; note: string | null; revision: number | null; respond_by: string | null
  by_student: boolean; can_suggest: boolean; join_url: string | null; files: Material[]
}
type Tab = 'needs' | 'upcoming' | 'past'
const openChat = () => new URLSearchParams(window.location.search).has('open')
const TAB_OF: Record<State, Tab> = { respond: 'needs', suggest: 'needs', waiting_student: 'upcoming', waiting_admin: 'upcoming', with_admin: 'upcoming', confirmed: 'upcoming', expired: 'past', past: 'past', cancelled: 'past' }

const useT = () => { const i = useI18n(); return { ...i, s: TUTOR_STRINGS[i.lang], locale: i.lang === 'ar' ? 'ar-EG' : 'en-GB' } }

async function call<T>(body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke('tutor', { body })
  if (!error) return { data: data as T, error: null }
  const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
  return { data: null, error: detail?.error ?? 'generic' }
}

export default function TutorApp() {
  const { lang } = useT()
  const path = usePath()
  return (
    <div className="crm student tutor" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
      {path === '/tutor/enter' ? <Enter /> : <Guard roles={['tutor']}><Dashboard /></Guard>}
    </div>
  )
}

/** The WhatsApp link lands here. It is spent on a tap, never on load, so a link preview can't use it up. */
function Enter() {
  const { s, toggle } = useT()
  const { session, profile, refreshProfile } = useAuth()
  const [token] = useState(() => window.location.hash.slice(1))
  const [status, setStatus] = useState<'idle' | 'busy' | 'bad'>(token ? 'idle' : 'bad')
  const mine = profile?.role === 'tutor'
  useEffect(() => { if (mine) navigate('/tutor') }, [mine])

  const enter = async () => {
    setStatus('busy')
    const { data } = await call<{ token_hash: string }>({ action: 'enter', token })
    if (!data?.token_hash) return setStatus('bad')
    const { error } = await supabase.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' })
    if (error) return setStatus('bad')
    await refreshProfile()
    navigate('/tutor')
  }
  return (
    <main className="tutor-enter">
      <button className="btn sm tutor-lang" onClick={toggle}><Globe size={15} aria-hidden /> {s.lang}</button>
      <LogoMark size={56} />
      {status === 'bad' ? (
        <>
          <h1>{s.badTitle}</h1><p>{s.badBody}</p>
          <a className="btn primary lg" href="https://wa.me/201100359496?text=dashboard" target="_blank" rel="noreferrer">{s.badBtn}</a>
        </>
      ) : (
        <>
          <h1>{s.enterTitle}</h1><p>{s.enterBody}</p>
          {session && !mine && <p className="hint">{s.enterSwitch}</p>}
          <button className="btn primary lg" disabled={status === 'busy'} onClick={enter}>{status === 'busy' ? s.entering : s.enterBtn}</button>
        </>
      )}
    </main>
  )
}

function Dashboard() {
  const { s, toggle, locale } = useT()
  const { profile, signOut } = useAuth()
  const [items, setItems] = useState<Item[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<Tab | null>(null)
  const [chat, setChat] = useState(openChat)
  const [unread, setUnread] = useState(0)
  const jumped = useRef(false)
  // The WhatsApp alert brings the tutor here for a question: open the questions once when there is one.
  const onUnread = useCallback((n: number) => { setUnread(n); if (!jumped.current) { jumped.current = true; if (n) setChat(true) } }, [])
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const { data } = await call<{ sessions: Item[] }>({ action: 'list' })
    if (data) setItems(data.sessions)
    setFailed(!data)
  }, [])
  // Live enough without a socket: every minute while open, and at once when the tutor comes back to the tab.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void load() }
    const first = setTimeout(tick, 0), id = setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearTimeout(first); clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [load])

  const lists: Record<Tab, Item[]> = { needs: [], upcoming: [], past: [] }
  for (const x of items ?? []) lists[TAB_OF[x.state]].push(x)
  lists.past.reverse()
  const tab = picked ?? (lists.needs.length ? 'needs' : 'upcoming')
  const waiting = lists.needs.length + unread
  useEffect(() => { document.title = `${waiting ? `(${waiting}) ` : ''}${s.title}` }, [waiting, s.title])

  return (
    <div className="tutor-shell">
      <header className="tutor-bar">
        <LogoMark size={32} />
        <div className="grow"><small>{s.eyebrow}</small><b className="truncate" dir="auto">{profile?.full_name}</b></div>
        <button className="btn sm" onClick={toggle}><Globe size={15} aria-hidden /> {s.lang}</button>
        <button className="icon" onClick={signOut} aria-label={s.signOut} title={s.signOut}><LogOut size={17} className="flip" /></button>
      </header>
      <main className="tutor-main">
        <div className="page-head">
          <div><h1>{s.title}</h1><p>{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })} · {s.yourTime}</p></div>
          <button className="icon" onClick={() => void load()} aria-label={s.refresh} title={s.refresh}><RefreshCw size={17} /></button>
        </div>
        <div className="toolbar">
          <div className="ledger-tabs" role="tablist">
            {(['needs', 'upcoming', 'past'] as const).map((k) => (
              <button key={k} role="tab" aria-selected={!chat && tab === k} className={!chat && tab === k ? 'on' : ''} onClick={() => { setPicked(k); setChat(false) }}>{s[k]}<b>{lists[k].length}</b></button>
            ))}
            <button role="tab" aria-selected={chat} className={chat ? 'on' : ''} onClick={() => setChat(true)}>{s.questions}<b>{unread}</b></button>
          </div>
        </div>
        <div hidden={!chat}><SupportChat role="tutor" onUnread={onUnread} /></div>
        {!chat && <>
        {notice && <p className={`tutor-notice ${notice.ok ? '' : 'bad'}`} role="status">{notice.text}</p>}
        {failed && <p className="tutor-notice bad" role="alert">{s.loadError} <button className="btn sm" onClick={() => void load()}>{s.retry}</button></p>}
        {items === null ? (!failed && <p className="tutor-empty">{s.loading}</p>)
          : lists[tab].length === 0 ? <p className="tutor-empty">{tab === 'needs' ? s.emptyNeeds : tab === 'upcoming' ? s.emptyUpcoming : s.emptyPast}</p>
            : lists[tab].map((x) => <SessionItem key={`${x.id}:${x.revision}:${x.state}`} item={x} onDone={async (n) => { setNotice(n); await load() }} />)}
        </>}
      </main>
    </div>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function SessionItem({ item: x, onDone }: { item: Item; onDone: (n: { ok: boolean; text: string }) => Promise<void> }) {
  const { s, locale } = useT()
  const start = new Date(x.at), end = new Date(start.getTime() + x.duration * 60000)
  const [mode, setMode] = useState<'idle' | 'suggest' | 'decline' | 'change'>(x.state === 'suggest' ? 'suggest' : 'idle')
  const [date, setDate] = useState(() => localDay(start))
  const [time, setTime] = useState(() => `${pad(start.getHours())}:${pad(start.getMinutes())}`)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [fileError, setFileError] = useState(false)
  const [all, setAll] = useState(false)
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
  const suggest = (e: FormEvent) => { e.preventDefault(); if (chosen) void send({ action: 'respond', decision: 'propose', revision: x.revision, at: chosen.toISOString() }, s.ok.propose) }
  const files = all ? x.files : x.files.slice(0, 6)
  const actionable = x.state === 'respond' || x.state === 'suggest'

  return (
    <article className={`tutor-item is-${x.state}`}>
      <div className="entry-date" aria-hidden>
        <span>{start.toLocaleDateString(locale, { weekday: 'short' })}</span><b>{start.toLocaleDateString(locale, { day: 'numeric' })}</b><span>{start.toLocaleDateString(locale, { month: 'short' })}</span>
      </div>
      <div className="tutor-body">
        <div className="tutor-top"><span className={`tutor-state s-${x.state}`}>{s.state[x.state]}</span>{x.code && <small dir="ltr">{x.code}</small>}</div>
        <h2 dir="auto">{x.subject ?? '—'}{x.course_code && <small dir="ltr"> {x.course_code}</small>}</h2>
        <p className="tutor-when"><CalendarClock size={16} aria-hidden /> <time dateTime={x.at}>{start.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}, {t(start)} – {t(end)}</time> · {x.duration} {s.min} · {s.with} <bdi>{x.student}</bdi></p>
        {x.respond_by && <p className="tutor-deadline"><Clock size={15} aria-hidden /> {s.respondBy} {new Date(x.respond_by).toLocaleString(locale, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</p>}
        {s.hint[x.state] && <p className="hint">{s.hint[x.state]}</p>}
        {x.state === 'respond' && x.by_student && <p className="hint">{s.studentProposed}</p>}
        {actionable && mode !== 'suggest' && <LateNote at={start} minutes={x.duration} />}

        {x.note && <div className="tutor-section"><h3>{s.asks}</h3><p dir="auto" className="tutor-text">{x.note}</p></div>}
        {!['past', 'cancelled', 'expired'].includes(x.state) && (
          <div className="tutor-section">
            <h3>{s.materials} ({x.files.length})</h3>
            {x.files.length === 0 ? <p className="hint">{s.noMaterials}</p> : (
              <ul className="paper-tags">
                {files.map((f) => (
                  <li key={f.id}><button onClick={() => { setFileError(false); downloadTutorFile(x.id, f).catch(() => setFileError(true)) }}>
                    <Paperclip size={14} aria-hidden /><span className="truncate" dir="auto">{f.name}</span>{f.attached && <em className="tag-tutor">{s.forSession}</em>}
                  </button></li>
                ))}
              </ul>
            )}
            {!all && x.files.length > files.length && <button className="ink-link" onClick={() => setAll(true)}>{s.more} ({x.files.length})</button>}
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
            {x.join_url ? <a className="btn primary" href={x.join_url} target="_blank" rel="noreferrer"><Video size={16} aria-hidden /> {s.join}</a> : <span className="hint">{s.joinSoon}</span>}
            <button className="ink-link" onClick={() => setMode('change')}>{s.changeConfirmed}</button>
          </div>
        )}
        {x.state === 'confirmed' && mode === 'change' && (
          <form className="tutor-form" onSubmit={(e) => { e.preventDefault(); void send({ action: 'request_change', text }, s.ok.change).then(() => { if (alive.current) { setMode('idle'); setText('') } }) }}>
            <label className="f"><span>{s.changeHint}</span><textarea rows={3} dir="auto" required maxLength={300} placeholder={s.changePlaceholder} value={text} onChange={(e) => setText(e.target.value)} /></label>
            <div className="tutor-actions"><button className="btn primary" disabled={busy || !text.trim()}>{s.sendRequest}</button><button type="button" className="ink-link" onClick={() => setMode('idle')}>{s.back}</button></div>
          </form>
        )}
      </div>
    </article>
  )
}
