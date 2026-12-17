import { useRef, useState, type FormEvent } from 'react'
import { CalendarDays, Download, FileText, FolderOpen, Plus, Trash2, Upload } from 'lucide-react'
import { supabase, downloadMaterial, removeMaterials, ALLOWED_TYPES } from '../../lib/supabase'
import { Link } from '../../lib/router'
import { trackGrowthEvent } from '../../lib/analytics'
import type { ExamKind, Subject } from '../../lib/database.types'
import { Panel } from '../admin/ui'
import { sizeLabel, useStudent, useT } from './data'

const ACCEPT = Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',')

export default function Materials() {
  const { s, lang } = useT()
  const { me, data, reload } = useStudent()
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [code, setCode] = useState('')
  const [uni, setUni] = useState(me.university ?? '')
  const [midtermDate, setMidtermDate] = useState('')
  const [finalDate, setFinalDate] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = data.subjects.find((x) => x.id === openId) ?? null

  const add = async (e: FormEvent) => {
    e.preventDefault()
    const cleanTitle = title.trim()
    const cleanCode = code.trim() || null
    const cleanUni = uni.trim() || null
    const { data: created } = await supabase
      .from('subjects')
      .insert({ student_id: me.id, title: cleanTitle, course_code: cleanCode, university: cleanUni })
      .select('id')
      .single()

    if (created?.id) {
      const examsToInsert: { student_id: string; subject_id: string; kind: ExamKind; exam_date: string }[] = []
      if (midtermDate) examsToInsert.push({ student_id: me.id, subject_id: created.id, kind: 'midterm', exam_date: midtermDate })
      if (finalDate) examsToInsert.push({ student_id: me.id, subject_id: created.id, kind: 'final', exam_date: finalDate })
      if (examsToInsert.length > 0) {
        await supabase.from('exams').insert(examsToInsert)
      }
      trackGrowthEvent({ name: 'AddSubject', params: { subject_name: cleanTitle, course_code: cleanCode, university: cleanUni } })
    }

    setTitle(''); setCode(''); setMidtermDate(''); setFinalDate(''); setAdding(false)
    reload()
    if (created?.id) setOpenId(created.id)
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{s.materials}</h1><p>{data.subjects.length} {lang === 'ar' ? 'مادة' : 'courses'} · {data.files.length} {s.files.toLowerCase()}</p></div>
        {!adding && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={16} /> {s.addSubject}</button>}
      </div>

      {adding && (
        <Panel title={s.addSubject}>
          <form onSubmit={add} className="inline-form" style={{ flexWrap: 'wrap' }}>
            <label className="f"><span>{s.subjectTitle}</span><input required dir="auto" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
            <label className="f"><span>{s.courseCode}</span><input dir="auto" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} /></label>
            <label className="f"><span>{s.university}</span><input dir="auto" maxLength={200} value={uni} onChange={(e) => setUni(e.target.value)} /></label>
            <label className="f"><span>{s.examMidterm} ({s.examDate})</span><input type="date" value={midtermDate} onChange={(e) => setMidtermDate(e.target.value)} /></label>
            <label className="f"><span>{s.examFinal} ({s.examDate})</span><input type="date" value={finalDate} onChange={(e) => setFinalDate(e.target.value)} /></label>
            <button className="btn primary">{s.save}</button>
            <button type="button" className="btn" onClick={() => setAdding(false)}>{s.cancel}</button>
          </form>
        </Panel>
      )}

      <Shelf subjects={data.subjects} openId={openId} onOpen={setOpenId} onAdd={() => setAdding(true)} />
      {data.subjects.length === 0 && !adding && <p className="ax-shelf-empty">{s.noSubjects}</p>}
      {opened && <div className="ax-book-open"><SubjectFolder key={opened.id} subject={opened} /></div>}
    </>
  )
}

function SubjectFolder({ subject }: { subject: Subject }) {
  const { s, fmtDate } = useT()
  const { me, data, reload, uploadAll, deleteSubject } = useStudent()
  const [confirming, setConfirming] = useState(false)
  const [addingExam, setAddingExam] = useState(false)
  const [examKind, setExamKind] = useState<ExamKind>('midterm')
  const [examDate, setExamDate] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const files = data.files.filter((f) => f.subject_id === subject.id)
  const exams = data.exams.filter((ex) => ex.subject_id === subject.id)

  const upload = async (list: FileList | null) => {
    if (!list?.length) return
    setBusy(true); setError(null)
    const failed = await uploadAll(Array.from(list), subject.id)
    if (failed.length < list.length) {
      trackGrowthEvent({ name: 'UploadMaterial', params: { subject_name: subject.title } })
    }
    if (failed.length) {
      const r = failed[0].reason
      setError(r === 'unsupported_type' ? s.errType : r === 'too_large' ? s.errSize : `${s.errFile}: ${failed.map((f) => f.name).join(', ')}`)
    }
    setBusy(false)
    if (input.current) input.current.value = ''
  }

  const addExam = async (e: FormEvent) => {
    e.preventDefault()
    if (!examDate) return
    await supabase.from('exams').insert({ student_id: me.id, subject_id: subject.id, kind: examKind, exam_date: examDate })
    setExamDate(''); setAddingExam(false)
    reload()
  }

  const removeExam = async (id: string) => {
    await supabase.from('exams').delete().eq('id', id)
    reload()
  }

  const remove = async (id: string, path: string) => {
    await removeMaterials([{ id, storage_path: path }])
    await supabase.from('files').delete().eq('id', id)
    reload()
  }

  const kindLabel = (k: ExamKind) => (k === 'midterm' ? s.examMidterm : k === 'final' ? s.examFinal : s.examQuiz)

  return (
    <section className="panel folder"
      onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('over') }}
      onDragLeave={(e) => e.currentTarget.classList.remove('over')}
      onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); upload(e.dataTransfer.files) }}>
      <header>
        <div className="folder-title">
          <FolderOpen size={20} aria-hidden />
          <div style={{ minWidth: 0 }}>
            <h2 dir="auto">{subject.title}</h2>
            <small dir="auto">{[subject.course_code, subject.university].filter(Boolean).join(' · ')}</small>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn sm" onClick={() => setAddingExam((v) => !v)}><CalendarDays size={14} /> {s.addExam}</button>
          <button className="btn sm" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} /> {busy ? s.uploading : s.upload}</button>
          <button className="icon" aria-label={s.deleteSubject} title={s.deleteSubject} onClick={() => setConfirming(true)}><Trash2 size={16} /></button>
        </div>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => upload(e.target.files)} />
      </header>
      {addingExam && (
        <form onSubmit={addExam} className="inline-form" style={{ marginTop: 10, marginBottom: 10 }}>
          <select value={examKind} onChange={(e) => setExamKind(e.target.value as ExamKind)}>
            <option value="midterm">{s.examMidterm}</option>
            <option value="final">{s.examFinal}</option>
            <option value="quiz">{s.examQuiz}</option>
          </select>
          <input type="date" required value={examDate} onChange={(e) => setExamDate(e.target.value)} />
          <button className="btn sm primary">{s.add}</button>
          <button type="button" className="btn sm" onClick={() => setAddingExam(false)}>{s.cancel}</button>
        </form>
      )}
      {exams.length > 0 && (
        <ul className="rows compact" style={{ marginBottom: 8 }}>
          {exams.map((ex) => (
            <li key={ex.id}>
              <CalendarDays size={16} className="blue" aria-hidden />
              <div className="grow">
                <b>{kindLabel(ex.kind)}</b>
                <small>{ex.exam_date}</small>
              </div>
              <Link href={`/dashboard/book?subject=${encodeURIComponent(subject.id)}`} className="btn sm">{s.bookReview}</Link>
              <button type="button" className="icon" aria-label={s.delete} onClick={() => removeExam(ex.id)}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      {confirming && (
        <div className="confirm-bar" role="alertdialog">
          <span>{s.deleteSubjectConfirm}{files.length > 0 && ` (${files.length})`}</span>
          <button className="btn danger sm" disabled={busy} onClick={async () => { setBusy(true); await deleteSubject(subject.id) }}>{s.yesDelete}</button>
          <button className="btn sm" onClick={() => setConfirming(false)}>{s.cancel}</button>
        </div>
      )}
      {error && <p className="hint red" role="alert">{error}</p>}
      {files.length === 0 ? <p className="folder-empty" onClick={() => input.current?.click()}>{s.dropHere}</p> : (
        <ul className="rows compact">
          {files.map((f) => (
            <li key={f.id}>
              <FileText size={17} className="blue" aria-hidden />
              <div className="grow"><b className="truncate" dir="auto">{f.original_name}</b><small>{sizeLabel(f.size)} · {fmtDate(f.uploaded_at)}</small></div>
              <button className="icon" aria-label={s.download} title={s.download} onClick={() => downloadMaterial(f)}><Download size={16} /></button>
              <button className="icon" aria-label={s.delete} title={s.delete} onClick={() => remove(f.id, f.storage_path)}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const SPINES = ['#C6F432', '#7DB4F0', '#F0C062', '#5FD39A', '#E8E8E0']
const spineOf = (id: string) => SPINES[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % SPINES.length]

function Shelf({ subjects, openId, onOpen, onAdd }: { subjects: Subject[]; openId: string | null; onOpen: (id: string | null) => void; onAdd: () => void }) {
  const { s, lang } = useT()
  const { data } = useStudent()
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const daysTo = (id: string) => {
    const next = data.exams.filter((e) => e.subject_id === id).map((e) => new Date(e.exam_date + 'T00:00:00').getTime()).filter((t) => t >= today.getTime()).sort()[0]
    return next === undefined ? null : Math.round((next - today.getTime()) / 86400000)
  }
  return (
    <div className="ax-shelf" role="list">
      <div className="ax-shelf-row">
        {subjects.map((x, i) => {
          const d = daysTo(x.id)
          const n = data.files.filter((f) => f.subject_id === x.id).length
          return (
            <button key={x.id} role="listitem" type="button" className={`ax-book ${openId === x.id ? 'on' : ''}`}
              style={{ ['--spine' as string]: spineOf(x.id), ['--h' as string]: `${170 + ((i * 37) % 50)}px` }}
              onClick={() => onOpen(openId === x.id ? null : x.id)} aria-expanded={openId === x.id} title={x.title}>
              {d !== null && d <= 30 && <em className="ax-book-exam">{d === 0 ? (lang === 'ar' ? 'اليوم' : 'TODAY') : `${d}${lang === 'ar' ? ' يوم' : 'D'}`}</em>}
              <span className="ax-book-title" dir="auto">{x.title}</span>
              <span className="ax-book-code" dir="ltr">{x.course_code || '—'}</span>
              <span className="ax-book-n" dir="ltr">{n} <FileText size={10} aria-hidden /></span>
            </button>
          )
        })}
        <button type="button" className="ax-book ax-book-add" onClick={onAdd} aria-label={s.addSubject} title={s.addSubject}>
          <Plus size={22} aria-hidden /><span className="ax-book-title">{s.addSubject}</span>
        </button>
      </div>
      <div className="ax-shelf-board" aria-hidden />
    </div>
  )
}
