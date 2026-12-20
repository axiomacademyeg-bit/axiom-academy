import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, MessageSquare, Paperclip } from 'lucide-react'
import { downloadTutorFile } from '../../lib/supabase'
import { Link } from '../../lib/router'
import { showNotes } from '../notes'
import { call, useT, type Material } from './api'

type StudentSession = {
  id: string
  code: string | null
  subject: string | null
  at: string
  duration: number
  notes: string | null
  files: Material[]
}

type StudentRow = {
  id: string
  name: string
  subjects: { id: string; title: string; course_code: string | null }[]
  session_count: number
  last_at: string | null
  chat_thread_id: string | null
  sessions: StudentSession[]
}

export default function Students({ studentId }: { studentId?: string | null }) {
  const { s, locale } = useT()
  const [rows, setRows] = useState<StudentRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [fileError, setFileError] = useState(false)

  useEffect(() => {
    let active = true
    void call<{ students: StudentRow[] }>({ action: 'students' }).then(({ data }) => {
      if (!active) return
      if (data?.students) {
        setRows(data.students)
        setFailed(false)
      } else {
        setFailed(true)
      }
    })
    return () => { active = false }
  }, [])

  const fmtDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '—'

  if (failed) return <p className="tutor-notice bad" role="alert">{s.loadError}</p>
  if (rows === null) return <p className="tutor-empty">{s.loading}</p>

  if (studentId) {
    const st = rows.find((r) => r.id === studentId)
    if (!st) {
      return (
        <div>
          <Link href="/tutor/students" className="tutor-back"><ArrowLeft size={16} className="flip" aria-hidden /> {s.studentsBack}</Link>
          <p className="tutor-empty">{s.studentsNotFound}</p>
        </div>
      )
    }
    const chatHref = st.chat_thread_id ? `/tutor/questions?open=${st.chat_thread_id}` : '/tutor/questions'
    return (
      <div className="tutor-home">
        <Link href="/tutor/students" className="tutor-back"><ArrowLeft size={16} className="flip" aria-hidden /> {s.studentsBack}</Link>
        <section className="tutor-card">
          <div className="tutor-card-head">
            <h2 dir="auto">{st.name}</h2>
            <Link href={chatHref} className="btn sm primary"><MessageSquare size={14} aria-hidden /> {s.studentsOpenChat}</Link>
          </div>
          {st.subjects.length > 0 && (
            <div className="tutor-section">
              <h3>{s.studentsSubjects}</h3>
              <ul className="paper-tags">
                {st.subjects.map((sub) => (
                  <li key={sub.id}><span className="tutor-state"><bdi>{sub.title}</bdi>{sub.course_code ? <small dir="ltr"> {sub.course_code}</small> : null}</span></li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="tutor-card">
          <div className="tutor-card-head">
            <h2>{s.studentsHistory} ({st.sessions.length})</h2>
          </div>
          {fileError && <p className="hint red" role="alert">{s.err.download}</p>}
          <div className="tutor-mini-list">
            {st.sessions.map((x) => (
              <div key={x.id} className="tutor-student-session">
                <div className="tutor-card-head">
                  <Link href={`/tutor/sessions/${x.id}`} className="ink-link">
                    <b dir="auto">{x.subject ?? '—'}</b>{x.code ? <small dir="ltr"> · {x.code}</small> : null}
                  </Link>
                  <small className="hint">{fmtDate(x.at)} · {x.duration} {s.min}</small>
                </div>
                {showNotes(x.notes) && <p dir="auto" className="tutor-text">{showNotes(x.notes)}</p>}
                {x.files.length > 0 && (
                  <ul className="paper-tags">
                    {x.files.map((f) => (
                      <li key={f.id}>
                        <button type="button" onClick={() => { setFileError(false); downloadTutorFile(x.id, f).catch(() => setFileError(true)) }}>
                          <Paperclip size={13} aria-hidden />
                          <span className="truncate" dir="auto">{f.name}</span>
                          {f.from_tutor && <em className="tag-tutor">{s.fromTutorTag}</em>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    )
  }

  return (
    <section className="tutor-card">
      <div className="tutor-card-head">
        <h2>{s.studentsTitle} ({rows.length})</h2>
      </div>
      <p className="hint">{s.studentsSub}</p>
      {rows.length === 0 ? (
        <p className="tutor-empty">{s.studentsEmpty}</p>
      ) : (
        <div className="tutor-mini-list">
          {rows.map((st) => (
            <Link key={st.id} href={`/tutor/students/${st.id}`} className="tutor-mini">
              <div className="grow">
                <b dir="auto">{st.name}</b>
                <small>
                  {st.subjects.map((sub) => sub.title).join(', ') || '—'} · {st.session_count} {st.session_count === 1 ? s.studentsOneSession : s.studentsSessions} · {s.studentsLast}: {fmtDate(st.last_at)}
                </small>
              </div>
              <ChevronRight size={16} className="flip" aria-hidden />
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}
