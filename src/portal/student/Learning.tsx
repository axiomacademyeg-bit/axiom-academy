import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, List, PlayCircle, CheckCircle2 } from 'lucide-react'
import { Link, usePath } from '../../lib/router'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { useI18n } from '../i18n'
import { courseStrings } from '../courses/strings'
import type { Course, CourseSection, Lecture, LectureProgress } from '../../lib/database.types'
import '../courses/courses.css'

const media = 'https://media.axiomacademyeg.com'
const cover = (path: string | null) => path ? supabase.storage.from('course-covers').getPublicUrl(path).data.publicUrl : null

function CourseVideo({ lecture, resume, onProgress }: { lecture: Lecture; resume: number; onProgress: (seconds: number) => void }) {
  const { profile } = useAuth()
  const { lang } = useI18n(); const t = courseStrings[lang]
  const video = useRef<HTMLVideoElement>(null); const [src, setSrc] = useState(''); const [error, setError] = useState(false)
  const channel = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    let live = true
    const issue = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const r = await fetch(`${media}/course-token`, { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ lecture_id: lecture.id }) })
      if (!r.ok) throw new Error('denied')
      const data = await r.json() as { url: string }
      if (live) { const at = video.current?.currentTime ?? resume; const playing = video.current ? !video.current.paused : false; setSrc(data.url); requestAnimationFrame(() => { if (video.current) { video.current.currentTime = at; if (playing) void video.current.play() } }) }
    }
    void issue().catch(() => { if (live) setError(true) })
    const timer = setInterval(() => { void issue().catch(() => {}) }, 8 * 60_000)
    return () => { live = false; clearInterval(timer) }
  }, [lecture.id, resume])
  useEffect(() => { const bc = new BroadcastChannel('axiom-course-playback'); channel.current = bc; bc.onmessage = () => video.current?.pause(); return () => { bc.close(); channel.current = null } }, [])
  useEffect(() => { const timer = setInterval(() => { if (video.current && !video.current.paused) onProgress(video.current.currentTime) }, 15_000); return () => clearInterval(timer) }, [onProgress])
  if (error) return <div className="cl-video-error">{t.playbackError}</div>
  return <div className="cl-video"><video ref={video} src={src} controls controlsList="nodownload" disablePictureInPicture onContextMenu={(e) => e.preventDefault()} onLoadedMetadata={() => { if (video.current && resume) video.current.currentTime = resume }} onPlay={() => channel.current?.postMessage({ lecture: lecture.id })} onPause={() => { if (video.current) onProgress(video.current.currentTime) }} aria-label={lecture.title} /><span className="ax-wm">{profile?.full_name || profile?.email || 'AXIOM'} · {(profile?.phone ?? '').slice(-4)}</span></div>
}

export default function Learning() {
  const path = usePath(); const slug = path.match(/^\/dashboard\/learning\/([a-z0-9-]+)$/)?.[1]
  const { session } = useAuth(); const { lang } = useI18n(); const t = courseStrings[lang]
  const [courses, setCourses] = useState<Course[]>([]); const [sections, setSections] = useState<CourseSection[]>([]); const [lectures, setLectures] = useState<Lecture[]>([]); const [progress, setProgress] = useState<LectureProgress[]>([])
  const [active, setActive] = useState<string | null>(null); const [drawer, setDrawer] = useState(false); const [content, setContent] = useState<{ lectureId: string; type: 'text' | 'pdf'; body?: string; url?: string } | null>(null)
  const [busy, setBusy] = useState(true); const [error, setError] = useState(false)
  useEffect(() => { if (!session) return; let live = true; void (async () => {
    const { data: enrolled, error: e } = await supabase.from('enrollments').select('course_id').eq('student_id', session.user.id)
    if (e) { if (live) { setBusy(false); setError(true) } return }
    const ids = (enrolled ?? []).map((x) => x.course_id)
    if (!ids.length) { if (live) { setCourses([]); setBusy(false) } return }
    const { data, error: ce } = await supabase.from('courses').select('*').in('id', ids)
    if (live) { setCourses((data ?? []) as Course[]); setError(Boolean(ce)); setBusy(false) }
  })(); return () => { live = false } }, [session])
  const course = courses.find((c) => c.slug === slug)
  useEffect(() => { if (!course || !session) return; let live = true; void Promise.all([
    supabase.from('course_sections').select('*').eq('course_id', course.id).order('position'),
    supabase.from('lectures').select('id,section_id,course_id,title,type,position,duration_seconds,is_preview,created_at,updated_at').eq('course_id', course.id).order('position'),
    supabase.from('lecture_progress').select('*').eq('student_id', session.user.id),
  ]).then(([a, b, c]) => { if (!live) return; setSections((a.data ?? []) as CourseSection[]); const list = (b.data ?? []) as Lecture[]; setLectures(list); setProgress((c.data ?? []) as LectureProgress[]); setActive((current) => current ?? list.find((l) => !(c.data ?? []).some((p) => p.lecture_id === l.id && p.completed_at))?.id ?? list[0]?.id ?? null) }); return () => { live = false } }, [course, session])
  const lecture = lectures.find((l) => l.id === active); const idx = lectures.findIndex((l) => l.id === active)
  useEffect(() => { if (!lecture || lecture.type === 'video') return; let live = true; supabase.functions.invoke<{ type: 'text' | 'pdf'; body?: string; url?: string }>('course-content', { body: { lecture_id: lecture.id } }).then(({ data, error: e }) => { if (live) { setContent(e || !data ? null : { ...data, lectureId: lecture.id }); setError(Boolean(e)) } }); return () => { live = false } }, [lecture])
  const save = async (position: number, complete = false) => { if (!lecture) return; const { data } = await supabase.functions.invoke<{ completed: boolean; seconds_watched: number; position_seconds: number }>('course-progress', { body: { lecture_id: lecture.id, position_seconds: position, complete } }); if (data) setProgress((rows) => [...rows.filter((x) => x.lecture_id !== lecture.id), { student_id: session?.user.id ?? '', lecture_id: lecture.id, seconds_watched: data.seconds_watched, position_seconds: data.position_seconds, completed_at: data.completed ? new Date().toISOString() : null, updated_at: new Date().toISOString() }]) }
  if (busy) return <div className="cl-state">{t.loading}</div>
  if (error) return <div className="cl-state">{t.error}</div>
  if (!slug) return <div className="cl-wrap"><div className="page-head"><h1>{t.myCourses}</h1></div>{courses.length ? <div className="cl-grid">{courses.map((c) => <Link href={`/dashboard/learning/${c.slug}`} className="cl-course" key={c.id}>{cover(c.cover_path) && <img src={cover(c.cover_path)!} alt="" width="480" height="270" loading="lazy" />}<div><h2>{c.title}</h2><span>{t.resume} →</span></div></Link>)}</div> : <p>{t.noCourses} <Link href="/courses">{t.catalog}</Link></p>}</div>
  if (!course) return <div className="cl-state">{t.noCourses}</div>
  return <div className="cl-wrap"><div className="cl-head"><Link href="/dashboard/learning">← {t.myCourses}</Link><h1>{course.title}</h1><button className="cl-list-toggle" onClick={() => setDrawer(true)}><List size={18} />{t.lessonList}</button></div><div className="cl-layout"><div className="cl-main">{lecture ? <>{lecture.type === 'video' ? <CourseVideo key={lecture.id} lecture={lecture} resume={progress.find((p) => p.lecture_id === lecture.id)?.position_seconds ?? 0} onProgress={(n) => { void save(n) }} /> : lecture.type === 'pdf' ? content?.lectureId === lecture.id && content.url ? <iframe title={lecture.title} src={content.url} className="cl-pdf" /> : <div className="cl-state">{t.loading}</div> : <article className="cl-text">{content?.lectureId === lecture.id ? content.body : t.loading}</article>}<div className="cl-lesson-info"><p>{idx + 1} / {lectures.length}</p><h2>{lecture.title}</h2><div className="cl-actions"><button disabled={idx <= 0} onClick={() => setActive(lectures[idx - 1].id)}><ChevronLeft size={18} />{t.previousLesson}</button>{lecture.type !== 'video' && <button onClick={() => void save(0, true)}><CheckCircle2 size={18} />{t.complete}</button>}<button disabled={idx >= lectures.length - 1} onClick={() => setActive(lectures[idx + 1].id)}>{t.nextLesson}<ChevronRight size={18} /></button></div></div></> : <div className="cl-state">{t.empty}</div>}</div><aside className={`cl-sidebar ${drawer ? 'open' : ''}`}><div className="cl-sidebar-head"><h2>{t.lessonList}</h2><button onClick={() => setDrawer(false)} className="cl-list-toggle">{t.close}</button></div>{sections.map((s) => <div className="cl-section" key={s.id}><h3>{s.title}</h3>{lectures.filter((l) => l.section_id === s.id).map((l) => <button className={l.id === active ? 'active' : ''} key={l.id} onClick={() => { setActive(l.id); setDrawer(false) }}>{progress.find((p) => p.lecture_id === l.id)?.completed_at ? <CheckCircle2 size={17} /> : <PlayCircle size={17} />}<span>{l.title}</span></button>)}</div>)}</aside></div></div>
}
