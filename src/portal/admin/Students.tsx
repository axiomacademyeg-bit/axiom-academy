import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, FileText, Mail, MessageCircle, Upload, X } from 'lucide-react'
import { supabase, downloadMaterial, uploadMaterial, ALLOWED_TYPES } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import type { Profile } from '../../lib/database.types'
import { DAY, matches, useCrm, useS } from './data'
import { Avatar, Drawer, Empty, Field, Kpi, PageHeader, Pill, SearchBox } from './ui'

// Numbers on top filter the table to the students behind them (click again to show everyone). Test classes are left out.
const SEGS = ['new', 'never', 'paid', 'week', 'quiet', 'exam'] as const
type Seg = (typeof SEGS)[number]
const TT = {
  en: {
    hint: 'Click any number to show only those students', showing: 'Showing', showAll: 'Show all', classCol: 'Classes',
    next: (d: string) => `Next: ${d}`, last: (d: string) => `Last: ${d}`, none: 'No class yet',
    label: { new: 'New this month', never: 'Never booked', paid: 'Paid', week: 'Class this week', quiet: 'Gone quiet', exam: 'Exam this week' } as Record<Seg, string>,
    hintOf: { new: 'signed up in the last 30 days', never: 'signed up, no class requested', paid: 'paid for at least one class', week: 'class in the next 7 days', quiet: 'had a class, none in 30 days, none booked', exam: 'exam in the next 7 days' } as Record<Seg, string>,
  },
  ar: {
    hint: 'دوس على أي رقم يعرضلك الطلبة دول بس', showing: 'معروض', showAll: 'اعرض الكل', classCol: 'الحصص',
    next: (d: string) => `الجاية: ${d}`, last: (d: string) => `آخر حصة: ${d}`, none: 'لسه مفيش حصص',
    label: { new: 'جداد الشهر ده', never: 'ما حجزوش خالص', paid: 'دفعوا', week: 'عندهم حصة الأسبوع ده', quiet: 'اختفوا', exam: 'عندهم امتحان الأسبوع ده' } as Record<Seg, string>,
    hintOf: { new: 'سجّلوا آخر 30 يوم', never: 'سجّلوا وما طلبوش ولا حصة', paid: 'دفعوا حصة واحدة على الأقل', week: 'حصة في الـ7 أيام الجاية', quiet: 'خدوا حصص، ومفيش حصة آخر 30 يوم ولا حاجة محجوزة', exam: 'امتحان في الـ7 أيام الجاية' } as Record<Seg, string>,
  },
}

const sizeLabel = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)

export default function Students() {
  const { s, lang, fmtDate } = useS()
  const { data, nameOf } = useCrm()
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open'))  // deep link from the Overview drill-down
  const T = TT[lang === 'ar' ? 'ar' : 'en']
  const [seg, setSeg] = useState<Seg | null>(null)
  const [now] = useState(() => Date.now())

  // Per student: classes (any status), paid ones, the next booked class and the last finished one.
  const facts = useMemo(() => {
    const m = new Map<string, { booked: number; paid: number; next: string | null; last: string | null; recent: boolean }>()
    for (const x of data.sessions) {
      if (x.is_test) continue
      const a = m.get(x.student_id) ?? { booked: 0, paid: 0, next: null, last: null, recent: false }
      const at = new Date(x.starts_at).getTime()
      a.booked += 1
      if (x.payment_state === 'paid') a.paid += 1
      if (x.status === 'scheduled' && at >= now && (!a.next || at < new Date(a.next).getTime())) a.next = x.starts_at
      if (x.status === 'completed' && at <= now) { if (!a.last || at > new Date(a.last).getTime()) a.last = x.starts_at; if (at >= now - 30 * DAY) a.recent = true }
      m.set(x.student_id, a)
    }
    return m
  }, [data.sessions, now])
  const [todayIso] = useState(() => new Date().toISOString().slice(0, 10))
  const [soonIso] = useState(() => new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10))
  const hasExamSoon = (id: string) => data.exams.some((ex) => ex.student_id === id && ex.exam_date >= todayIso && ex.exam_date <= soonIso)
  const inSeg = (p: Profile, k: Seg) => {
    const f = facts.get(p.id)
    if (k === 'new') return new Date(p.created_at).getTime() >= now - 30 * DAY
    if (k === 'never') return !f
    if (k === 'paid') return (f?.paid ?? 0) > 0
    if (k === 'week') return Boolean(f?.next && new Date(f.next).getTime() <= now + 7 * DAY)
    if (k === 'quiet') return Boolean(f?.last && !f.recent && !f.next)
    return hasExamSoon(p.id)
  }
  const all = data.profiles.filter((p) => p.role === 'student')
  const segCount = (k: Seg) => all.filter((p) => inSeg(p, k)).length
  const students = all.filter((p) => matches(q, p.full_name, p.email, p.phone, p.university, p.major, p.country) && (!seg || inSeg(p, seg)))
  const tutorOf = (id: string) => data.assignments.find((a) => a.student_id === id)?.tutor_id ?? null
  const open = data.profiles.find((p) => p.id === openId) ?? null
  const paidCountOf = (id: string) => data.sessions.filter((x) => x.student_id === id && !x.is_test && x.payment_state === 'paid').length
  const tierLabel = (paid: number) => (paid >= 3 ? s.tierLoyal : paid >= 1 ? s.tierActive : s.tierNew)

  return (
    <>
      <PageHeader title={s.students} subtitle={`${students.length} ${s.rows}`} />
      <div className="kpis">
        <Kpi label={s.students} value={all.length} onClick={() => setSeg(null)} active={seg === null} />
        {SEGS.map((k) => <Kpi key={k} label={T.label[k]} value={segCount(k)} hint={T.hintOf[k]} onClick={() => setSeg((x) => (x === k ? null : k))} active={seg === k} />)}
      </div>
      <p className="ax-clickhint muted">{T.hint}</p>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        {seg && <span className="st-seg">{T.showing}: <b>{T.label[seg]}</b> <span dir="ltr">({students.length})</span>
          <button type="button" className="icon" onClick={() => setSeg(null)} aria-label={T.showAll} title={T.showAll}><X size={14} /></button></span>}
      </div>

      <div className="table-wrap">
        {students.length === 0 ? <Empty>{s.nothing}</Empty> : (
          <table className="tbl">
            <thead>
              <tr><th>{s.name}</th><th className="hide-sm">{s.university}</th><th className="hide-md">{s.country}</th><th>{s.tutor}</th><th className="hide-md">{s.subjects}</th><th className="hide-md">{s.files}</th><th className="hide-sm">{T.classCol}</th><th className="hide-sm">{s.joined}</th></tr>
            </thead>
            <tbody>
              {students.map((p) => {
                const tutor = tutorOf(p.id)
                const examSoon = hasExamSoon(p.id)
                const paid = paidCountOf(p.id)
                return (
                  <tr key={p.id} onClick={() => setOpenId(p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenId(p.id)}>
                    <td>
                      <div className="cell-person">
                        <Avatar name={p.full_name || p.email || '?'} />
                        <div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <b dir="auto">{p.full_name || '—'}</b>
                            {examSoon && <Pill value="needs_review" label={`⏰ ${s.examSoonBadge}`} />}
                            {paid >= 1 && <Pill value="paid" label={tierLabel(paid)} />}
                            {(p.free_session_credits ?? 0) > 0 && <Pill value="scheduled" label={`🎁 ${p.free_session_credits}`} />}
                            {p.whatsapp_failed_at && <Pill value="needs_review" label={lang === 'ar' ? '📵 واتساب مش واصل' : '📵 WhatsApp not reaching'} />}
                          </div>
                          <small dir="ltr">{p.email}</small>
                        </div>
                      </div>
                    </td>
                    <td className="hide-sm" dir="auto">{[p.university, p.major].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="hide-md">{p.country ?? '—'}</td>
                    <td><bdi>{tutor ? nameOf(tutor) : <span className="muted">{s.noTutor}</span>}</bdi></td>
                    <td className="hide-md num">{data.subjects.filter((x) => x.student_id === p.id).length}</td>
                    <td className="hide-md num">{data.files.filter((x) => x.student_id === p.id).length}</td>
                    <td className="hide-sm">{(() => { const f = facts.get(p.id); return f
                      ? <span className="st-cls"><b dir="ltr">{f.booked}</b><small className="muted">{f.next ? T.next(fmtDate(f.next)) : f.last ? T.last(fmtDate(f.last)) : ''}</small></span>
                      : <span className="muted">{T.none}</span> })()}</td>
                    <td className="hide-sm muted">{fmtDate(p.created_at)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {open && <StudentDrawer student={open} onClose={() => setOpenId(null)} />}
    </>
  )
}

function StudentDrawer({ student, onClose }: { student: Profile; onClose: () => void }) {
  const { s, lang, status, fmtDate, fmtMoney } = useS()
  const { data, run, nameOf } = useCrm()
  const tutors = data.profiles.filter((p) => p.role === 'tutor')
  const tutorId = data.assignments.find((a) => a.student_id === student.id)?.tutor_id ?? ''
  const subjects = data.subjects.filter((x) => x.student_id === student.id)
  const files = data.files.filter((x) => x.student_id === student.id)
  const sessions = data.sessions.filter((x) => x.student_id === student.id)
  const payments = data.payments.filter((x) => x.student_id === student.id)
  const tasks = data.tasks.filter((x) => x.student_id === student.id)
  const wa = student.phone?.replace(/\D/g, '').replace(/^00/, '')
  const fileTag = (f: { assignment_id?: string | null; session_id?: string | null }) => {
    const task = f.assignment_id ? tasks.find((x) => x.id === f.assignment_id) : null
    if (task) return task.a_code || `A-${task.ref}`
    const session = f.session_id ? sessions.find((x) => x.id === f.session_id) : null
    return session ? `S-${session.ref}` : null
  }
  const FileRow = ({ f }: { f: typeof files[number] }) => (
    <div className="file">
      <FileText size={16} aria-hidden />
      <div className="grow"><span className="truncate" dir="auto">{f.original_name}</span><small>{f.from_tutor ? 'Axiom · ' : ''}{[fileTag(f), sizeLabel(f.size), fmtDate(f.uploaded_at)].filter(Boolean).join(' · ')}</small></div>
      <button className="icon" aria-label={s.download} title={s.download} onClick={() => downloadMaterial(f)}><Download size={16} /></button>
    </div>
  )
  const looseFiles = files.filter((f) => !f.subject_id || !subjects.some((x) => x.id === f.subject_id))

  const setTutor = (id: string) => run(async () => {
    await supabase.from('tutor_students').delete().eq('student_id', student.id)
    return id ? supabase.from('tutor_students').insert({ tutor_id: id, student_id: student.id }) : { error: null }
  })

  return (
    <Drawer open title={student.full_name || student.email || '—'} subtitle={[student.university, student.major, student.country].filter(Boolean).join(' · ')} onClose={onClose}>
      <div className="contact-row" style={{ flexWrap: 'wrap' }}>
        {wa && <ExternalLink className="btn" href={`https://wa.me/${wa}`}><MessageCircle size={15} /> WhatsApp</ExternalLink>}
        {student.email && <a className="btn" href={`mailto:${student.email}`}><Mail size={15} /> <span dir="ltr">{student.email}</span></a>}
        <Pill value={sessions.filter((x) => !x.is_test && x.payment_state === 'paid').length >= 1 ? 'paid' : 'new'} label={sessions.filter((x) => !x.is_test && x.payment_state === 'paid').length >= 3 ? s.tierLoyal : sessions.filter((x) => !x.is_test && x.payment_state === 'paid').length >= 1 ? s.tierActive : s.tierNew} />
        {(student.free_session_credits ?? 0) > 0 && <Pill value="scheduled" label={`🎁 ${s.freeCreditsCol}: ${student.free_session_credits}`} />}
        {student.whatsapp_failed_at && <span title={student.whatsapp_fail_reason ?? ''}><Pill value="needs_review" label={lang === 'ar' ? '📵 رسايل الواتساب مش بتوصله (بنبعتله إيميل وإشعار بدلها)' : '📵 WhatsApp not reaching (email + app used instead)'} /></span>}
        {student.referral_code && <small className="muted" dir="ltr">Ref: {student.referral_code}</small>}
      </div>

      <Field label={s.tutor}>
        <select value={tutorId} onChange={(e) => setTutor(e.target.value)}>
          <option value="">{s.noTutor}</option>
          {tutors.map((t) => <option key={t.id} value={t.id}>{t.full_name || t.email}</option>)}
        </select>
      </Field>

      <h3 className="sub">{s.subjects} &amp; {s.files}</h3>
      {subjects.length === 0 && looseFiles.length === 0 && <Empty>{s.nothing}</Empty>}
      {subjects.map((sub) => (
        <div key={sub.id} className="subject">
          <div className="subject-head"><b dir="auto">{sub.title}</b><small>{[sub.course_code, sub.university].filter(Boolean).join(' · ')}</small><AddForStudent studentId={student.id} subjectId={sub.id} /></div>
          {files.filter((f) => f.subject_id === sub.id).map((f) => <FileRow key={f.id} f={f} />)}
        </div>
      ))}

      {looseFiles.length > 0 && (
        <div className="subject">
          <div className="subject-head"><b>{s.otherFiles}</b></div>
          {looseFiles.map((f) => <FileRow key={f.id} f={f} />)}
        </div>
      )}

      <h3 className="sub">{s.history}</h3>
      {sessions.length + payments.length === 0 && <Empty>{s.nothing}</Empty>}
      <ul className="rows compact">
        {sessions.map((x) => (
          <li key={x.id}>
            <div className="grow"><b>S-{x.ref} · {fmtDate(x.starts_at)}</b><small><bdi>{data.subjects.find((sub) => sub.id === x.subject_id)?.title ?? '—'}</bdi> · <bdi>{nameOf(x.tutor_id)}</bdi></small></div>
            <Pill value={x.status} />
          </li>
        ))}
        {payments.map((p) => (
          <li key={p.id}>
            <div className="grow"><b dir="auto">{p.package}</b><small>{fmtDate(p.paid_at ?? p.created_at)}</small></div>
            <b className="num">{fmtMoney(Number(p.amount), p.currency)}</b>
            <Pill value={p.status} label={status(p.status)} />
          </li>
        ))}
      </ul>

      <h3 className="sub">{s.whatsappChat}</h3>
      {wa ? <StudentChat number={wa} /> : <Empty>{s.chatNoPhone}</Empty>}
    </Drawer>
  )
}

type ChatLine = 'tutoring' | 'academy'
type LogRow = { id: string; kind: string | null; body: string | null; author?: string | null; direction?: string; received_at?: string; created_at?: string }
type ChatMessage = { key: string; line: ChatLine; incoming: boolean; author: string | null; kind: string | null; body: string | null; at: string }
const CHAT_LIMIT = 1000

/** Links in logged messages (Drive files, payment links) stay clickable. Everything else is plain text. */
function ChatText({ text }: { text: string }) {
  return <>{text.split(/(https:\/\/\S+)/g).map((part, i) => part.startsWith('https://')
    ? <ExternalLink key={i} href={part} dir="ltr">{part}</ExternalLink>
    : <span key={i}>{part}</span>)}</>
}

/** The student's whole WhatsApp conversation on both numbers, from the message logs (read-only). */
function StudentChat({ number }: { number: string }) {
  const { s, fmtDate } = useS()
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [line, setLine] = useState<ChatLine | 'all'>('all')
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    void Promise.all([
      supabase.from('whatsapp_inbox').select('id, kind, body, received_at').eq('from_number', number).order('received_at', { ascending: false }).limit(CHAT_LIMIT),
      supabase.from('whatsapp_outbox').select('id, author, kind, body, created_at').eq('to_number', number).order('created_at', { ascending: false }).limit(CHAT_LIMIT),
      supabase.from('academy_messages').select('id, direction, author, kind, body, created_at').eq('number', number).order('created_at', { ascending: false }).limit(CHAT_LIMIT),
    ]).then(([inbox, outbox, academy]) => {
      if (!live) return
      if (inbox.error || outbox.error || academy.error) { setFailed(true); return }
      setMessages([
        ...((inbox.data ?? []) as unknown as LogRow[]).map((m) => ({ key: `i${m.id}`, line: 'tutoring' as const, incoming: true, author: null, kind: m.kind, body: m.body, at: m.received_at ?? '' })),
        ...((outbox.data ?? []) as unknown as LogRow[]).map((m) => ({ key: `o${m.id}`, line: 'tutoring' as const, incoming: false, author: m.author ?? null, kind: m.kind, body: m.body, at: m.created_at ?? '' })),
        ...((academy.data ?? []) as unknown as LogRow[]).map((m) => ({ key: `p${m.id}`, line: 'academy' as const, incoming: m.direction === 'in', author: m.author ?? null, kind: m.kind, body: m.body, at: m.created_at ?? '' })),
      ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)))
    })
    return () => { live = false }
  }, [number])

  const shown = (messages ?? []).filter((m) => line === 'all' || m.line === line)
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [shown.length])

  if (failed) return <Empty>{s.chatFailed}</Empty>
  if (!messages) return <Empty>{s.chatLoading}</Empty>
  if (!messages.length) return <Empty>{s.chatEmpty}</Empty>
  return (
    <>
      <div className="seg" style={{ marginBottom: 8 }}>
        {(['all', 'tutoring', 'academy'] as const).map((v) => (
          <button key={v} type="button" className={line === v ? 'on' : ''} onClick={() => setLine(v)}>
            {v === 'all' ? s.chatAll : v === 'tutoring' ? s.tutoringLine : s.academyLine}
          </button>
        ))}
      </div>
      <div className="student-chat">
        {shown.map((m) => (
          <div key={m.key} className={`chat-msg ${m.incoming ? 'in' : 'out'}`}>
            <div dir="auto"><ChatText text={m.body || `[${m.kind ?? 'message'}]`} /></div>
            <small>{[m.incoming ? s.chatStudent : m.author, m.line === 'tutoring' ? s.tutoringLine : s.academyLine, fmtDate(m.at)].filter(Boolean).join(' · ')}</small>
          </div>
        ))}
        <div ref={end} />
      </div>
    </>
  )
}

/** Staff upload into a student's course: shows in the student's "From Axiom" section (files.from_tutor). */
function AddForStudent({ studentId, subjectId }: { studentId: string; subjectId: string }) {
  const { reload } = useCrm()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pick = async (list: FileList | null) => {
    if (!list?.length) return
    setBusy(true); setErr(null)
    const failed: string[] = []
    for (const f of Array.from(list)) {
      try { await uploadMaterial(f, studentId, subjectId, null, null, studentId) } catch { failed.push(f.name) }
    }
    if (failed.length) setErr(failed.join(', '))
    await reload(); setBusy(false)
    if (input.current) input.current.value = ''
  }
  return (
    <span style={{ marginInlineStart: 'auto', display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      {err && <small className="red" title={err}>!</small>}
      <button type="button" className="btn sm" disabled={busy} onClick={() => input.current?.click()}><Upload size={13} /> {busy ? '…' : 'Add file'}</button>
      <input ref={input} type="file" multiple hidden accept={Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',')} onChange={(e) => pick(e.target.files)} />
    </span>
  )
}
