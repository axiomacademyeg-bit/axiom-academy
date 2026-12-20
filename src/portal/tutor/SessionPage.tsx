import { useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Flag, Upload } from 'lucide-react'
import { Link } from '../../lib/router'
import SessionItem from './SessionItem'
import { call, parseNotes, TUTOR_ACCEPT, uploadTutorFile, useT, type Item, type Notice } from './api'

type Props = {
  items: Item[]
  id: string
  onDone: (n: Notice) => Promise<void>
}

export default function SessionPage({ items, id, onDone }: Props) {
  const { s } = useT()
  const item = items.find((x) => x.id === id) ?? null
  if (!item) {
    return (
      <div>
        <Link href="/tutor/schedule" className="tutor-back">
          <ArrowLeft size={16} className="flip" aria-hidden /> {s.backToSchedule}
        </Link>
        <p className="tutor-empty">{s.sessionNotFound}</p>
      </div>
    )
  }
  return <SessionDetail key={`${item.id}:${item.notes ?? ''}`} item={item} onDone={onDone} />
}

function SessionDetail({ item, onDone }: { item: Item; onDone: (n: Notice) => Promise<void> }) {
  const { s } = useT()
  const parsed = parseNotes(item.notes)
  const [covered, setCovered] = useState(parsed.covered)
  const [practise, setPractise] = useState(parsed.practise)
  const [next, setNext] = useState(parsed.next)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [problemOpen, setProblemOpen] = useState(false)
  const [problemKind, setProblemKind] = useState<'student_absent' | 'connection' | 'other'>('student_absent')
  const [problemDetails, setProblemDetails] = useState('')
  const [problemBusy, setProblemBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const reportProblem = async (e: FormEvent) => {
    e.preventDefault()
    setProblemBusy(true)
    const { error } = await call({ action: 'report_problem', session_id: item.id, kind: problemKind, details: problemDetails })
    setProblemBusy(false)
    if (!error) {
      setProblemOpen(false)
      setProblemDetails('')
    }
    const known = s.err as Record<string, string>
    await onDone(error ? { ok: false, text: known[error] ?? s.err.generic } : { ok: true, text: s.problemSent })
  }

  const saveNotes = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    const { error } = await call({ action: 'save_notes', session_id: item.id, covered, practise, next })
    setSaving(false)
    const known = s.err as Record<string, string>
    await onDone(error ? { ok: false, text: known[error] ?? s.err.generic } : { ok: true, text: s.notesSaved })
  }

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    const res = await uploadTutorFile(item.id, file)
    setUploading(false)
    if (fileRef.current) fileRef.current.value = ''
    const known = s.err as Record<string, string>
    await onDone(res.ok ? { ok: true, text: s.uploadOk } : { ok: false, text: known[res.error ?? ''] ?? s.err.upload_failed })
  }

  return (
    <div>
      <Link href="/tutor/schedule" className="tutor-back">
        <ArrowLeft size={16} className="flip" aria-hidden /> {s.backToSchedule}
      </Link>
      <SessionItem key={`${item.id}:${item.revision}:${item.state}`} item={item} standalone onDone={onDone} />

      <section className="tutor-card" style={{ marginTop: 18 }}>
        <div className="tutor-card-head">
          <h2>{s.materials} ({item.files.length})</h2>
          <div>
            <input
              ref={fileRef}
              type="file"
              accept={TUTOR_ACCEPT}
              hidden
              onChange={(e) => void pickFile(e.target.files?.[0])}
            />
            <button type="button" className="btn sm primary" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <Upload size={14} aria-hidden /> {uploading ? s.uploading : s.uploadBtn}
            </button>
          </div>
        </div>
        <p className="hint">{s.uploadHint}</p>
      </section>

      <section className="tutor-card" style={{ marginTop: 18 }}>
        <div className="tutor-card-head">
          <h2>{s.notes}</h2>
        </div>
        {parsed.whatsapp && (
          <div className="tutor-section">
            <h3>{s.notesWhatsapp}</h3>
            <p dir="auto" className="tutor-text">{parsed.whatsapp}</p>
          </div>
        )}
        <form className="tutor-form" onSubmit={saveNotes}>
          <label className="f">
            <span>{s.notesCovered}</span>
            <textarea rows={2} dir="auto" maxLength={1500} value={covered} onChange={(e) => setCovered(e.target.value)} />
          </label>
          <label className="f">
            <span>{s.notesPractise}</span>
            <textarea rows={2} dir="auto" maxLength={1500} value={practise} onChange={(e) => setPractise(e.target.value)} />
          </label>
          <label className="f">
            <span>{s.notesNext}</span>
            <textarea rows={2} dir="auto" maxLength={1500} value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
          <p className="hint">{s.notesHint}</p>
          <div className="tutor-actions">
            <button className="btn primary" disabled={saving}>{saving ? s.notesSaving : s.notesSave}</button>
          </div>
        </form>
      </section>

      <section className="tutor-card" style={{ marginTop: 18 }}>
        <div className="tutor-card-head">
          <h2>{s.problemTitle}</h2>
          {!problemOpen && (
            <button type="button" className="btn sm" onClick={() => setProblemOpen(true)}>
              <Flag size={14} aria-hidden /> {s.problemBtn}
            </button>
          )}
        </div>
        <p className="hint">{s.problemHint}</p>
        {problemOpen && (
          <form className="tutor-form" onSubmit={reportProblem}>
            <div className="tutor-actions">
              {(['student_absent', 'connection', 'other'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`btn sm${problemKind === k ? ' primary' : ''}`}
                  aria-pressed={problemKind === k}
                  onClick={() => setProblemKind(k)}
                >
                  {s.problemKinds[k]}
                </button>
              ))}
            </div>
            <label className="f">
              <span>{s.problemDetails}</span>
              <textarea rows={2} dir="auto" maxLength={300} value={problemDetails} onChange={(e) => setProblemDetails(e.target.value)} />
            </label>
            <div className="tutor-actions">
              <button className="btn primary" disabled={problemBusy}>{problemBusy ? s.problemSending : s.problemSend}</button>
              <button type="button" className="ink-link" onClick={() => setProblemOpen(false)}>{s.back}</button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}
