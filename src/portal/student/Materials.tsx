/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/purity */
import { useRef, useState, type FormEvent } from 'react'
import { showNotes } from '../notes'
import { WatchRecording } from './RecordingPlayer'
import { CalendarDays, Download, FileText, FolderOpen, Paperclip, PlayCircle, Plus, Search, Trash2, Upload } from 'lucide-react'
import { supabase, downloadMaterial, removeMaterials, filesOfSession, ALLOWED_TYPES } from '../../lib/supabase'
import { Link } from '../../lib/router'
import { trackGrowthEvent } from '../../lib/analytics'
import type { ExamKind, FileRow, Session, Subject } from '../../lib/database.types'

type ExamWindow = 'this_week' | 'two_weeks' | 'this_month' | 'unsure'

const WORDS = {
  en: {
    levelQ: 'On a scale of 1 to 10, where are you in this course?', lost: 'Completely lost', solid: 'Excellent',
    examQ: 'When is your next exam or quiz, roughly?', thisWeek: 'This week', twoWeeks: 'Within 2 weeks', thisMonth: 'This month', unsure: 'Not sure yet',
    syl: 'Course outline or syllabus (optional)', sylHint: 'Upload the file your professor shared. It helps your tutor prepare before the session.',
    needs: 'Needs attention', soon: 'Exam soon',
    mine: 'My files', ours: 'From Axiom', sessions: 'Sessions', oursEmpty: 'Files your tutor or Axiom adds for this course will appear here.',
    sessEmpty: 'No sessions for this course yet.', book: 'Book a session', tutorNotes: 'Tutor notes', myNotes: 'My notes', myNotesPh: 'Write what you want to remember from this session…', saved: 'Saved',
  },
  ar: {
    levelQ: 'من 1 إلى 10، أين مستواك في هذه المادة؟', lost: 'تائه تمامًا', solid: 'ممتاز',
    examQ: 'متى أقرب امتحان أو كويز تقريبًا؟', thisWeek: 'هذا الأسبوع', twoWeeks: 'خلال أسبوعين', thisMonth: 'هذا الشهر', unsure: 'لست متأكدًا بعد',
    syl: 'توصيف المادة أو الـ Syllabus (اختياري)', sylHint: 'ارفع الملف الذي شاركه الدكتور؛ فهو يساعد المدرس على التحضير قبل الحصة.',
    needs: 'تحتاج اهتمامًا', soon: 'امتحان قريب',
    mine: 'ملفاتي', ours: 'من Axiom', sessions: 'الحصص', oursEmpty: 'الملفات التي يضيفها المدرّس أو فريق Axiom لهذه المادة ستظهر هنا.',
    sessEmpty: 'لا توجد حصص لهذه المادة بعد.', book: 'احجز حصة', tutorNotes: 'ملاحظات المدرّس', myNotes: 'ملاحظاتي', myNotesPh: 'اكتب ما تريد تذكّره من هذه الحصة…', saved: 'تم الحفظ',
  },
}

function Choice<V extends string>({ label, value, onChange, options }: { label: string; value: V | null; onChange: (v: V | null) => void; options: [V, string][] }) {
  return (
    <fieldset className="f ax-choice"><legend>{label}</legend>
      <div>{options.map(([v, t]) => (
        <button key={v} type="button" className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}>{t}</button>
      ))}</div>
    </fieldset>
  )
}

const STATUS: Record<'en' | 'ar', Record<string, string>> = {
  en: { requested: 'Requested', scheduled: 'Scheduled', completed: 'Done', cancelled: 'Cancelled', no_show: 'Missed' },
  ar: { requested: 'طلب', scheduled: 'مؤكدة', completed: 'تمت', cancelled: 'ملغاة', no_show: 'فائتة' },
}

const WINDOW_DAYS: Record<ExamWindow, number | null> = { this_week: 7, two_weeks: 14, this_month: 30, unsure: null }
import { Panel } from '../admin/ui'
import { sizeLabel, useStudent, useT } from './data'

const ACCEPT = Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',')

export default function Materials() {
  const { s, lang } = useT()
  const { me, data, reload, uploadAll } = useStudent()
  const w = WORDS[lang]
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [uni, setUni] = useState(me.university ?? '')
  const [score, setScore] = useState<number | null>(null)
  const [win, setWin] = useState<ExamWindow | null>(null)
  const [syllabus, setSyllabus] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = data.subjects.find((x) => x.id === openId) ?? null

  const add = async (e: FormEvent) => {
    e.preventDefault()
    const cleanTitle = title.trim()
    const cleanUni = uni.trim() || null
    setSaving(true)
    const { data: created } = await supabase
      .from('subjects')
      .insert({ student_id: me.id, title: cleanTitle, university: cleanUni, level_score: score, exam_window: win, exam_window_set_at: win ? new Date().toISOString() : null })
      .select('id')
      .single()

    if (created?.id) {
      trackGrowthEvent({ name: 'AddSubject', params: { subject_name: cleanTitle, university: cleanUni } })
      if (syllabus) await uploadAll([syllabus], created.id)
    }

    setTitle(''); setScore(null); setWin(null); setSyllabus(null); setAdding(false); setSaving(false)
    reload()
    if (created?.id) setOpenId(created.id)
  }

  return (
    <>
      <div className="page-head">
        <div><h1>{s.materials}</h1><p>{data.subjects.length} {lang === 'ar' ? 'مادة' : data.subjects.length === 1 ? 'course' : 'courses'}</p></div>
        {!adding && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={16} /> {s.addSubject}</button>}
      </div>

      {adding && (
        <Panel title={s.addSubject}>
          <form onSubmit={add} className="inline-form" style={{ flexWrap: 'wrap' }}>
            <label className="f"><span>{s.subjectTitle}</span><input required dir="auto" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
            <label className="f"><span>{s.university}</span><input dir="auto" maxLength={200} value={uni} onChange={(e) => setUni(e.target.value)} /></label>
            <fieldset className="f ax-choice ax-scale"><legend>{w.levelQ}</legend>
              <div role="radiogroup">{Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <button key={n} type="button" role="radio" aria-checked={score === n} className={score !== null && n <= score ? 'on' : ''}
                  onClick={() => setScore(score === n ? null : n)}>{n}</button>
              ))}</div>
              <p className="ax-scale-ends"><span>1 · {w.lost}</span><span>10 · {w.solid}</span></p>
            </fieldset>
            <Choice label={w.examQ} value={win} onChange={setWin} options={[['this_week', w.thisWeek], ['two_weeks', w.twoWeeks], ['this_month', w.thisMonth], ['unsure', w.unsure]]} />
            <label className="f ax-syllabus"><span>{w.syl}</span>
              <input type="file" accept={ACCEPT} onChange={(e) => setSyllabus(e.target.files?.[0] ?? null)} />
              <small className="muted">{w.sylHint}</small>
            </label>
            <button className="btn primary" disabled={saving}>{saving ? s.saving : s.save}</button>
            <button type="button" className="btn" onClick={() => setAdding(false)}>{s.cancel}</button>
          </form>
        </Panel>
      )}

      <Shelf subjects={data.subjects} openId={openId} onOpen={setOpenId} onAdd={() => setAdding(true)} />
      {data.subjects.length === 0 && !adding && <p className="ax-shelf-empty">{s.noSubjects}</p>}
      {opened && <div className="ax-book-open" style={{ ['--open' as string]: spineOf(data.subjects.indexOf(opened)) }}><SubjectFolder key={opened.id} subject={opened} /></div>}
    </>
  )
}

function SubjectFolder({ subject }: { subject: Subject }) {
  const { s, fmtDate, lang } = useT()
  const w = WORDS[lang]
  const [tab, setTab] = useState<'mine' | 'ours' | 'sessions'>('mine')
  const { me, data, reload, uploadAll, deleteSubject } = useStudent()
  const [confirming, setConfirming] = useState(false)
  const [addingExam, setAddingExam] = useState(false)
  const [examKind, setExamKind] = useState<ExamKind>('midterm')
  const [examDate, setExamDate] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const all = data.files.filter((f) => f.subject_id === subject.id)
  const files = all.filter((f) => !f.from_tutor)
  const ours = all.filter((f) => f.from_tutor)
  const sessions = data.sessions.filter((x) => x.subject_id === subject.id).slice().reverse()
  const exams = data.exams.filter((ex) => ex.subject_id === subject.id)

  const upload = async (list: FileList | null, folderId: string | null = null) => {
    if (!list?.length) return
    setBusy(true); setError(null)
    const failed = await uploadAll(Array.from(list), subject.id, null, folderId)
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
            <small dir="auto">{subject.university}</small>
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
      <div className="ax-tabs" role="tablist">
        {([['mine', w.mine, files.length], ['ours', w.ours, ours.length], ['sessions', w.sessions, sessions.length]] as const).map(([k, t, n]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t} <span>{n}</span></button>
        ))}
      </div>
      {tab === 'mine' && <FolderedFiles subject={subject} files={files} folders={data.folders.filter((f) => f.subject_id === subject.id)} upload={upload} onDelete={remove} reload={reload} />}
      {tab === 'ours' && (ours.length === 0 ? <p className="folder-empty muted">{w.oursEmpty}</p> : <FileList files={ours} />)}
      {tab === 'sessions' && (sessions.length === 0
        ? <p className="folder-empty muted">{w.sessEmpty} <Link href={`/dashboard/book?subject=${encodeURIComponent(subject.id)}`} className="btn sm">{w.book}</Link></p>
        : <ul className="ax-sessions">{sessions.map((x) => <SessionEntry key={x.id} x={x} fmtDate={fmtDate} />)}</ul>)}
    </section>
  )
}

function FolderedFiles({ subject, files, folders, upload, onDelete, reload }: { subject: Subject; files: FileRow[]; folders: any[]; upload: (files: FileList | null, folderId?: string | null) => Promise<void>; onDelete: (id: string, path: string) => void; reload: () => Promise<void> }) {
  const { s } = useT(); const [folderId, setFolderId] = useState<string | null>(null); const [name, setName] = useState(''); const [search, setSearch] = useState('')
  const current = folders.find((f) => f.id === folderId); const children = folders.filter((f) => f.parent_id === folderId); const shown = files.filter((f) => f.folder_id === folderId && (!search || f.original_name.toLowerCase().includes(search.toLowerCase())))
  const create = async () => { const clean = name.trim(); if (!clean || clean.length > 80) return; await supabase.from('material_folders').insert({ student_id: subject.student_id, subject_id: subject.id, parent_id: folderId, name: clean } as any); setName(''); await reload() }
  const removeFolder = async (id: string) => { await supabase.from('material_folders').delete().eq('id', id); if (folderId === id) setFolderId(current?.parent_id ?? null); await reload() }
  return <div className="library-browser"><div className="library-head"><div className="library-crumb"><button type="button" onClick={() => setFolderId(null)}>{subject.title}</button>{current && <span> / {current.name}</span>}</div><button type="button" className="btn sm" onClick={() => void create()}><Plus size={14} /> {s.newFolder}</button></div><div className="library-tools"><input aria-label={s.newFolder} placeholder={s.newFolder} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /><label><Search size={15} /><input aria-label={s.search} placeholder={s.search} value={search} onChange={(e) => setSearch(e.target.value)} /></label><button className="btn sm" onClick={() => inputClick(subject.id)}>{s.upload}</button></div><ul className="rows compact">{children.map((f) => <li key={f.id}><button type="button" className="library-row" onClick={() => setFolderId(f.id)}><FolderOpen size={17} /><b>{f.name}</b></button><button className="icon" aria-label={s.delete} onClick={() => void removeFolder(f.id)}><Trash2 size={15} /></button></li>)}{shown.map((f) => <li key={f.id}><FileText size={17} /><div className="grow"><b>{f.original_name}</b><small>{sizeLabel(f.size)}</small></div><button className="icon" aria-label={s.delete} onClick={() => onDelete(f.id, f.storage_path)}><Trash2 size={15} /></button></li>)}</ul>{!children.length && !shown.length && <p className="folder-empty" onClick={() => inputClick(subject.id)}>{s.dropHere}</p>}<input id={`folder-upload-${subject.id}`} type="file" multiple accept={ACCEPT} hidden onChange={(e) => void upload(e.target.files, folderId)} /></div>
  function inputClick(id: string) { document.getElementById(`folder-upload-${id}`)?.click() }
}

function FileList({ files, onDelete }: { files: FileRow[]; onDelete?: (id: string, path: string) => void }) {
  const { s, fmtDate } = useT()
  return (
    <ul className="rows compact">
      {files.map((f) => (
        <li key={f.id}>
          <FileText size={17} className="blue" aria-hidden />
          <div className="grow"><b className="truncate" dir="auto">{f.original_name}</b><small>{sizeLabel(f.size)} · {fmtDate(f.uploaded_at)}</small></div>
          <button className="icon" aria-label={s.download} title={s.download} onClick={() => downloadMaterial(f)}><Download size={16} /></button>
          {onDelete && <button className="icon" aria-label={s.delete} title={s.delete} onClick={() => onDelete(f.id, f.storage_path)}><Trash2 size={15} /></button>}
        </li>
      ))}
    </ul>
  )
}

/** One session inside a course: when, the tutor's notes, the student's own notes, recording and files. */
function SessionEntry({ x, fmtDate }: { x: Session; fmtDate: (iso: string) => string }) {
  const { s, lang } = useT()
  const { data } = useStudent()
  const w = WORDS[lang]
  const [note, setNote] = useState(x.student_notes ?? '')
  const [last, setLast] = useState(x.student_notes ?? '')
  const [saved, setSaved] = useState(false)
  const files = filesOfSession(data.files, data.links, x.id)
  const save = async () => {
    if (note === last) return
    const { error } = await supabase.rpc('set_session_student_notes', { p_session: x.id, p_notes: note })
    if (!error) { setLast(note); setSaved(true); setTimeout(() => setSaved(false), 1600) }
  }
  return (
    <li className="ax-session">
      <header><b>{fmtDate(x.starts_at)}</b><small className="muted">{x.duration}′ · {STATUS[lang][x.status] ?? x.status}</small>
        {x.recording_drive_id ? <WatchRecording sessionId={x.id} label={s.recording} /> : x.recording_url && <a className="btn sm" href={x.recording_url} target="_blank" rel="noreferrer"><PlayCircle size={14} /> {s.recording}</a>}
      </header>
      {showNotes(x.notes) && <p className="entry-note tutor" dir="auto"><b>{w.tutorNotes}</b> {showNotes(x.notes)}</p>}
      <label className="f ax-mynotes"><span>{w.myNotes}{saved && <em> · {w.saved}</em>}</span>
        <textarea rows={3} dir="auto" maxLength={4000} placeholder={w.myNotesPh} value={note} onChange={(e) => setNote(e.target.value)} onBlur={save} />
      </label>
      {files.length > 0 && <ul className="ax-session-files">{files.map((f) => (
        <li key={f.id}><button type="button" className="linkish" onClick={() => downloadMaterial(f)}><Paperclip size={13} aria-hidden /> <span dir="auto">{f.original_name}</span></button>{f.from_tutor && <em className="tag-tutor">{s.fromTutor}</em>}</li>
      ))}</ul>}
    </li>
  )
}

// One distinct colour per course, in shelf order (12 before any repeat).
const SPINES = ['#C6F432', '#7DB4F0', '#F0C062', '#5FD39A', '#C9A7F5', '#F59E7A', '#5ED6D6', '#F2D94E', '#8FA8FF', '#E58FC4', '#A3E07A', '#D9B38C']
const spineOf = (i: number) => SPINES[i % SPINES.length]

function Shelf({ subjects, openId, onOpen, onAdd }: { subjects: Subject[]; openId: string | null; onOpen: (id: string | null) => void; onAdd: () => void }) {
  const { s, lang } = useT()
  const { data } = useStudent()
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const daysTo = (id: string) => {
    const next = data.exams.filter((e) => e.subject_id === id).map((e) => new Date(e.exam_date + 'T00:00:00').getTime()).filter((t) => t >= today.getTime()).sort()[0]
    if (next !== undefined) return Math.round((next - today.getTime()) / 86400000)
    const x = subjects.find((y) => y.id === id)
    const span = x?.exam_window ? WINDOW_DAYS[x.exam_window] : null
    if (!span || !x?.exam_window_set_at) return null
    const left = Math.ceil((new Date(x.exam_window_set_at).getTime() + span * 86400000 - Date.now()) / 86400000)
    return left >= 0 ? left : null
  }
  return (
    <div className="ax-shelf" role="list">
      <div className="ax-shelf-row">
        {subjects.map((x, i) => {
          const d = daysTo(x.id)
          const n = data.files.filter((f) => f.subject_id === x.id).length
          return (
            <button key={x.id} role="listitem" type="button" className={`ax-book ${openId === x.id ? 'on' : ''}`}
              style={{ ['--spine' as string]: spineOf(i), ['--h' as string]: `${170 + ((i * 37) % 50)}px` }}
              onClick={() => onOpen(openId === x.id ? null : x.id)} aria-expanded={openId === x.id} title={x.title}>
              {(x.level_score ?? 99) <= 3 && <i className="ax-book-flag" title={WORDS[lang].needs} />}
              {d !== null && d <= 30 && <em className="ax-book-exam">{d === 0 ? (lang === 'ar' ? 'اليوم' : 'TODAY') : `${d}${lang === 'ar' ? ' يوم' : 'D'}`}</em>}
              <span className="ax-book-title" dir="auto">{x.title}</span>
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
