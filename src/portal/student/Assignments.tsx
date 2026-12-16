import { useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, CreditCard, ExternalLink, MessageCircle, Paperclip, Plus, RotateCcw, Send, Upload, X } from 'lucide-react'
import { supabase, uploadMaterial, downloadMaterial, ALLOWED_TYPES } from '../../lib/supabase'
import { trackGrowthEvent } from '../../lib/analytics'
import type { Assignment, AssignmentKind } from '../../lib/database.types'
import { Empty } from '../admin/ui'
import { sizeLabel, useStudent, useT } from './data'

const ACCEPT = Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',')
/** The neutral "Tutoring" WhatsApp number every relayed message comes from. */
const TUTORING_WA = '201272122235'

async function sha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  const hash = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export default function Assignments() {
  const { s } = useT()
  const { data, me } = useStudent()
  const [creating, setCreating] = useState(false)
  const list = data.tasks

  return (
    <>
      <div className="page-head">
        <div><h1>{s.assignments}</h1></div>
        {!creating && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> {s.newAssignment}</button>}
      </div>
      {!me.phone && <p className="hint">{s.aNeedPhone}</p>}
      {creating && <NewAssignment onDone={() => setCreating(false)} />}
      {list.length === 0 && !creating
        ? <section className="entry-empty"><Empty>{s.aNone}</Empty></section>
        : <div className="planner">{list.map((a) => <AssignmentCard key={a.id} a={a} />)}</div>}
    </>
  )
}

function NewAssignment({ onDone }: { onDone: () => void }) {
  const { s } = useT()
  const { me, data, reload } = useStudent()
  const [f, setF] = useState({ kind: 'assignment' as AssignmentKind, title: '', details: '', due: '', subject_id: '' })
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    const dueIso = f.due ? new Date(f.due).toISOString() : null
    const tutorDueIso = dueIso ? new Date(new Date(dueIso).getTime() - 24 * 3600_000).toISOString() : null
    const { data: row, error } = await supabase.from('assignments').insert({
      student_id: me.id,
      kind: f.kind,
      service_type: f.kind === 'capstone' ? 'CAPSTONE_MENTORSHIP' : 'TUTORING_GUIDANCE',
      title: f.title.trim(),
      details: f.details.trim() || null,
      due_at: dueIso,
      student_deadline: dueIso,
      tutor_deadline: tutorDueIso,
      subject_id: f.subject_id || null,
    }).select('id').single()
    if (error || !row) { setBusy(false); return setErr(s.errGeneric) }
    const failed: string[] = []
    for (const file of files) {
      try { await uploadMaterial(file, me.id, f.subject_id || null, null, row.id) } catch { failed.push(file.name) }
    }
    // The AI reads the request and files in the background and writes a neutral brief for the tutor.
    supabase.functions.invoke('assignments', { body: { action: 'analyze', assignment_id: row.id } }).then(() => reload())
    trackGrowthEvent({ name: 'SubmitAssignmentRequest', params: { type: f.kind } })
    await reload()
    setBusy(false)
    if (failed.length) return setErr(`${s.errFile}: ${failed.join(', ')}`)
    onDone()
  }

  return (
    <form className="edit-request panel" onSubmit={submit} style={{ marginBottom: 20 }}>
      <div className="seg" style={{ marginInlineStart: 0, width: 'fit-content', marginBottom: 12 }}>
        {(['assignment', 'capstone'] as const).map((k) => (
          <button type="button" key={k} className={f.kind === k ? 'on' : ''} onClick={() => setF({ ...f, kind: k })}>{k === 'assignment' ? s.kindAssignment : s.kindCapstone}</button>
        ))}
      </div>
      <div className="form-grid">
        <label className="f full"><span>{s.aTitle}</span><input required dir="auto" maxLength={200} placeholder={s.aTitlePh} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label className="f"><span>{s.aDue}</span><input type="datetime-local" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></label>
        <label className="f"><span>{s.aSubjectOpt}</span>
          <select value={f.subject_id} onChange={(e) => setF({ ...f, subject_id: e.target.value })}>
            <option value="">—</option>{data.subjects.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select>
        </label>
        <label className="f full"><span>{s.aDetails}</span><textarea rows={4} dir="auto" maxLength={4000} placeholder={s.aDetailsPh} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></label>
      </div>
      <div className="entry-actions">
        <button type="button" className="ink-link" onClick={() => input.current?.click()}><Upload size={14} /> {s.aFiles}</button>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { setFiles([...files, ...Array.from(e.target.files ?? [])]); e.target.value = '' }} />
      </div>
      {files.length > 0 && (
        <ul className="paper-tags">
          {files.map((x, i) => (
            <li key={i}><button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} title={s.remove}>
              <Paperclip size={14} aria-hidden /><span className="truncate" dir="auto">{x.name}</span><small>{sizeLabel(x.size)}</small><X size={13} />
            </button></li>
          ))}
        </ul>
      )}
      {err && <p className="hint red" role="alert">{err}</p>}
      <div className="entry-actions">
        <button className="ink-btn solid" disabled={busy || !f.title.trim()}>{busy ? s.sending : s.aSubmit}</button>
        <button type="button" className="ink-link" onClick={onDone}>{s.keep}</button>
      </div>
    </form>
  )
}

function AssignmentCard({ a }: { a: Assignment }) {
  const { s, lang, fmtDate } = useT()
  const { data, me, reload } = useStudent()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const proofInput = useRef<HTMLInputElement>(null)

  const files = data.files.filter((f) => f.assignment_id === a.id)
  const thread = data.messages.filter((m) => m.assignment_id === a.id)
  const started = ['assigned', 'in_progress', 'delivered'].includes(a.status)
  const dueStr = a.student_deadline ?? a.due_at
  const due = dueStr ? new Date(dueStr) : null
  const code = a.a_code || `#A${a.ref}`
  const payState = a.payment_collection_state ?? 'UNPRICED'

  const send = async (fileId: string | null = null) => {
    if (!text.trim() && !fileId) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.functions.invoke('assignments', { body: { action: 'student_send', assignment_id: a.id, text: text.trim(), file_id: fileId } })
    setBusy(false)
    if (error) return setMsg(s.errGeneric)
    setText('')
    reload()
  }

  const attach = async (list: FileList | null) => {
    const file = list?.[0]
    if (!file) return
    setBusy(true); setMsg(null)
    try {
      const id = await uploadMaterial(file, me.id, a.subject_id, null, a.id)
      await send(id)
    } catch { setMsg(s.errFile); setBusy(false) }
    if (input.current) input.current.value = ''
  }

  const answerQuote = async (transition_action: 'STUDENT_ACCEPT_QUOTE' | 'STUDENT_DECLINE_QUOTE') => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.functions.invoke('assignments', {
      body: { action: 'transition', assignment_id: a.id, expected_version: a.version ?? 1, transition_action, payload: {} },
    })
    if (error) setMsg(s.errGeneric)
    await reload()
    setBusy(false)
  }

  const uploadPaymentScreenshot = async (list: FileList | null) => {
    const file = list?.[0]
    if (!file) return
    setBusy(true); setMsg(null)
    try {
      const hash = await sha256Hex(file)
      const fileId = await uploadMaterial(file, me.id, a.subject_id, null, a.id)
      const { error } = await supabase.functions.invoke('assignments', {
        body: {
          action: 'student_upload_payment_proof',
          assignment_id: a.id,
          expected_version: a.version ?? 1,
          file_id: fileId,
          storage_path: file.name,
          sha256_hash: hash,
        },
      })
      if (error) setMsg(s.errGeneric)
      await reload()
    } catch {
      setMsg(s.errFile)
    } finally {
      setBusy(false)
      if (proofInput.current) proofInput.current.value = ''
    }
  }

  const requestRevision = async () => {
    setBusy(true); setMsg(null)
    await supabase.functions.invoke('assignments', {
      body: {
        action: 'transition',
        assignment_id: a.id,
        transition_action: 'STUDENT_REQUEST_REVISION',
        expected_version: a.version ?? 1,
        payload: { reason: 'Student requested revision from portal' },
      },
    })
    setBusy(false)
    reload()
  }

  const cancel = async () => {
    await supabase.from('assignments').update({ status: 'cancelled' }).eq('id', a.id)
    setConfirming(false)
    reload()
  }

  return (
    <article className={`entry st-${a.status === 'delivered' ? 'completed' : a.status === 'requested' ? 'requested' : a.status === 'cancelled' ? 'cancelled' : 'scheduled'}`}>
      <div className="entry-date" aria-hidden>
        <span>{due ? s.aDueIn : ''}</span>
        <b>{due ? due.getDate() : '—'}</b>
        <span>{due ? due.toLocaleDateString(locale, { month: 'short' }) : ''}</span>
      </div>
      <div className="entry-main">
        <div className="entry-time">{code} · {a.kind === 'capstone' ? s.kindCapstone : s.kindAssignment} · {due ? fmtDate(dueStr!) : s.aNoDue}</div>
        <h3 dir="auto">{a.title}</h3>
        {a.details && <p className="entry-note" dir="auto">{a.details}</p>}
        {a.status === 'delivered' && <p className="hint">{s.aDelivered}</p>}

        {a.lifecycle_state === 'AWAITING_STUDENT_PAYMENT' && payState === 'UNPAID' && a.student_price_final != null && (
          <div className="panel" style={{ marginTop: 10, marginBottom: 12, padding: 12 }}>
            <b>{s.ziinaPriceLabel}: {a.student_price_final} {a.currency ?? 'AED'}</b>
            <p className="hint">{s.quoteHint}</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="ink-btn solid" disabled={busy} onClick={() => answerQuote('STUDENT_ACCEPT_QUOTE')}>{s.quoteAccept}</button>
              <button type="button" className="ink-btn" disabled={busy} onClick={() => answerQuote('STUDENT_DECLINE_QUOTE')}>{s.quoteDecline}</button>
            </div>
          </div>
        )}

        {/* Ziina Payment Link & Screenshot Verification Box */}
        {['LINK_SENT', 'PROOF_SUBMITTED', 'PROOF_REJECTED'].includes(payState) && (
          <div className="panel" style={{ marginTop: 10, marginBottom: 12, padding: 12, background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <b><CreditCard size={15} /> {s.ziinaPayBoxTitle}</b>
                {a.student_price_final != null && (
                  <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>
                    {s.ziinaPriceLabel}: {a.student_price_final} {a.currency ?? 'AED'}
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {a.ziina_payment_url && (
                  <a href={a.ziina_payment_url} target="_blank" rel="noreferrer" className="ink-btn solid">
                    <ExternalLink size={14} /> {s.ziinaPayBtn}
                  </a>
                )}
                <button type="button" className="ink-btn" disabled={busy} onClick={() => proofInput.current?.click()}>
                  <Upload size={14} /> {s.ziinaUploadProofBtn}
                </button>
                <input
                  ref={proofInput}
                  type="file"
                  accept="image/*,.pdf"
                  hidden
                  onChange={(e) => uploadPaymentScreenshot(e.target.files)}
                />
              </div>
            </div>
            {payState === 'PROOF_SUBMITTED' && <p className="hint" style={{ marginTop: 8 }}>{s.ziinaProofSubmittedHint}</p>}
            {payState === 'PROOF_REJECTED' && <p className="hint red" style={{ marginTop: 8 }}>{s.ziinaProofRejectedHint}</p>}
          </div>
        )}

        {payState === 'VERIFIED' && a.status === 'in_progress' && (
          <p className="hint" style={{ color: '#15803d' }}>
            <CheckCircle2 size={14} /> {s.ziinaVerifiedHint}
          </p>
        )}

        {files.length > 0 && (
          <ul className="paper-tags">
            {files.map((f) => (
              <li key={f.id}><button onClick={() => downloadMaterial(f)} title={s.download}>
                <Paperclip size={14} aria-hidden /><span className="truncate" dir="auto">{f.original_name}</span>{f.from_tutor && <em className="tag-tutor">{s.fromTutor}</em>}<small>{sizeLabel(f.size)}</small>
              </button></li>
            ))}
          </ul>
        )}

        {a.status === 'delivered' && a.exception_state !== 'REVISION_REQUESTED' && (
          <div className="entry-actions" style={{ marginTop: 8 }}>
            <button type="button" className="ink-link" disabled={busy} onClick={requestRevision}>
              <RotateCcw size={14} /> {s.aRevisionBtn}
            </button>
          </div>
        )}

        {started && (
          <section className="thread">
            <b className="thread-title">{s.aMessages}</b>
            {thread.length === 0 ? <p className="muted">{s.aNoMessages}</p> : thread.map((m) => (
              <div key={m.id} className={`bubble ${m.sender === 'student' ? 'mine' : ''}`}>
                <small>{m.sender === 'student' ? s.aYou : m.sender === 'team' ? s.aTeam : s.aTutor} · {new Date(m.created_at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  {m.sender === 'student' && m.moderation === 'held' && <em> · {s.aHeld}</em>}
                  {m.moderation === 'redacted' && <em> · {s.aRedacted}</em>}
                  {m.moderation === 'blocked' && <em className="red"> · {s.aBlocked}</em>}
                </small>
                {m.body && <p dir="auto">{m.body}</p>}
                {m.file_name && <p className="file-line"><Paperclip size={13} /> <span dir="auto">{m.file_name}</span></p>}
              </div>
            ))}
            {a.status !== 'cancelled' && (
              <form className="composer" onSubmit={(e) => { e.preventDefault(); send() }}>
                <textarea rows={2} dir="auto" maxLength={3000} placeholder={s.aWrite} value={text} onChange={(e) => setText(e.target.value)} />
                <div className="entry-actions">
                  <button className="ink-btn solid" disabled={busy || !text.trim()}><Send size={14} /> {s.aSend}</button>
                  <button type="button" className="ink-link" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} /> {s.aAttach}</button>
                  <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => attach(e.target.files)} />
                  <a className="ink-link" href={`https://wa.me/${TUTORING_WA}?text=${encodeURIComponent(`${code} `)}`} target="_blank" rel="noreferrer"><MessageCircle size={14} /> {s.aOnWa}</a>
                </div>
                <small className="muted">{s.aWaHint}</small>
              </form>
            )}
          </section>
        )}

        <div className="entry-actions">
          {a.status === 'requested' && !confirming && <button className="ink-link danger" onClick={() => setConfirming(true)}>{s.aCancel}</button>}
          {confirming && (
            <span className="confirm-inline">
              {s.aCancelConfirm}
              <button className="ink-btn danger" onClick={cancel}>{s.yesCancel}</button>
              <button className="ink-link" onClick={() => setConfirming(false)}>{s.keep}</button>
            </span>
          )}
        </div>
        {msg && <p className="hint red" role="alert">{msg}</p>}
      </div>
      <span className={`ink-stamp ink-${a.status === 'delivered' ? 'completed' : a.status === 'requested' ? 'requested' : a.status === 'cancelled' ? 'cancelled' : 'scheduled'}`}>{s[`st_${a.status}`]}</span>
    </article>
  )
}
