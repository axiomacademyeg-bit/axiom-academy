import { useCallback, useEffect, useState, type ChangeEvent } from 'react'
import { ArrowDown, ArrowUp, Copy, Plus, Upload } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import type { Course, CourseAnswer, CourseEarning, CoursePayout, CourseQuestion, CourseSection, Lecture, Database } from '../../lib/database.types'
import { useT } from './api'
import './course-studio.css'

const copy = {
  en: {
    create: 'Create a course', title: 'Title', slug: 'URL slug', subtitle: 'One-line promise', description: 'About this course',
    learn: 'What students will learn (one per line)', requirements: 'Requirements (one per line)', language: 'Language', level: 'Level',
    price: 'Suggested price (EGP)', cover: 'Cover image (16:9)', save: 'Save draft', saved: 'Saved', review: 'Submit for review',
    submitted: 'Sent for review', rejected: 'Review note', section: 'Add section', sectionTitle: 'Section title', lecture: 'Add lesson',
    lessonTitle: 'Lesson title', type: 'Type', preview: 'Free preview', uploadVideo: 'Upload MP4', uploadPdf: 'Attach PDF',
    body: 'Lesson text', reorder: 'Move', empty: 'No courses yet.', loading: 'Loading...', error: 'Could not save. Try again.',
    errMp4: 'Only MP4 video files are allowed.', errVideoSize: 'Video exceeds the 5 GB limit.',
    inReview: 'Waiting for admin review', published: 'Published. Ask admin to reopen it for edits.', progress: 'Uploading',
    name: 'Course name', choose: 'Choose a course', noLessons: 'Add a section and lessons before sending for review.',
    video: 'Video', pdf: 'PDF', text: 'Text', refLink: 'Your referral link', copyLink: 'Copy link', copied: 'Copied',
    earnings: 'Course earnings', earnedTotal: 'Earned', pending: 'Pending', paidOut: 'Paid out',
    qaTitle: 'Course Q&A', qaEmpty: 'No student questions yet.', reply: 'Reply', replyPlaceholder: 'Write an answer (no contact info or prices)',
    filterBlocked: 'Blocked: do not share phone numbers, emails, links, or discuss prices.',
  },
  ar: {
    create: 'اعمل كورس جديد', title: 'اسم الكورس', slug: 'رابط الكورس', subtitle: 'وصف في سطر', description: 'عن الكورس',
    learn: 'الطالب هيتعلم إيه (كل نقطة في سطر)', requirements: 'المتطلبات (كل نقطة في سطر)', language: 'اللغة', level: 'المستوى',
    price: 'السعر المقترح بالجنيه', cover: 'صورة الغلاف (16:9)', save: 'احفظ المسودة', saved: 'اتحفظ', review: 'ابعت للمراجعة',
    submitted: 'اتبعت للمراجعة', rejected: 'ملاحظة المراجعة', section: 'أضف قسم', sectionTitle: 'اسم القسم', lecture: 'أضف درس',
    lessonTitle: 'اسم الدرس', type: 'النوع', preview: 'معاينة مجانية', uploadVideo: 'ارفع MP4', uploadPdf: 'أرفق PDF',
    body: 'نص الدرس', reorder: 'حرّك', empty: 'لسه معندكش كورسات.', loading: 'بنحمّل...', error: 'ما اتحفظش. جرّب تاني.',
    errMp4: 'الملفات المسموحة للفيديو هي MP4 فقط.', errVideoSize: 'حجم الفيديو أكبر من الحد الأقصى (5 جيجا).',
    inReview: 'في انتظار مراجعة الإدارة', published: 'الكورس منشور. كلّم الإدارة لو عايز تعدّل.', progress: 'جارٍ الرفع',
    name: 'اسم الكورس', choose: 'اختار كورس', noLessons: 'أضف قسم ودروس قبل ما تبعته للمراجعة.',
    video: 'فيديو', pdf: 'PDF', text: 'نص', refLink: 'رابط الإحالة الخاص بك', copyLink: 'انسخ الرابط', copied: 'اتنسخ',
    earnings: 'أرباح الكورسات', earnedTotal: 'الإجمالي', pending: 'معلّق', paidOut: 'مدفوع',
    qaTitle: 'أسئلة الطلاب', qaEmpty: 'مفيش أسئلة لسه.', reply: 'رد', replyPlaceholder: 'اكتب إجابة (بدون بيانات تواصل أو أسعار)',
    filterBlocked: 'الرسالة اتمنعت: ممنوع مشاركة بيانات تواصل أو روابط أو الكلام في الأسعار.',
  },
} as const

const MAX_VIDEO_BYTES = 5 * 1024 ** 3

async function makeOgVariant(file: File): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = 1200; canvas.height = 630
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const targetRatio = 1200 / 630
    const srcRatio = bmp.width / bmp.height
    let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height
    if (srcRatio > targetRatio) { sw = bmp.height * targetRatio; sx = (bmp.width - sw) / 2 }
    else { sh = bmp.width / targetRatio; sy = (bmp.height - sh) / 2 }
    ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, 1200, 630)
    bmp.close()
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  } catch { return null }
}

export default function CourseStudio() {
  const { lang } = useT(); const t = copy[lang]; const { profile } = useAuth()
  const [courses, setCourses] = useState<Course[]>([]); const [selected, setSelected] = useState<string | null>(null)
  const [sections, setSections] = useState<CourseSection[]>([]); const [lectures, setLectures] = useState<Lecture[]>([])
  const [newTitle, setNewTitle] = useState(''); const [newSlug, setNewSlug] = useState(''); const [sectionTitle, setSectionTitle] = useState('')
  const [lessonTitle, setLessonTitle] = useState(''); const [lessonType, setLessonType] = useState<'video' | 'pdf' | 'text'>('video'); const [sectionId, setSectionId] = useState('')
  const [message, setMessage] = useState(''); const [loading, setLoading] = useState(true); const [uploading, setUploading] = useState<Record<string, number>>({})
  const [copiedRef, setCopiedRef] = useState(false)
  const [earnings, setEarnings] = useState<CourseEarning[]>([])
  const [payouts, setPayouts] = useState<CoursePayout[]>([])
  const [questions, setQuestions] = useState<CourseQuestion[]>([])
  const [answers, setAnswers] = useState<CourseAnswer[]>([])
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    if (!profile) return
    const [{ data }, { data: earn }, { data: pay }] = await Promise.all([
      supabase.from('courses').select('*').eq('instructor_id', profile.id).order('created_at', { ascending: false }),
      supabase.from('course_earnings').select('*').eq('instructor_id', profile.id).order('created_at', { ascending: false }),
      supabase.from('course_payouts').select('*').eq('instructor_id', profile.id).order('paid_at', { ascending: false }).limit(20),
    ])
    setCourses((data ?? []) as Course[])
    setEarnings((earn ?? []) as CourseEarning[])
    setPayouts((pay ?? []) as CoursePayout[])
    setSelected((current) => current ?? data?.[0]?.id ?? null)
    setLoading(false)
  }, [profile])

  useEffect(() => { const timer = setTimeout(() => { void load() }, 0); return () => clearTimeout(timer) }, [load])
  const course = courses.find((c) => c.id === selected)

  const refreshContent = useCallback(async (id: string) => {
    const [a, b, q] = await Promise.all([
      supabase.from('course_sections').select('*').eq('course_id', id).order('position'),
      supabase.from('lectures').select('id,section_id,course_id,title,type,position,duration_seconds,is_preview,created_at,updated_at').eq('course_id', id).order('position'),
      supabase.from('course_questions').select('*').eq('course_id', id).order('created_at', { ascending: false }),
    ])
    setSections((a.data ?? []) as CourseSection[])
    setLectures((b.data ?? []) as Lecture[])
    const qList = (q.data ?? []) as CourseQuestion[]
    setQuestions(qList)
    if (qList.length) {
      const { data: ans } = await supabase.from('course_answers').select('*').in('question_id', qList.map((x) => x.id)).order('created_at', { ascending: true })
      setAnswers((ans ?? []) as CourseAnswer[])
    } else setAnswers([])
    setSectionId((old) => old || a.data?.[0]?.id || '')
  }, [])

  useEffect(() => { if (selected) { const timer = setTimeout(() => { void refreshContent(selected) }, 0); return () => clearTimeout(timer) } }, [selected, refreshContent])

  const create = async () => {
    if (!profile || !newTitle.trim() || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(newSlug)) return setMessage(t.error)
    const { data, error } = await supabase.from('courses').insert({ title: newTitle.trim(), slug: newSlug, instructor_id: profile.id }).select('id').single()
    if (error || !data) return setMessage(t.error)
    setNewTitle(''); setNewSlug(''); await load(); setSelected(data.id)
  }

  const save = async (field: keyof Course, value: string | number | string[] | boolean | null) => {
    if (!course || course.status !== 'draft') return
    const patch = { [field]: value } as Database['public']['Tables']['courses']['Update']
    const { error } = await supabase.from('courses').update(patch).eq('id', course.id)
    setMessage(error ? t.error : t.saved)
    if (!error) void load()
  }

  const addSection = async () => {
    if (!course || !sectionTitle.trim()) return
    const { error } = await supabase.from('course_sections').insert({ course_id: course.id, title: sectionTitle.trim(), position: sections.length })
    setMessage(error ? t.error : t.saved)
    if (!error) { setSectionTitle(''); void refreshContent(course.id) }
  }

  const addLecture = async () => {
    if (!course || !sectionId || !lessonTitle.trim()) return
    const { error } = await supabase.from('lectures').insert({ course_id: course.id, section_id: sectionId, title: lessonTitle.trim(), type: lessonType, position: lectures.filter((l) => l.section_id === sectionId).length })
    setMessage(error ? t.error : t.saved)
    if (!error) { setLessonTitle(''); void refreshContent(course.id) }
  }

  const move = async (lecture: Lecture, direction: -1 | 1) => {
    if (!course) return
    const group = lectures.filter((l) => l.section_id === lecture.section_id)
    const index = group.findIndex((l) => l.id === lecture.id)
    const other = group[index + direction]
    if (!other) return
    await Promise.all([
      supabase.from('lectures').update({ position: other.position }).eq('id', lecture.id),
      supabase.from('lectures').update({ position: lecture.position }).eq('id', other.id),
    ])
    void refreshContent(course.id)
  }

  const uploadCover = async (file: File) => {
    if (!course || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) return setMessage(t.error)
    const id = crypto.randomUUID()
    const path = `${course.id}/${id}-${file.name.replace(/[^\w.-]/g, '_')}`
    const { error } = await supabase.storage.from('course-covers').upload(path, file, { contentType: file.type })
    if (error) return setMessage(t.error)
    let ogPath: string | null = null
    const ogBlob = await makeOgVariant(file)
    if (ogBlob) {
      const candidate = `${course.id}/og-${id}.jpg`
      const up = await supabase.storage.from('course-covers').upload(candidate, ogBlob, { contentType: 'image/jpeg' })
      if (!up.error) ogPath = candidate
    }
    const patch = { cover_path: path, ...(ogPath ? { og_cover_path: ogPath } : {}) } as Database['public']['Tables']['courses']['Update']
    const res = await supabase.from('courses').update(patch).eq('id', course.id)
    setMessage(res.error ? t.error : t.saved)
    if (!res.error) void load()
  }

  const uploadPdf = async (lecture: Lecture, file: File) => {
    if (!course || file.type !== 'application/pdf' || file.size > 50 * 1024 * 1024) return setMessage(t.error)
    const path = `${course.id}/${lecture.id}/${crypto.randomUUID()}.pdf`
    const sent = await supabase.storage.from('course-files').upload(path, file, { contentType: file.type })
    if (sent.error) return setMessage(t.error)
    const { error } = await supabase.functions.invoke('course-upload', { body: { action: 'attach_pdf', course_id: course.id, lecture_id: lecture.id, path } })
    setMessage(error ? t.error : t.saved)
  }

  const uploadVideo = async (lecture: Lecture, file: File) => {
    if (!course) return
    if (file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name)) return setMessage(t.errMp4)
    if (file.size <= 0 || file.size > MAX_VIDEO_BYTES) return setMessage(t.errVideoSize)
    const key = `ax_course_upload_${lecture.id}_${file.size}`
    const saved = localStorage.getItem(key)
    let uploadUrl = saved || ''
    let offset = 0
    if (!uploadUrl) {
      const { data, error } = await supabase.functions.invoke<{ uploadUrl: string }>('course-upload', {
        body: { action: 'start_video', course_id: course.id, lecture_id: lecture.id, name: file.name, size: file.size },
      })
      if (error || !data) return setMessage(t.error)
      uploadUrl = data.uploadUrl
      localStorage.setItem(key, uploadUrl)
    } else {
      const probe = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes */${file.size}` } }).catch(() => null)
      offset = probe?.headers.get('Range') ? Number(probe.headers.get('Range')!.split('-').at(-1)) + 1 : 0
    }
    setUploading((prev) => ({ ...prev, [lecture.id]: Math.round((offset / file.size) * 100) }))
    let driveId = ''
    while (offset < file.size) {
      const end = Math.min(offset + 8 * 1024 * 1024, file.size)
      const result = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${file.size}` }, body: file.slice(offset, end) }).catch(() => null)
      if (!result || (result.status !== 308 && !result.ok)) return setMessage(t.error)
      if (result.ok) driveId = ((await result.json()) as { id: string }).id
      offset = end
      setUploading((prev) => ({ ...prev, [lecture.id]: Math.round((offset / file.size) * 100) }))
    }
    if (!driveId) return setMessage(t.error)
    const { error } = await supabase.functions.invoke('course-upload', { body: { action: 'finish_video', course_id: course.id, lecture_id: lecture.id, drive_id: driveId } })
    if (error) return setMessage(t.error)
    localStorage.removeItem(key)
    setMessage(t.saved)
  }

  const submit = async () => {
    if (!course || !sections.length || !lectures.length) return setMessage(t.noLessons)
    const { error } = await supabase.functions.invoke('course-admin', { body: { action: 'submit_course', course_id: course.id } })
    setMessage(error ? t.error : t.submitted)
    if (!error) void load()
  }

  const refUrl = course && profile?.referral_code ? `https://axiomacademyeg.com/courses/${course.slug}?ref=${profile.referral_code}` : null
  const copyRef = async () => {
    if (!refUrl) return
    try { await navigator.clipboard.writeText(refUrl); setCopiedRef(true); setTimeout(() => setCopiedRef(false), 2000) }
    catch { setMessage(refUrl) }
  }

  const replyToQuestion = async (questionId: string) => {
    if (!course) return
    const body = (replyDraft[questionId] ?? '').trim()
    if (body.length < 2) return
    const { data, error } = await supabase.functions.invoke<{ ok?: boolean; error?: string }>('course-community', {
      body: { action: 'post_answer', question_id: questionId, body },
    })
    if (error || !data?.ok) {
      setMessage(data?.error === 'contact_or_price_blocked' || error?.message?.includes('422') ? t.filterBlocked : t.error)
      return
    }
    setReplyDraft((prev) => ({ ...prev, [questionId]: '' }))
    setMessage(t.saved)
    void refreshContent(course.id)
  }

  const activeEarnings = earnings.filter((e) => e.status !== 'reversed')
  const totalEarned = activeEarnings.reduce((sum, e) => sum + Number(e.net_egp), 0)
  const pendingEarned = earnings.filter((e) => e.status === 'pending').reduce((sum, e) => sum + Number(e.net_egp), 0)
  const paidEarned = earnings.filter((e) => e.status === 'paid').reduce((sum, e) => sum + Number(e.net_egp), 0)

  return (
    <div className="cs-page">
      <div className="cs-create">
        <input aria-label={t.name} placeholder={t.name} value={newTitle} onChange={(e) => { setNewTitle(e.target.value); setNewSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')) }} />
        <input aria-label={t.slug} placeholder={t.slug} value={newSlug} onChange={(e) => setNewSlug(e.target.value)} />
        <button type="button" onClick={() => void create()}><Plus size={16} aria-hidden />{t.create}</button>
      </div>
      {message && <p role="status" className="cs-notice">{message}</p>}
      <section className="cs-section" aria-label={t.earnings} style={{ marginBottom: 20 }}>
        <h3>{t.earnings}</h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, padding: 14 }}>
          <span><small>{t.earnedTotal}: </small><b>{totalEarned.toFixed(2)} EGP</b></span>
          <span><small>{t.pending}: </small><b>{pendingEarned.toFixed(2)} EGP</b></span>
          <span><small>{t.paidOut}: </small><b>{paidEarned.toFixed(2)} EGP</b></span>
        </div>
        {payouts.length > 0 && (
          <div style={{ padding: '0 14px 14px', display: 'grid', gap: 6 }}>
            {payouts.slice(0, 5).map((p) => (
              <small key={p.id}>{p.paid_at.slice(0, 10)} · {Number(p.amount_egp).toFixed(2)} EGP{p.reference ? ` · ${p.reference}` : ''}</small>
            ))}
          </div>
        )}
      </section>
      {loading ? <p>{t.loading}</p> : !courses.length ? <p>{t.empty}</p> : <>
        <div className="cs-choose">
          {courses.map((c) => <button type="button" key={c.id} className={selected === c.id ? 'active' : ''} onClick={() => setSelected(c.id)}>{c.title}<small>{c.status}</small></button>)}
        </div>
        {course && (
          <div className="cs-editor" key={course.id}>
            <div className="cs-main">
              {course.rejection_note && <p className="cs-rejected">{t.rejected}: {course.rejection_note}</p>}
              {course.status !== 'draft' && <p>{course.status === 'in_review' ? t.inReview : t.published}</p>}
              {refUrl && (
                <div className="cs-ref">
                  <small>{t.refLink}</small>
                  <code dir="ltr">{refUrl}</code>
                  <button type="button" onClick={() => void copyRef()}><Copy size={15} aria-hidden />{copiedRef ? t.copied : t.copyLink}</button>
                </div>
              )}
              <div className="cs-fields">
                <label>{t.title}<input defaultValue={course.title} disabled={course.status !== 'draft'} onBlur={(e) => void save('title', e.target.value)} /></label>
                <label>{t.subtitle}<input defaultValue={course.subtitle} disabled={course.status !== 'draft'} onBlur={(e) => void save('subtitle', e.target.value)} /></label>
                <label>{t.description}<textarea defaultValue={course.description} disabled={course.status !== 'draft'} onBlur={(e) => void save('description', e.target.value)} /></label>
                <label>{t.learn}<textarea defaultValue={course.learning_points.join('\n')} disabled={course.status !== 'draft'} onBlur={(e) => void save('learning_points', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} /></label>
                <label>{t.requirements}<textarea defaultValue={course.requirements.join('\n')} disabled={course.status !== 'draft'} onBlur={(e) => void save('requirements', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} /></label>
                <label>{t.language}<select defaultValue={course.language} disabled={course.status !== 'draft'} onChange={(e) => void save('language', e.target.value)}><option value="ar">العربية</option><option value="en">English</option></select></label>
                <label>{t.level}<select defaultValue={course.level} disabled={course.status !== 'draft'} onChange={(e) => void save('level', e.target.value)}><option value="all">All</option><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></label>
                <label>{t.price}<input type="number" min="0" defaultValue={course.price_egp} disabled={course.status !== 'draft'} onBlur={(e) => void save('price_egp', Number(e.target.value))} /></label>
                <label>{t.cover}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={course.status !== 'draft'} onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) void uploadCover(f) }} /></label>
              </div>
              <h2>{t.section}</h2>
              {sections.map((s) => (
                <section className="cs-section" key={s.id}>
                  <h3>{s.title}</h3>
                  {lectures.filter((l) => l.section_id === s.id).map((l) => (
                    <div className="cs-lesson" key={l.id}>
                      <div><b>{l.title}</b><small>{t[l.type]} · {l.duration_seconds}s</small></div>
                      {course.status === 'draft' && (
                        <div className="cs-controls">
                          <button type="button" aria-label={`${t.reorder} ↑`} onClick={() => void move(l, -1)}><ArrowUp size={16} aria-hidden /></button>
                          <button type="button" aria-label={`${t.reorder} ↓`} onClick={() => void move(l, 1)}><ArrowDown size={16} aria-hidden /></button>
                          <label>{t.preview}<input type="checkbox" defaultChecked={l.is_preview} onChange={(e) => void supabase.from('lectures').update({ is_preview: e.target.checked }).eq('id', l.id)} /></label>
                          {l.type === 'video' && <label className="cs-upload"><Upload size={14} aria-hidden />{t.uploadVideo}<input type="file" accept="video/mp4" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadVideo(l, f) }} /></label>}
                          {l.type === 'pdf' && <label className="cs-upload"><Upload size={14} aria-hidden />{t.uploadPdf}<input type="file" accept="application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadPdf(l, f) }} /></label>}
                          {l.type === 'text' && <TextEditor lecture={l} label={t.body} />}
                        </div>
                      )}
                      {uploading[l.id] != null && <div style={{ width: '100%' }}><small>{t.progress}: {uploading[l.id]}%</small><progress value={uploading[l.id]} max="100" aria-label={t.progress} /></div>}
                    </div>
                  ))}
                </section>
              ))}
              {course.status === 'draft' && <>
                <div className="cs-add"><input aria-label={t.sectionTitle} placeholder={t.sectionTitle} value={sectionTitle} onChange={(e) => setSectionTitle(e.target.value)} /><button type="button" onClick={() => void addSection()}>{t.section}</button></div>
                <div className="cs-add">
                  <select aria-label={t.section} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>{sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select>
                  <input aria-label={t.lessonTitle} placeholder={t.lessonTitle} value={lessonTitle} onChange={(e) => setLessonTitle(e.target.value)} />
                  <select aria-label={t.type} value={lessonType} onChange={(e) => setLessonType(e.target.value as 'video' | 'pdf' | 'text')}><option value="video">{t.video}</option><option value="pdf">{t.pdf}</option><option value="text">{t.text}</option></select>
                  <button type="button" onClick={() => void addLecture()}>{t.lecture}</button>
                </div>
                <button type="button" className="cs-submit" onClick={() => void submit()}>{t.review}</button>
              </>}
              <h2>{t.qaTitle}</h2>
              {questions.length === 0 ? <p>{t.qaEmpty}</p> : questions.map((q) => (
                <section className="cs-section" key={q.id}>
                  <h3>{q.author_name} · {q.created_at.slice(0, 10)}</h3>
                  <div style={{ padding: 14, display: 'grid', gap: 10 }}>
                    <p style={{ margin: 0 }}>{q.body}</p>
                    {answers.filter((a) => a.question_id === q.id).map((a) => (
                      <div key={a.id} style={{ borderInlineStart: '1px solid #4a4a46', paddingInlineStart: 12 }}>
                        <small>{a.author_name}</small>
                        <p style={{ margin: '4px 0 0' }}>{a.body}</p>
                      </div>
                    ))}
                    <div className="cs-add" style={{ marginTop: 0 }}>
                      <input aria-label={t.replyPlaceholder} placeholder={t.replyPlaceholder} value={replyDraft[q.id] ?? ''} onChange={(e) => setReplyDraft((prev) => ({ ...prev, [q.id]: e.target.value }))} />
                      <button type="button" onClick={() => void replyToQuestion(q.id)}>{t.reply}</button>
                    </div>
                  </div>
                </section>
              ))}
            </div>
          </div>
        )}
      </>}
    </div>
  )
}

function TextEditor({ lecture, label }: { lecture: Lecture; label: string }) {
  const [body, setBody] = useState(''); const [ready, setReady] = useState(false)
  useEffect(() => { let live = true; supabase.functions.invoke<{ body: string }>('course-content', { body: { lecture_id: lecture.id } }).then(({ data }) => { if (live) { setBody(data?.body ?? ''); setReady(true) } }); return () => { live = false } }, [lecture.id])
  return ready ? <label className="cs-text">{label}<textarea value={body} onChange={(e) => setBody(e.target.value)} onBlur={() => { void supabase.from('lectures').update({ body }).eq('id', lecture.id) }} /></label> : null
}
