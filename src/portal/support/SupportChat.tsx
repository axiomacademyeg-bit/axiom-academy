import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, CalendarPlus, Check, Clock, FileText, Flag, Mic, Paperclip, Send, ShieldCheck, Square, Trash2, X } from 'lucide-react'
import { Link } from '../../lib/router'
import { ExternalLink, openFile } from '../../lib/native'
import { useI18n } from '../i18n'
import { ACCEPT, needsMe, prepareFile, sendMessage, support, usePoll, useRecorder, type Message, type Role, type Thread, type TutorSpeed } from './api'
import { SUPPORT_STRINGS } from './strings'
import './support.css'

type S = typeof SUPPORT_STRINGS.en
// Admin page extras: `top` renders under the title (the numbers row), `only` narrows the list (a number was clicked; the
// Needs you / All buttons are ignored while it is set), `onThreads` hands the list up for counting, `onReset` clears `only`.
type Props = { role: Role; tutors?: { id: string; name: string }[]; onUnread?: (n: number) => void; top?: ReactNode; only?: ((t: Thread) => boolean) | null; onThreads?: (t: Thread[]) => void; onReset?: () => void; needs?: boolean; onNeeds?: (on: boolean) => void }
const since = (iso: string, s: S) => { const m = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 60 ? `${m} ${s.min}` : m < 2880 ? `${Math.round(m / 60)} ${s.hour}` : `${Math.round(m / 1440)} ${s.day}` }

export default function SupportChat({ role, tutors = [], onUnread, top, only, onThreads, onReset, needs, onNeeds }: Props) {
  const { lang } = useI18n()
  const s = SUPPORT_STRINGS[lang]
  const [threads, setThreads] = useState<Thread[] | null>(null)
  const [speed, setSpeed] = useState<TutorSpeed[]>([])
  const [failed, setFailed] = useState(false)
  const [sel, setSel] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open'))
  const [ownFilter, setOwnFilter] = useState<'needs' | 'all'>('needs')
  const filter = needs === undefined ? ownFilter : needs ? 'needs' : 'all'
  const setFilter = (k: 'needs' | 'all') => { onReset?.(); if (onNeeds) onNeeds(k === 'needs'); else setOwnFilter(k) }

  const load = useCallback(async () => {
    const { data } = await support<{ threads: Thread[]; tutors?: TutorSpeed[] }>({ action: 'list' })
    setFailed(!data)
    // The team chat is the fallback: it goes last until it is used.
    if (data) { setThreads([...data.threads].sort((a, b) => Number(a.team && !a.last) - Number(b.team && !b.last))); setSpeed(data.tutors ?? []); onUnread?.(data.threads.filter((t) => t.unread || t.waiting_since).length); onThreads?.(data.threads) }
  }, [onUnread, onThreads])
  usePoll(load, 15000)

  const all = threads ?? []
  const shown = only ? all.filter((t) => only(t) || t.id === sel) : role === 'admin' && filter === 'needs' ? all.filter((t) => needsMe(t) || t.id === sel) : all
  const name = (t: Thread) => role === 'student' ? (t.team ? s.team : t.subject ?? s.tutor) : role === 'tutor' ? t.student! : t.team ? t.student ?? '—' : `${t.student ?? '—'} ↔ ${t.tutor ?? '—'}`
  const sub = (t: Thread) => role === 'student' ? (t.team ? s.teamHint : s.tutor) : t.team ? s.teamThread : t.subject
  const lastText = (t: Thread) => !t.last ? (role === 'student' ? sub(t) : '') : `${t.last.mine ? `${s.you}: ` : ''}${t.last.kind === 'voice' ? `${s.voice} ` : t.last.kind === 'need_session' ? s.needSessionMsg : ''}${t.last.body ?? ''}`
  const current = all.find((t) => t.id === sel) ?? null

  return (
    <div className="sup-page">
      <div className="page-head"><div>
        <h1>{role === 'student' ? s.title : role === 'tutor' ? s.titleTutor : s.titleAdmin}</h1>
        <p>{role === 'student' ? s.sub : role === 'tutor' ? s.subTutor : s.subAdmin}</p>
      </div></div>
      {top}
      {failed && <p className="sup-error" role="alert">{s.loadError} <button className="btn sm" onClick={() => void load()}>{s.retry}</button></p>}
      {role === 'admin' && speed.length > 0 && (
        <details className="sup-speed"><summary>{s.speed}</summary>
          <ul>{speed.map((t) => <li key={t.id}><bdi>{t.name}</bdi><span>{t.avg_min} {s.min} {s.avg} · {t.answers} {s.answers}</span></li>)}</ul>
        </details>
      )}
      <div className={`sup ${current ? 'has-sel' : ''}`}>
        <aside className="sup-list">
          {role === 'admin' && (
            <div className="sup-filter">
              {(['needs', 'all'] as const).map((k) => <button key={k} type="button" aria-pressed={!only && filter === k} onClick={() => setFilter(k)}>{k === 'needs' ? s.needsYou : s.all} <b>{k === 'needs' ? all.filter(needsMe).length : all.length}</b></button>)}
            </div>
          )}
          {threads === null && !failed && <p className="sup-empty">{s.loading}</p>}
          {threads !== null && shown.length === 0 && <p className="sup-empty">{role === 'tutor' ? s.noneTutor : role === 'admin' && filter === 'needs' ? s.noneNeeds : s.none}</p>}
          <ul>
            {shown.map((t) => (
              <li key={t.id}><button type="button" className={t.id === sel ? 'on' : ''} aria-current={t.id === sel} onClick={() => setSel(t.id)}>
                <span className="sup-row"><b><bdi>{name(t)}</bdi></b>{t.unread > 0 ? <em>{t.unread}</em> : t.held ? <em className="warn">{t.held}</em> : null}</span>
                {role !== 'student' && sub(t) && <small><bdi>{sub(t)}</bdi></small>}
                <span className="sup-last" dir="auto">{lastText(t)}</span>
                {t.waiting_since && <small className="sup-wait"><Clock size={12} aria-hidden /> {s.waiting} · {since(t.waiting_since, s)}</small>}
              </button></li>
            ))}
          </ul>
        </aside>
        <section className="sup-chat">
          {current ? <Chat key={current.id} role={role} thread={current} title={name(current)} sub={sub(current) ?? ''} s={s} tutors={tutors} onBack={() => setSel(null)} onChanged={load} onOpen={setSel} />
            : <p className="sup-empty">{s.pick}</p>}
        </section>
      </div>
    </div>
  )
}

type ChatProps = { role: Role; thread: Thread; title: string; sub: string; s: S; tutors: { id: string; name: string }[]; onBack: () => void; onChanged: () => Promise<void>; onOpen: (id: string) => void }
function Chat({ role, thread: t, title, sub, s, tutors, onBack, onChanged, onOpen }: ChatProps) {
  const { lang } = useI18n()
  const locale = lang === 'ar' ? 'ar-EG' : 'en-GB'
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [panel, setPanel] = useState<'report' | 'transfer' | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const fail = (code: string | null) => setNote({ ok: false, text: (s.err as Record<string, string>)[code ?? ''] ?? s.err.generic })
  const rec = useRecorder(setFile, fail)
  const preview = useMemo(() => file && /^(audio|image)\//.test(file.type) ? URL.createObjectURL(file) : null, [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const load = useCallback(async () => {
    const { data } = await support<{ messages: Message[] }>({ action: 'thread', thread: t.id })
    if (data) setMessages(data.messages)
  }, [t.id])
  usePoll(load, 4000)
  const count = messages?.length ?? 0
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [count])

  const act = async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true); setNote(null)
    const { data, error } = await support<{ thread?: string }>({ thread: t.id, ...body })
    if (error) fail(error); else if (ok) setNote({ ok: true, text: ok })
    await Promise.all([load(), onChanged()])
    setBusy(false)
    return error ? null : data
  }
  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    if (busy || (!text.trim() && !file)) return
    setBusy(true); setNote(null)
    const error = await sendMessage(t.id, text.trim(), file)
    if (error) fail(error)
    else { setText(''); setFile(null); await Promise.all([load(), onChanged()]) }
    setBusy(false)
  }
  const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
  const when = (iso: string) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) }
  const who = (m: Message) => m.mine ? s.you : m.from === 'team' ? s.team : m.from === 'tutor' ? (role === 'student' ? s.tutor : t.tutor ?? s.tutor) : t.student ?? ''
  const tutorWaiting = role === 'tutor' && Boolean(t.waiting_since)

  return (
    <>
      <header className="sup-head">
        <button type="button" className="icon sup-back" onClick={onBack} aria-label={s.back}><ArrowLeft size={18} className="sup-flip" /></button>
        <div><b><bdi>{title}</bdi></b><small><bdi>{sub}</bdi>{role === 'admin' ? ` · ${s.status[t.status]} · ${t.questions ?? 0} ${s.questions}` : ''}</small>
          {role === 'admin' && (t.student_id || t.tutor_id) && <span className="sup-people">
            {t.student_id && <Link href={`/admin/students?open=${t.student_id}`}>{s.openStudent}: <bdi>{t.student ?? '—'}</bdi></Link>}
            {t.tutor_id && <Link href="/admin/team">{s.openTutor}: <bdi>{t.tutor ?? '—'}</bdi></Link>}
          </span>}
        </div>
        {role !== 'admin' && !t.team && <button type="button" className="icon" onClick={() => setPanel(panel === 'report' ? null : 'report')} aria-label={s.report} title={s.report}><Flag size={16} /></button>}
        {role === 'admin' && t.waiting_since && <button type="button" className="btn sm" onClick={() => setPanel(panel === 'transfer' ? null : 'transfer')}>{s.transfer}</button>}
        {role === 'admin' && <button type="button" className="btn sm" disabled={busy} onClick={() => void act({ action: 'set_status', status: t.status === 'open' ? 'closed' : 'open' })}>{t.status === 'open' ? s.close : s.reopen}</button>}
      </header>
      {role === 'admin' && t.report_reason && <p className="sup-error" dir="auto">{t.report_reason}</p>}
      {panel === 'report' && <Report s={s} busy={busy} onCancel={() => setPanel(null)} onSend={async (reason, block) => { if (await act({ action: 'report', reason, block }, s.reported)) setPanel(null) }} />}
      {panel === 'transfer' && <Transfer s={s} busy={busy} tutors={tutors.filter((x) => x.id !== t.tutor_id)} onCancel={() => setPanel(null)} onSend={async (tutor) => { const r = await act({ action: 'transfer', tutor }, s.transferred); if (r?.thread) onOpen(r.thread) }} />}

      <div className="sup-msgs" aria-live="polite" onLoadCapture={(e) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 700) el.scrollTop = el.scrollHeight }}>
        {messages === null && <p className="sup-empty">{s.loading}</p>}
        {messages?.length === 0 && <p className="sup-empty">{role === 'student' ? s.start : s.none}</p>}
        {messages?.map((m) => (
          <article key={m.id} className={`sup-msg ${m.mine ? 'mine' : ''} ${m.status}`}>
            <small>{who(m)} · {when(m.at)}</small>
            <div className="sup-bubble">
              {['image', 'file', 'voice'].includes(m.kind) && <Attachment m={m} s={s} />}
              {m.kind === 'need_session' ? <p>{s.needSessionMsg}</p> : m.body && <p dir="auto" className={m.kind === 'voice' ? 'sup-said' : ''}>{m.body}</p>}
              {m.kind === 'need_session' && role === 'student' && <Link href="/dashboard/book" className="btn primary sm"><CalendarPlus size={15} aria-hidden /> {s.book}</Link>}
            </div>
            {m.delivered_body && <small dir="auto">{s.sentAs}: {m.delivered_body}</small>}
            {m.status !== 'delivered' && <small className="sup-status">{s[m.status]}</small>}
            {role === 'admin' && m.status === 'held' && <Review m={m} s={s} busy={busy} onDecide={(approve, edited) => act({ action: 'review', message: m.id, approve, text: edited })} />}
          </article>
        ))}
        <div ref={end} />
      </div>

      {note && <p className={note.ok ? 'sup-ok' : 'sup-error'} role="status">{note.text}</p>}
      {t.status !== 'open' ? <p className="sup-empty">{s.closed}</p> : (
        <form className="sup-form" onSubmit={send}>
          {tutorWaiting && (
            <div className="sup-quick">
              <button type="button" className="btn sm" disabled={busy} onClick={() => void act({ action: 'need_session' })}><CalendarPlus size={14} aria-hidden /> {s.needSession}</button>
              <button type="button" className="btn sm" disabled={busy} onClick={() => void act({ action: 'done' })}><Check size={14} aria-hidden /> {s.noReply}</button>
            </div>
          )}
          {file && (
            <div className="sup-file">
              {preview && file.type.startsWith('image/') ? <img src={preview} alt="" /> : preview ? <audio controls src={preview} /> : <span className="truncate" dir="auto"><Paperclip size={14} aria-hidden /> {file.name}</span>}
              <button type="button" className="icon" onClick={() => setFile(null)} aria-label={s.remove}><X size={16} /></button>
            </div>
          )}
          {rec.recording ? (
            <div className="sup-rec" role="status">
              <button type="button" className="icon" onClick={() => rec.stop(false)} aria-label={s.discard}><Trash2 size={18} /></button>
              <span><i aria-hidden /> {s.recording} <time>{clock(rec.elapsed)}</time> / 2:00</span>
              <button type="button" className="btn primary" onClick={() => rec.stop(true)}><Square size={14} fill="currentColor" aria-hidden /> {s.stop}</button>
            </div>
          ) : (
            <div className="sup-compose">
              <input ref={input} type="file" accept={ACCEPT} hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setNote(null); setFile(await prepareFile(f)) } }} />
              <button type="button" className="icon" onClick={() => input.current?.click()} disabled={busy} aria-label={s.attach} title={s.attach}><Paperclip size={18} /></button>
              <textarea rows={1} dir="auto" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} aria-label={s.placeholder}
                placeholder={role === 'student' ? s.placeholder : role === 'tutor' ? s.placeholderTutor : t.team ? s.placeholderTeam : s.placeholderAdmin}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send() } }} />
              {text.trim() || file
                ? <button className="btn primary" disabled={busy} aria-label={s.send}><Send size={16} className="sup-flip" aria-hidden /> <span>{busy ? s.checking : s.send}</span></button>
                : <button type="button" className="btn primary" disabled={busy} onClick={() => { setNote(null); void rec.start() }} aria-label={s.record} title={s.record}><Mic size={17} aria-hidden /></button>}
            </div>
          )}
          {role !== 'admin' && !t.team && <small className="sup-rule"><ShieldCheck size={13} aria-hidden /> {s.rule}</small>}
        </form>
      )}
    </>
  )
}

function Attachment({ m, s }: { m: Message; s: S }) {
  const [url, setUrl] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const get = useCallback(async () => {
    const { data } = await support<{ url: string }>({ action: 'file', message: m.id })
    if (data) setUrl(data.url); else setBad(true)
    return data?.url ?? null
  }, [m.id])
  useEffect(() => { if (m.kind === 'file') return; const id = setTimeout(() => void get(), 0); return () => clearTimeout(id) }, [get, m.kind])
  if (m.kind === 'file') return <button type="button" className="sup-doc" onClick={async () => { const u = await get(); if (u) await openFile(u) }}><FileText size={18} aria-hidden /> <span dir="auto">{m.file_name}</span>{bad && <small>{s.err.generic}</small>}</button>
  if (bad) return <button type="button" className="sup-doc" onClick={() => { setBad(false); void get() }}>{s.retry}</button>
  if (!url) return <span className="sup-load">{s.loading}</span>
  return m.kind === 'voice' ? <audio controls preload="metadata" src={url} /> : <ExternalLink href={url}><img src={url} alt="" /></ExternalLink>
}

function Review({ m, s, busy, onDecide }: { m: Message; s: S; busy: boolean; onDecide: (approve: boolean, text?: string) => Promise<unknown> }) {
  const [text, setText] = useState(m.body ?? '')
  return (
    <div className="sup-review">
      <small>{s.reason}: {m.reason}</small>
      {m.kind !== 'voice' && <label className="f"><span>{s.edit}</span><textarea rows={2} dir="auto" value={text} onChange={(e) => setText(e.target.value)} /></label>}
      <div><button type="button" className="btn primary sm" disabled={busy} onClick={() => void onDecide(true, m.kind === 'voice' ? undefined : text)}>{s.approve}</button>
        <button type="button" className="btn danger sm" disabled={busy} onClick={() => void onDecide(false)}>{s.reject}</button></div>
    </div>
  )
}

function Report({ s, busy, onSend, onCancel }: { s: S; busy: boolean; onSend: (reason: string, block: boolean) => Promise<void>; onCancel: () => void }) {
  const [reason, setReason] = useState('')
  const [block, setBlock] = useState(false)
  return (
    <form className="sup-panel" onSubmit={(e) => { e.preventDefault(); void onSend(reason, block) }}>
      <label className="f"><span>{s.reportAsk}</span><textarea rows={2} required maxLength={500} dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <label className="sup-check"><input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} /> {s.block}</label>
      <div><button className="btn primary sm" disabled={busy || !reason.trim()}>{s.reportSend}</button><button type="button" className="btn sm" onClick={onCancel}>{s.cancel}</button></div>
    </form>
  )
}
function Transfer({ s, busy, tutors, onSend, onCancel }: { s: S; busy: boolean; tutors: { id: string; name: string }[]; onSend: (id: string) => Promise<void>; onCancel: () => void }) {
  const [id, setId] = useState('')
  return (
    <form className="sup-panel" onSubmit={(e) => { e.preventDefault(); void onSend(id) }}>
      <label className="f"><span>{s.transferPick}</span><select required value={id} onChange={(e) => setId(e.target.value)}><option value="">—</option>{tutors.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <div><button className="btn primary sm" disabled={busy || !id}>{s.transferGo}</button><button type="button" className="btn sm" onClick={onCancel}>{s.cancel}</button></div>
    </form>
  )
}
