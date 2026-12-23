// Capstone Lab building blocks used by both the student tab and the admin tab.
import { useEffect, useRef, useState } from 'react'
import { Download, Lock, Paperclip, Send } from 'lucide-react'
import { FLOW, MAX_FILE, cap, openCapFile, sizeOf, uploadCapFile, type CapStep, type CapUpdate, type Lx, type Status } from './shared'
import './capstone.css'

/** Seven square cells, one per stage. Done cells fill lime, the current one breathes. */
export function StageRail({ status, lx }: { status: Status; lx: Lx }) {
  const at = FLOW.indexOf(status)
  const declined = status === 'declined'
  return (
    <div className={`cap-rail ${declined ? 'off' : ''}`} role="img" aria-label={lx.status[status]}>
      <div className="cells">
        {FLOW.map((s, i) => <i key={s} className={i < at ? 'done' : i === at ? 'now' : ''} style={{ ['--i' as string]: i }} />)}
      </div>
      <div className="labels">
        {FLOW.map((s, i) => <span key={s} className={i === at ? 'now' : i < at ? 'done' : ''}>{lx.status[s]}</span>)}
      </div>
      <b className="here">{declined ? lx.status.declined : `${String(at + 1).padStart(2, '0')} / ${String(FLOW.length).padStart(2, '0')} · ${lx.status[status]}`}</b>
    </div>
  )
}

export function StepList({ steps, lx, onCycle }: { steps: CapStep[]; lx: Lx; onCycle?: (s: CapStep) => void }) {
  if (!steps.length) return null
  const done = steps.filter((s) => s.status === 'done').length
  return (
    <div className="cap-steps">
      <div className="meter" aria-hidden><i style={{ transform: `scaleX(${done / steps.length})` }} /></div>
      <ol>
        {steps.map((s, i) => (
          <li key={s.id} className={s.status}>
            <span className="n">{String(i + 1).padStart(2, '0')}</span>
            <span className="t" dir="auto">{s.title}</span>
            {onCycle
              ? <button type="button" className="st" onClick={() => onCycle(s)}>{lx.step[s.status]}</button>
              : <span className="st">{lx.step[s.status]}</span>}
          </li>
        ))}
      </ol>
    </div>
  )
}

type TT = { you: string; team: string; internal: string; internalHint: string; placeholder: string; send: string; attach: string; tooBig: string; empty: string; student: string }
const THREAD_T: Record<'en' | 'ar', TT> = {
  en: { you: 'You', team: 'Workshop', internal: 'Staff only', internalHint: 'Staff-only note (the student will not see it)', placeholder: 'Write a message or attach your design files…', send: 'Send', attach: 'Attach files', tooBig: 'Files must be under 50 MB each.', empty: 'No messages yet.', student: 'Student' },
  ar: { you: 'أنت', team: 'الورشة', internal: 'للفريق بس', internalHint: 'ملاحظة داخلية (الطالب مش هيشوفها)', placeholder: 'اكتب رسالة أو ارفع ملفات التصميم…', send: 'إرسال', attach: 'إرفاق ملفات', tooBig: 'كل ملف لازم يكون أقل من 50 ميجا.', empty: 'لسه مفيش رسايل.', student: 'الطالب' },
}

/** Messages + files. Staff see internal notes and can write them; the student never sees them (RLS). */
export function Thread({ projectId, updates, meId, staff, lang, fmtDate, onSent }: {
  projectId: string; updates: CapUpdate[]; meId: string; staff: boolean; lang: 'en' | 'ar'; fmtDate: (d: string) => string
  onSent: (u: CapUpdate[], text: string, internal: boolean) => void
}) {
  const t = THREAD_T[lang]
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [internal, setInternal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [updates.length])

  async function send() {
    const body = text.trim()
    if (!body && !files.length) return
    if (files.some((f) => f.size > MAX_FILE)) { setErr(t.tooBig); return }
    setBusy(true); setErr(null)
    try {
      const rows: Partial<CapUpdate>[] = []
      for (const f of files) rows.push({ ...(await uploadCapFile(projectId, f)) })
      if (body) { if (rows.length) rows[0].body = body; else rows.push({ body }) }
      const payload = rows.map((r) => ({ ...r, project_id: projectId, author_id: meId, from_staff: staff, internal: staff && internal }))
      const { data, error } = await cap('capstone_updates').insert(payload).select('*')
      if (error) throw error
      onSent(data as CapUpdate[], body || files.map((f) => f.name).join(', '), staff && internal)
      setText(''); setFiles([])
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="cap-thread">
      <div className="msgs">
        {!updates.length && <p className="none">{t.empty}</p>}
        {updates.map((u) => {
          const mine = u.author_id === meId
          return (
            <div key={u.id} className={`msg ${u.from_staff ? 'staff' : 'student'} ${u.internal ? 'internal' : ''} ${mine ? 'mine' : ''}`}>
              <div className="who">
                <b>{u.internal ? <><Lock size={12} aria-hidden /> {t.internal}</> : mine ? t.you : u.from_staff ? t.team : t.student}</b>
                <time>{fmtDate(u.created_at)}</time>
              </div>
              {u.body && <p dir="auto">{u.body}</p>}
              {u.file_path && (
                <button type="button" className="file" onClick={() => openCapFile(u.file_path!)}>
                  <Download size={14} aria-hidden /> <span dir="auto">{u.file_name}</span> <small>{sizeOf(u.file_size)}</small>
                </button>
              )}
            </div>
          )
        })}
        <div ref={end} />
      </div>
      <div className="composer">
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t.placeholder} rows={3} dir="auto"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send() }} />
        {files.length > 0 && <div className="picked">{files.map((f) => <span key={f.name + f.size} dir="auto">{f.name} <small>{sizeOf(f.size)}</small></span>)}</div>}
        {err && <p className="err" role="alert">{err}</p>}
        <div className="row">
          <label className="btn">
            <Paperclip size={15} aria-hidden /> {t.attach}
            <input type="file" multiple hidden onChange={(e) => { setFiles([...e.target.files ?? []]); e.target.value = '' }} />
          </label>
          {staff && <label className="int"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> {t.internalHint}</label>}
          <button type="button" className="btn primary" disabled={busy || (!text.trim() && !files.length)} onClick={() => void send()}>
            <Send size={15} aria-hidden style={{ transform: lang === 'ar' ? 'scaleX(-1)' : undefined }} /> {t.send}
          </button>
        </div>
      </div>
    </div>
  )
}
