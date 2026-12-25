import SessionAgreement, { Fold } from './SessionAgreement'
import { agreementOf, liveThread } from './agreement'
import { usePoll } from '../support/api'
import SessionJourney from '../SessionJourney'
import SessionSimulator from './SessionSimulator'
import Roadmap from './Roadmap'
import GroupPanel from './GroupPanel'
import { WatchRecording } from '../student/RecordingPlayer'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, Download, FileText, FlaskConical, List, MessageCircle, Plus, RefreshCw, Send, Video, X } from 'lucide-react'
import { supabase, filesOfSession, downloadMaterial } from '../../lib/supabase'
import { ExternalLink, openExternal } from '../../lib/native'
import type { Session, SessionStatus } from '../../lib/database.types'
import { DAY, toLocalInput, useCrm, useS } from './data'
import { deviceTimeZone, fmtIn, zoneCity } from '../../lib/time'
import { studentMessage, waLink } from '../../lib/whatsapp'
import { Drawer, Empty, Field, Kpi, PageHeader, Pill } from './ui'

const STATUSES: SessionStatus[] = ['requested', 'scheduled', 'completed', 'needs_review', 'cancelled', 'no_show']

// Numbers on top: each one switches to the list and shows only those classes (click again for the normal list).
// Test classes are left out. Times use the time being agreed, like the calendar.
const SEGS = ['today', 'week', 'noTutor', 'unpaid', 'review', 'done', 'cancelled'] as const
type Seg = (typeof SEGS)[number]
const UNPAID = ['awaiting_price', 'link_sent', 'proof_submitted', 'rejected', 'pay_later']
const TT = {
  en: {
    hint: 'Click any number to list those classes', showing: 'Showing', showAll: 'Back to the normal list', pay: 'Payment',
    label: { today: 'Today', week: 'Next 7 days', noTutor: 'Waiting for a tutor', unpaid: 'Not paid yet', review: 'Needs review', done: 'Held', cancelled: 'Cancelled / no-show' } as Record<Seg, string>,
    hintOf: { today: 'classes today', week: 'booked classes', noTutor: 'no tutor assigned', unpaid: 'price, link, proof or pay later', review: 'waiting for your check', done: 'last 30 days', cancelled: 'last 30 days' } as Record<Seg, string>,
    payState: { none: '—', awaiting_price: 'Price not set', link_sent: 'Payment link sent', proof_submitted: 'Proof to check', rejected: 'Proof rejected', paid: 'Paid', pay_later: 'Pay later', free: 'Free', trial: 'Trial' } as Record<string, string>,
  },
  ar: {
    hint: 'دوس على أي رقم يعرضلك الحصص دي بس', showing: 'معروض', showAll: 'ارجع للقايمة العادية', pay: 'الدفع',
    label: { today: 'النهارده', week: 'الـ7 أيام الجاية', noTutor: 'مستنية مدرّس', unpaid: 'لسه ما اتدفعتش', review: 'محتاجة مراجعة', done: 'اتعملت', cancelled: 'اتلغت / ما حضرش' } as Record<Seg, string>,
    hintOf: { today: 'حصص النهارده', week: 'حصص محجوزة', noTutor: 'لسه مفيش مدرّس', unpaid: 'سعر، لينك، إثبات دفع أو هيدفع بعدين', review: 'مستنية تراجعها', done: 'آخر 30 يوم', cancelled: 'آخر 30 يوم' } as Record<Seg, string>,
    payState: { none: '—', awaiting_price: 'لسه السعر ما اتحددش', link_sent: 'اتبعت لينك الدفع', proof_submitted: 'إثبات دفع محتاج مراجعة', rejected: 'إثبات الدفع اترفض', paid: 'اتدفعت', pay_later: 'هيدفع بعدين', free: 'مجانية', trial: 'تجربة' } as Record<string, string>,
  },
}

function startOfWeek(t: number) {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 1) % 7)) // weeks start on Saturday (GCC)
  return d.getTime()
}

export default function Sessions() {
  const { s, lang, fmtDate } = useS()
  const { data, nameOf, reload } = useCrm()
  // Answers arrive from phones: look every 20 s and refresh the page only when a session changed.
  const seen = useRef('')
  const watch = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('sessions').select('updated_at').order('updated_at', { ascending: false }).limit(1),
      supabase.from('session_coordination').select('updated_at').order('updated_at', { ascending: false }).limit(1),
    ])
    if (a.error || b.error) return
    const last = (rows: unknown) => (rows as { updated_at: string }[] | null)?.[0]?.updated_at ?? ''
    const mark = `${last(a.data)}|${last(b.data)}`
    if (seen.current && seen.current !== mark) await reload()
    seen.current = mark
  }, [reload])
  usePoll(watch, 20000)
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [now] = useState(() => Date.now())
  const [weekStart, setWeekStart] = useState(() => startOfWeek(Date.now()))
  const [view, setView] = useState<'week' | 'list'>('week')
  const [openId, setOpenId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open'))  // deep link from the alert email
  const [booking, setBooking] = useState<string | null>(null) // prefilled datetime-local
  const T = TT[lang === 'ar' ? 'ar' : 'en']
  const [seg, setSeg] = useState<Seg | null>(null)
  const pickSeg = (k: Seg) => { const next = seg === k ? null : k; setSeg(next); if (next) setView('list') }

  const days = Array.from({ length: 7 }, (_, i) => weekStart + i * DAY)
  // A request sits at the time being agreed, not the one first asked for.
  const slots = useMemo(() => data.sessions.map((x) => ({ ...x, starts_at: liveThread(x, data.agreements)?.proposed_at ?? x.starts_at })).sort((x, y) => x.starts_at.localeCompare(y.starts_at)), [data.sessions, data.agreements])
  const inWeek = useMemo(
    () => slots.filter((x) => { const t = new Date(x.starts_at).getTime(); return t >= weekStart && t < weekStart + 7 * DAY }),
    [slots, weekStart],
  )
  const inSeg = (x: Session, k: Seg) => {
    if (x.is_test) return false
    const t = new Date(x.starts_at).getTime(), live = x.status !== 'cancelled' && x.status !== 'no_show'
    if (k === 'today') return live && startOfDay(t) === startOfDay(now)
    if (k === 'week') return x.status === 'scheduled' && t >= now && t <= now + 7 * DAY
    if (k === 'noTutor') return !x.tutor_id && ['requested', 'scheduled', 'needs_review'].includes(x.status) && t >= now - 3600e3
    if (k === 'unpaid') return live && UNPAID.includes(x.payment_state ?? 'none')
    if (k === 'review') return x.status === 'needs_review'
    if (k === 'done') return x.status === 'completed' && t >= now - 30 * DAY && t <= now
    return !live && t >= now - 30 * DAY && t <= now
  }
  const segCount = (k: Seg) => slots.filter((x) => inSeg(x, k)).length
  const upcoming = seg
    ? slots.filter((x) => inSeg(x, seg)).sort((x, y) => (seg === 'done' || seg === 'cancelled' ? y.starts_at.localeCompare(x.starts_at) : 0))
    : slots.filter((x) => new Date(x.starts_at).getTime() >= now - DAY)
  const subjectOf = (id: string | null) => data.subjects.find((x) => x.id === id)?.title ?? '—'
  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const today = startOfDay(now)
  const open = data.sessions.find((x) => x.id === openId) ?? null
  const timeOf = (x: Session) => liveThread(x, data.agreements)?.proposed_at ?? x.starts_at
  const stageOf = (x: Session) => { const c = liveThread(x, data.agreements); return c ? agreementOf(x, c, now).stage : 'new' }
  const ORDER = ['ready', 'blocked', 'expired', 'new', 'applying', 'tutor', 'student']
  const requests = data.sessions
    .filter((x) => (x.status === 'requested' || liveThread(x, data.agreements)) && new Date(timeOf(x)).getTime() > now - (stageOf(x) === 'blocked' ? DAY : 0))
    .sort((x, y) => ORDER.indexOf(stageOf(x)) - ORDER.indexOf(stageOf(y)) || timeOf(x).localeCompare(timeOf(y)))

  const rangeLabel = `${new Date(weekStart).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} – ${new Date(weekStart + 6 * DAY).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}`

  return (
    <>
      <PageHeader title={s.sessions} subtitle={view === 'week' ? rangeLabel : undefined}
        actions={<button className="btn primary" onClick={() => setBooking(toLocalInput(new Date(now + DAY)))}><Plus size={16} /> {s.book}</button>} />

      {requests.length > 0 && (
        <section className="panel flush requests">
          <header><h2>{s.requestsTitle} <span className="count">{requests.length}</span></h2></header>
          <ul className="rows tasks">
            {requests.map((x) => {
              const at = timeOf(x), stage = stageOf(x)
              return (
                <li key={x.id} onClick={() => setOpenId(x.id)} className="clickable">
                  <div className="date-chip amber-chip">
                    <b>{new Date(at).toLocaleDateString(locale, { day: 'numeric' })}</b>
                    <small>{new Date(at).toLocaleDateString(locale, { month: 'short' })}</small>
                  </div>
                  <div className="grow">
                    <b><bdi>{nameOf(x.student_id)}</bdi> · <bdi>{subjectOf(x.subject_id)}</bdi></b>
                    <small>{fmtDate(at)} · {x.duration}′{x.student_timezone && x.student_timezone !== deviceTimeZone() && <> · <b className="their-time">{zoneCity(x.student_timezone)} {fmtIn(at, x.student_timezone, locale, false)}</b></>}</small>
                    <span className={`tag stage-${stage}`}>{s.stages[stage]}</span>
                  </div>
                  <button className={`btn sm ${['ready', 'blocked', 'expired', 'new'].includes(stage) ? 'primary' : ''}`} onClick={(e) => { e.stopPropagation(); setOpenId(x.id) }}>{stage === 'ready' ? s.reviewApprove : s.openSession}</button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <div className="kpis">
        {SEGS.map((k) => <Kpi key={k} label={T.label[k]} value={<span className={(k === 'noTutor' || k === 'review' || k === 'unpaid') && segCount(k) ? 'red' : ''}>{segCount(k)}</span>} hint={T.hintOf[k]} onClick={() => pickSeg(k)} active={seg === k} />)}
      </div>
      <p className="ax-clickhint muted">{T.hint}</p>

      <div className="toolbar">
        {seg && <span className="st-seg">{T.showing}: <b>{T.label[seg]}</b> <span dir="ltr">({upcoming.length})</span>
          <button type="button" className="icon" onClick={() => setSeg(null)} aria-label={T.showAll} title={T.showAll}><X size={14} /></button></span>}
        {view === 'week' && (
          <div className="seg">
            <button onClick={() => setWeekStart(weekStart - 7 * DAY)} aria-label={s.prev}><ChevronLeft size={16} className="flip" /></button>
            <button onClick={() => setWeekStart(startOfWeek(Date.now()))}>{s.today}</button>
            <button onClick={() => setWeekStart(weekStart + 7 * DAY)} aria-label={s.next}><ChevronRight size={16} className="flip" /></button>
          </div>
        )}
        <span className="grow" />
        <div className="seg">
          <button className={view === 'week' ? 'on' : ''} onClick={() => { setView('week'); setSeg(null) }}><CalendarDays size={15} /> {s.week}</button>
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><List size={15} /> {s.list}</button>
        </div>
      </div>

      {view === 'week' ? (
        <div className="week">
          {days.map((d) => {
            const items = inWeek.filter((x) => startOfDay(new Date(x.starts_at).getTime()) === d)
            return (
              <div key={d} className={`day ${d === today ? 'today' : ''}`}>
                <button className="day-head" onClick={() => { const at = new Date(d); at.setHours(17); setBooking(toLocalInput(at)) }} title={s.book}>
                  <small>{new Date(d).toLocaleDateString(locale, { weekday: 'short' })}</small>
                  <b>{new Date(d).getDate()}</b>
                </button>
                <div className="day-body">
                  {items.map((x) => (
                    <button key={x.id} className={`event ev-${x.status}`} onClick={() => setOpenId(x.id)}>
                      <small>{time(x.starts_at)} · {x.duration}′</small>
                      <b>{x.ref && <small className="muted">S-{x.ref} · </small>}<bdi>{nameOf(x.student_id)}</bdi></b>
                      <span><bdi>{subjectOf(x.subject_id)}</bdi></span>
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="table-wrap">
          {upcoming.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <table className="tbl">
              <thead><tr><th>{s.when}</th><th>{s.student}</th><th className="hide-sm">{s.subject}</th><th className="hide-md">{s.tutor}</th><th className="hide-sm">{T.pay}</th><th>{s.status}</th></tr></thead>
              <tbody>
                {upcoming.map((x) => (
                  <tr key={x.id} onClick={() => setOpenId(x.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenId(x.id)}>
                    <td>{fmtDate(x.starts_at)}</td>
                    <td>{x.ref && <small className="muted">S-{x.ref} </small>}<bdi>{nameOf(x.student_id)}</bdi></td>
                    <td className="hide-sm"><bdi>{subjectOf(x.subject_id)}</bdi></td>
                    <td className="hide-md">{x.tutor_id ? <bdi>{nameOf(x.tutor_id)}</bdi> : <span className="red">{T.label.noTutor}</span>}</td>
                    <td className="hide-sm"><small className={x.payment_state === 'proof_submitted' ? 'red' : 'muted'}>{T.payState[x.payment_state ?? 'none'] ?? x.payment_state}</small></td>
                    <td><Pill value={x.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {open && <EditSession session={open} onClose={() => setOpenId(null)} />}
      {booking && <BookSession at={booking} onClose={() => setBooking(null)} />}
    </>
  )
}

function startOfDay(t: number) {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function BookSession({ at, onClose }: { at: string; onClose: () => void }) {
  const { s } = useS()
  const { data, run } = useCrm()
  const students = data.profiles.filter((p) => p.role === 'student')
  const tutors = data.profiles.filter((p) => p.role === 'tutor')
  const [f, setF] = useState({ student_id: '', tutor_id: '', subject_id: '', starts_at: at, duration: 60, zoom_link: '', is_test: false })

  // Default the tutor to the student's assigned tutor.
  const pickStudent = (id: string) => setF({ ...f, student_id: id, subject_id: '', tutor_id: data.assignments.find((a) => a.student_id === id)?.tutor_id ?? f.tutor_id })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await run(() => supabase.from('sessions').insert({
      student_id: f.student_id, tutor_id: f.tutor_id || null, subject_id: f.subject_id || null,
      starts_at: new Date(f.starts_at).toISOString(), duration: f.duration, zoom_link: f.zoom_link.trim() || null,
      is_test: f.is_test,
    }))
    if (ok) onClose()
  }

  return (
    <Drawer open title={s.book} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label={s.student} full>
          <select required value={f.student_id} onChange={(e) => pickStudent(e.target.value)}>
            <option value="">—</option>{students.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
          </select>
        </Field>
        <Field label={s.subject}>
          <select value={f.subject_id} onChange={(e) => setF({ ...f, subject_id: e.target.value })} disabled={!f.student_id}>
            <option value="">—</option>{data.subjects.filter((x) => x.student_id === f.student_id).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select>
        </Field>
        <Field label={s.tutor}>
          <select value={f.tutor_id} onChange={(e) => setF({ ...f, tutor_id: e.target.value })}>
            <option value="">—</option>{tutors.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
          </select>
        </Field>
        <Field label={s.when}><input type="datetime-local" required value={f.starts_at} onChange={(e) => setF({ ...f, starts_at: e.target.value })} /></Field>
        <Field label={s.minutes}><input type="number" min={15} max={480} step={15} value={f.duration} onChange={(e) => setF({ ...f, duration: Number(e.target.value) })} /></Field>
        <Field label={s.zoom} full><input type="url" dir="ltr" placeholder="https://zoom.us/j/…" value={f.zoom_link} onChange={(e) => setF({ ...f, zoom_link: e.target.value })} /></Field>
        <label className="full" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input type="checkbox" checked={f.is_test} onChange={(e) => setF({ ...f, is_test: e.target.checked })} />
          <span>🧪 {s.testMode}</span>
        </label>
        <div className="form-actions full"><button type="button" className="btn" onClick={onClose}>{s.cancel}</button><button className="btn primary">{s.save}</button></div>
      </form>
    </Drawer>
  )
}

function EditSession({ session, onClose }: { session: Session; onClose: () => void }) {
  const { s, status, lang } = useS()
  const { data, run, nameOf, reload } = useCrm()
  const [sent, setSent] = useState(false)
  const [waBusy, setWaBusy] = useState(false)
  const [raceMode, setRaceMode] = useState(() => (session.candidate_tutor_ids?.length ?? 0) > 1)
  const [raceTutorIds, setRaceTutorIds] = useState<string[]>(() => session.candidate_tutor_ids ?? [])
  const [slaOverride, setSlaOverride] = useState<'' | '15m' | '30m' | '2h'>((session.offer_sla_label as '' | '15m' | '30m' | '2h') ?? '')
  const [emergencyTutorId, setEmergencyTutorId] = useState('')
  const [emergencyDone, setEmergencyDone] = useState(false)
  const [f, setF] = useState({
    status: session.status, tutor_id: session.tutor_id ?? data.assignments.find((a) => a.student_id === session.student_id)?.tutor_id ?? '',
    zoom_link: session.zoom_link ?? '', recording_url: session.recording_url ?? '', notes: session.notes ?? '',
  })
  const tutors = data.profiles.filter((p) => p.role === 'tutor' || p.role === 'admin')
  const files = filesOfSession(data.files, data.links, session.id)
  const isRequest = session.status === 'requested'
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id) }, [])
  const thread = liveThread(session, data.agreements)
  const shownAt = thread?.proposed_at ?? session.starts_at
  const needsTutor = !thread || session.lifecycle_state === 'OFFER_EXPIRED'
  const [payOpen] = useState(() => ['link_sent', 'proof_submitted', 'rejected', 'pay_later'].includes(session.payment_state ?? 'none') || (session.is_trial === true && session.trial_student_choice === 'continue'))

  const student = data.profiles.find((p) => p.id === session.student_id)
  const tutor = data.profiles.find((p) => p.id === f.tutor_id)
  const subject = data.subjects.find((x) => x.id === session.subject_id)
  const studentTz = session.student_timezone ?? student?.timezone ?? null

  // Step 1: the server copies the materials into a neutral Google Drive folder and WhatsApps the tutor
  // from the "Tutoring" number — nothing opens on this device and nothing names the academy.
  // If WhatsApp can't send (e.g. template still in review), fall back to this device's WhatsApp with the Drive link.
  const sendToTutor = async () => {
    if (!tutor?.phone) return
    setWaBusy(true); setNotice(null)
    const { data: res, error } = await supabase.functions.invoke<{ ok: boolean; folder?: string; files?: number; error?: string; fallback_text?: string }>('send-to-tutor', {
      body: { session_id: session.id, tutor_id: tutor.id, lang },
    })
    const failure = (await (error as { context?: Response } | null)?.context?.json?.().catch(() => null)) as { folder?: string; error?: string; fallback_text?: string } | null
    const folder = res?.folder ?? failure?.folder
    const code = res?.error ?? failure?.error
    setWaBusy(false)
    if (res?.ok) { setSent(true); return }
    if (code === 'delivery_uncertain') { setNotice(s.tutorNotifyUncertain); return }
    if (code === 'notification_in_progress') { setNotice(s.tutorNotifyPending); return }
    if (code === 'session_ended') { setNotice(s.tutorNotifyEnded); return }
    if (!folder) { setNotice(s.confirmFailed); return }
    const fallbackText = res?.fallback_text ?? failure?.fallback_text
    if (!fallbackText) { setNotice(s.tutorNotifyFailed); return }
    void openExternal(waLink(tutor.phone, fallbackText))
    setNotice(s.waFallback)
    setSent(false)
  }

  // Sends the booking to the chosen tutor(s). Approving an agreed time is a separate step (SessionAgreement).
  const [notice, setNotice] = useState<string | null>(null)
  const [availHints, setAvailHints] = useState<Record<string, 'free' | 'busy' | 'not_set'>>({})
  useEffect(() => {
    if (!isRequest) return
    let active = true
    void supabase.functions.invoke<{ hints?: Record<string, 'free' | 'busy' | 'not_set'> }>('tutor', {
      body: { action: 'availability_hints', at: session.starts_at, duration: session.duration },
    }).then(({ data }) => { if (active && data?.hints) setAvailHints(data.hints) })
    return () => { active = false }
  }, [isRequest, session.starts_at, session.duration])
  const availTag = (id: string) => {
    const st = availHints[id] ?? 'not_set'
    if (st === 'free') return lang === 'ar' ? ' · متاح' : ' · Free'
    if (st === 'busy') return lang === 'ar' ? ' · مشغول' : ' · Busy'
    return lang === 'ar' ? ' · غير محدد' : ' · Not set'
  }
  const confirm = async () => {
    setWaBusy(true); setNotice(null)
    const { data: res, error } = await supabase.functions.invoke<{ ok: boolean; tutor_notification?: { ok: boolean; error?: string } }>('zoom-confirm', {
      body: { session_id: session.id, tutor_id: f.tutor_id || null, tutor_ids: raceMode && raceTutorIds.length ? raceTutorIds : undefined, sla_override: slaOverride || undefined, notes: f.notes, lang },
    })
    const failure = error ? (await (error as { context?: Response }).context?.json?.().catch(() => null))?.error : null
    await reload()
    setWaBusy(false)
    if (error || !res) { setNotice(failure === 'session_ended' ? s.tutorNotifyEnded : s.confirmFailed); return }
    const told = res.tutor_notification
    setSent(Boolean(told?.ok))
    if (!told?.ok) setNotice(told?.error === 'session_ended' ? s.tutorNotifyEnded : told?.error === 'notification_in_progress' ? s.tutorNotifyPending : told?.error === 'delivery_uncertain' ? s.tutorNotifyUncertain : s.tutorNotifyFailed)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (f.status === 'cancelled' && session.zoom_meeting_id) {
      await supabase.functions.invoke('admin-assistant', { body: { action: 'revoke_session_zoom', session_id: session.id, reason: 'CANCELLED' } })
    }
    const ok = await run(() => supabase.from('sessions').update({
      status: f.status, tutor_id: f.tutor_id || null, zoom_link: f.zoom_link.trim() || null, recording_url: f.recording_url.trim() || null, notes: f.notes.trim() || null,
    }).eq('id', session.id))
    if (ok) onClose()
    else setNotice(s.saveFailed)
  }

  const runEmergencyReassign = async () => {
    if (!emergencyTutorId) return
    setWaBusy(true); setNotice(null); setEmergencyDone(false)
    const { data: res, error } = await supabase.functions.invoke('admin-assistant', {
      body: { action: 'emergency_reassign_tutor', session_id: session.id, new_tutor_id: emergencyTutorId },
    })
    setWaBusy(false)
    if (error || !res?.ok) { setNotice(s.confirmFailed); return }
    setEmergencyDone(true)
    setF((curr) => ({ ...curr, tutor_id: emergencyTutorId }))
    await reload()
  }

  const enableSimulator = async () => {
    setWaBusy(true)
    await supabase.functions.invoke('admin-assistant', {
      body: { action: 'simulator', session_id: session.id, sim_action: 'enable_test_mode' },
    })
    setWaBusy(false)
    await reload()
  }

  const openWhatsApp = () => {
    if (!student?.phone) return
    void openExternal(waLink(student.phone, studentMessage({
      lang, studentName: student.full_name, studentTz, subject: subject?.title ?? 'Session',
      startsAt: shownAt, duration: session.duration, zoom: session.zoom_link, pending: session.schedule_state !== 'confirmed',
    })))
  }

  return (
    <Drawer open title={`${session.ref ? `S-${session.ref} · ` : ''}${nameOf(session.student_id)}`} subtitle={`${subject?.title ?? '—'} · ${session.duration}′ · ${nameOf(session.tutor_id)}`} onClose={onClose}>
      {session.status === 'needs_review' && <ReviewChoice session={session} />}
      <ProblemHold sessionId={session.id} />
      <GroupPanel session={session} />
      {!['completed', 'cancelled', 'no_show'].includes(session.status) && <Roadmap session={session} />}
      {thread
        ? <SessionAgreement session={session} thread={thread} now={now} studentTz={studentTz} onChanged={reload} />
        : <><TimePair iso={session.starts_at} studentTz={studentTz} /><div><Pill value={session.status} /></div></>}
      {notice && <p className="agree-error" role="alert">{notice}</p>}
      <div className="contact-row">
        {session.zoom_link && <ExternalLink className="btn" href={session.zoom_link}><Video size={15} /> {s.join}</ExternalLink>}
        {session.recording_drive_id && <WatchRecording sessionId={session.id} label={s.recording} />}
        {!session.recording_drive_id && session.recording_url && <ExternalLink className="btn" href={session.recording_url}><Video size={15} /> {s.recording}</ExternalLink>}
        <button type="button" className="btn" disabled={!student?.phone} title={student?.phone ? undefined : s.noPhone} onClick={openWhatsApp}><MessageCircle size={15} /> {s.messageStudent}</button>
      </div>

      {(session.request_note || files.length > 0 || session.ai_brief) && (
        <div className="request-box">
          {session.request_note && <><b>{s.studentNote}</b><p dir="auto">{session.request_note}</p></>}
          {files.length > 0 && (
            <>
              <b>{s.attached}</b>
              {files.map((x) => (
                <div key={x.id} className="file">
                  <FileText size={16} aria-hidden /><span className="grow truncate" dir="auto">{x.original_name}</span>
                  <button type="button" className="icon" aria-label={s.download} onClick={() => downloadMaterial(x)}><Download size={15} /></button>
                </div>
              ))}
            </>
          )}
          {session.ai_brief && <>
            <b>{s.requestBrief}</b>
            {session.ai_brief.summary && <p>{session.ai_brief.summary}{session.ai_brief.level ? ` (${session.ai_brief.level})` : ''}</p>}
            {session.ai_brief.looks_like_assignment && <p>⚠️ {s.looksLikeAssignment}</p>}
            {session.ai_brief.files.map((f) => <small key={f.name} className="file" dir="auto">{f.name} — {f.category.replace('_', ' ')} · {f.topics}</small>)}
            {session.ai_brief.picks.length > 0 && <p>{s.suggestedTutors}: {session.ai_brief.picks.map((p, i) => `${i + 1}. ${p.name} — ${p.reason}`).join(' · ')}</p>}
          </>}
        </div>
      )}
      <Disruptions session={session} />
      <TranscriptFlags sessionId={session.id} />

      {isRequest && (
        <Fold title={needsTutor ? s.tutorSelection : s.changeTutor} open={needsTutor} key={`tutor-${needsTutor}`}>
          <p className="hint">{needsTutor ? s.tutorConfirmHint : s.changeTutorHint}</p>
          {!raceMode && (
            <select value={f.tutor_id} onChange={(e) => { setF({ ...f, tutor_id: e.target.value }); setSent(false) }} aria-label={s.tutor}>
              <option value="">{s.tutor} —</option>
              {tutors.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}{p.phone ? '' : ' ⚠'}{availTag(p.id)}</option>)}
            </select>
          )}
          {raceMode && (
            <div className="contact-row">
              {tutors.map((p) => {
                const on = raceTutorIds.includes(p.id)
                return (
                  <button key={p.id} type="button" className={`btn sm ${on ? 'primary' : ''}`} aria-pressed={on}
                    onClick={() => setRaceTutorIds((prev) => on ? prev.filter((x) => x !== p.id) : prev.length < 6 ? [...prev, p.id] : prev)}>
                    {p.full_name || p.email}{availTag(p.id)}
                  </button>
                )
              })}
            </div>
          )}
          {!raceMode && tutor && !tutor.phone && <p className="hint red">{s.noPhone}</p>}
          <div className="contact-row">
            <button type="button" className={`btn ${needsTutor ? 'primary' : ''}`} disabled={waBusy || (raceMode ? raceTutorIds.length < 2 : !f.tutor_id)} onClick={() => confirm()}>
              <Send size={15} /> {waBusy ? s.sessionWorking : s.sendRequest}
            </button>
            {!needsTutor && <button type="button" className="btn" disabled={!tutor?.phone || waBusy} onClick={sendToTutor}>{sent ? <Check size={15} /> : <FileText size={15} />} {sent ? s.sent : s.resendBrief}</button>}
          </div>
          <Fold title={s.moreOptions}>
            <label className="agree-check"><input type="checkbox" checked={raceMode} onChange={(e) => setRaceMode(e.target.checked)} /> <span>{s.raceMode}</span></label>
            <label className="f"><span>{s.slaTimer}</span>
              <select value={slaOverride} onChange={(e) => setSlaOverride(e.target.value as '' | '15m' | '30m' | '2h')}>
                <option value="">{s.slaAuto}</option><option value="15m">{s.sla15m}</option><option value="30m">{s.sla30m}</option><option value="2h">{s.sla2h}</option>
              </select>
            </label>
          </Fold>
        </Fold>
      )}

      {session.status === 'scheduled' && (
        <Fold title={s.emergencyReassign} open={Boolean(session.watchdog_alerted_at)}>
          {session.watchdog_alerted_at && <p className="hint red">{s.noShowWatchdogAlert}</p>}
          <div className="wa-row">
            <select value={emergencyTutorId} onChange={(e) => setEmergencyTutorId(e.target.value)} aria-label={s.emergencyReassign}>
              <option value="">{s.tutor} —</option>
              {tutors.filter((t) => t.id !== session.tutor_id).map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
            </select>
            <button type="button" className="btn" disabled={!emergencyTutorId || waBusy} onClick={() => void runEmergencyReassign()}><RefreshCw size={14} /> {s.emergencyReassignBtn}</button>
          </div>
          {emergencyDone && <p className="hint">{s.emergencyReassignDone}</p>}
        </Fold>
      )}

      <Fold title={s.payHistory} open={payOpen} key={`pay-${payOpen}`}>
        <SessionJourney session={session} admin onChanged={reload} />
      </Fold>

      <Fold title={s.editDetails}>
        <form onSubmit={submit} className="form-grid">
          <Field label={s.status} full>
            <div className="stage">
              {STATUSES.filter((st) => st !== 'scheduled' || session.admin_approval_status === 'APPROVED').map((st) => <button type="button" key={st} className={f.status === st ? 'on' : ''} onClick={() => setF({ ...f, status: st })}>{status(st)}</button>)}
            </div>
          </Field>
          {!isRequest && <Field label={s.zoom} full><input type="url" dir="ltr" value={f.zoom_link} onChange={(e) => setF({ ...f, zoom_link: e.target.value })} /></Field>}
          {!isRequest && <Field label={s.recording} full><input type="url" dir="ltr" value={f.recording_url} onChange={(e) => setF({ ...f, recording_url: e.target.value })} /></Field>}
          <Field label={s.notes} full><textarea rows={4} dir="auto" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <div className="form-actions full">
            <button type="button" className="btn danger" onClick={async () => { if (window.confirm(s.deleteSessionConfirm) && await run(() => supabase.from('sessions').delete().eq('id', session.id))) onClose() }}>{s.delete}</button>
            <span className="grow" />
            <button className="btn primary">{s.save}</button>
          </div>
        </form>
      </Fold>
      <Fold title={s.testTools}>
        <p className="hint">{s.testToolsHint}</p>
        {session.is_test ? <SessionSimulator session={session} onChanged={reload} />
          : <button type="button" className="btn sm" disabled={waBusy} onClick={() => void enableSimulator()}><FlaskConical size={14} /> {s.enableTestMode}</button>}
      </Fold>

      {isRequest && <button type="button" className="btn danger agree-decline" disabled={waBusy} onClick={async () => {
        if (!window.confirm(s.declineConfirm)) return
        if (session.zoom_meeting_id) await supabase.functions.invoke('admin-assistant', { body: { action: 'revoke_session_zoom', session_id: session.id, reason: 'CANCELLED' } })
        if (await run(() => supabase.from('sessions').update({ status: 'cancelled' }).eq('id', session.id))) onClose()
      }}>{s.declineRequest}</button>}
    </Drawer>
  )
}

/** Booking time in the viewer's zone (the academy, e.g. Cairo) and in the student's own zone. */
function TimePair({ iso, studentTz }: { iso: string; studentTz: string | null }) {
  const { s, lang } = useS()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const mine = deviceTimeZone()
  return (
    <div className="time-pair">
      <div><small>{s.yourTime} · {zoneCity(mine)}</small><b>{fmtIn(iso, mine, locale)}</b></div>
      {studentTz && studentTz !== mine && <div className="theirs"><small>{s.theirTime} · {zoneCity(studentTz)}</small><b>{fmtIn(iso, studentTz, locale)}</b></div>}
    </div>
  )
}

type Incident = { id: number; kind: string; step: string; status: string; resolution: string | null; created_at: string }
type Meeting = { part: number; started_at: string | null; ended_at: string | null; recording_url: string | null }

/** Attended time, every meeting of the booking and each disruption (from Zoom events). */
function Disruptions({ session }: { session: Session }) {
  const { s, fmtDate } = useS()
  const [rows, setRows] = useState<{ incidents: Incident[]; meetings: Meeting[] } | null>(null)
  useEffect(() => {
    let live = true
    void Promise.all([
      supabase.from('session_incidents').select('id, kind, step, status, resolution, created_at').eq('session_id', session.id).order('created_at'),
      supabase.from('session_meetings').select('part, started_at, ended_at, recording_url').eq('session_id', session.id).order('part'),
    ]).then(([i, m]) => { if (live) setRows({ incidents: (i.data ?? []) as Incident[], meetings: (m.data ?? []) as Meeting[] }) })
    return () => { live = false }
  }, [session.id])
  if (!rows || (!rows.incidents.length && rows.meetings.length < 2 && session.attended_seconds == null)) return null
  const time = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '…'
  return (
    <div className="request-box">
      {session.attended_seconds != null && <p><b>{s.attended}:</b> {Math.round(session.attended_seconds / 60)}′ / {session.duration}′</p>}
      {rows.meetings.length > 1 && rows.meetings.map((m) => <small key={m.part} className="file">{s.meetingPart} {m.part}: {time(m.started_at)} – {time(m.ended_at)}{m.recording_url ? ' · 📹' : ''}</small>)}
      {(session.replacement_links ?? 0) > 0 && <p>{s.replacementLinks}: {session.replacement_links}</p>}
      {session.makeup_flag && <p>⚠️ {s.makeupFlag}</p>}
      {rows.incidents.length > 0 && <><b>{s.disruptions}</b>{rows.incidents.map((x) => <small key={x.id} className="file">{fmtDate(x.created_at)} · {x.kind.replace('_', ' ')} → {x.status === 'open' ? x.step : x.resolution?.replace('_', ' ')}</small>)}</>}
    </div>
  )
}

type Flag = { id: string; kind: string; severity: string; speaker: string | null; at_second: number | null; quote: string; via: string; reviewed_at: string | null }

/** Contact details or "let's talk outside" moments found in the Zoom transcript. Admin only (RLS). */
function TranscriptFlags({ sessionId }: { sessionId: string }) {
  const { s } = useS()
  const [rows, setRows] = useState<{ flags: Flag[]; text: string | null } | null>(null)
  const [open, setOpen] = useState(false)
  const load = () => Promise.all([
    supabase.from('transcript_flags').select('id, kind, severity, speaker, at_second, quote, via, reviewed_at').eq('session_id', sessionId).order('at_second'),
    supabase.from('session_transcripts').select('text').eq('session_id', sessionId).order('created_at').limit(1),
  ]).then(([f, t]) => setRows({ flags: (f.data ?? []) as Flag[], text: (t.data?.[0]?.text as string | undefined) ?? null }))
  useEffect(() => { void load() }, [sessionId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows || (!rows.flags.length && !rows.text)) return null
  const at = (sec: number | null) => sec == null ? '' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
  const review = async (id: string) => { await supabase.from('transcript_flags').update({ reviewed_at: new Date().toISOString() }).eq('id', id); await load() }
  return (
    <div className="request-box">
      <b>🔎 {s.transcriptFlags}</b>
      {!rows.flags.length && <p>{s.transcriptClean}</p>}
      {rows.flags.map((x) => (
        <p key={x.id} style={{ opacity: x.reviewed_at ? 0.55 : 1 }}>
          <b>{x.severity === 'high' ? '🔴' : x.severity === 'medium' ? '🟠' : '🟡'} {x.kind.replace(/_/g, ' ')}</b> · {at(x.at_second)} · {x.speaker ?? '—'}<br />
          “{x.quote}” <small>({x.via === 'ai' ? 'AI' : s.transcriptRule})</small>
          {!x.reviewed_at && <> <button type="button" className="btn sm" onClick={() => void review(x.id)}>{s.transcriptReviewed}</button></>}
        </p>
      ))}
      {rows.text && <><button type="button" className="btn sm" onClick={() => setOpen(!open)}>{open ? s.transcriptHide : s.transcriptShow}</button>
        {open && <pre dir="auto" style={{ whiteSpace: 'pre-wrap', maxHeight: 280, overflow: 'auto', fontSize: 12 }}>{rows.text.replace(/^WEBVTT\s*/i, '').replace(/\r/g, '')}</pre>}</>}
    </div>
  )
}

/** The student pressed "I have a problem": the class is held until the admin resolves it. */
function ProblemHold({ sessionId }: { sessionId: string }) {
  const { s } = useS()
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const load = () => supabase.from('session_incidents').select('id').eq('session_id', sessionId).eq('kind', 'student_report').eq('status', 'open').limit(1).then(({ data }) => setOpen(Boolean(data?.length)))
  useEffect(() => { void load() }, [sessionId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null
  const fix = async () => {
    setBusy(true); setFailed(false)
    const { data, error } = await supabase.functions.invoke('session-coordination', { body: { action: 'problem_resolved', session_id: sessionId, note } })
    setBusy(false)
    if (error || !data?.ok) { setFailed(true); return }
    setNote(''); await load()
  }
  return (
    <div className="request-box">
      <b>🆘 {s.probTitle}</b>
      <label className="field"><span>{s.probNote}</span><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
      <div className="contact-row"><button type="button" className="btn primary sm" disabled={busy} onClick={() => void fix()}>{s.probFix}</button></div>
      {failed && <p className="red" role="alert">{s.probFailed}</p>}
    </div>
  )
}

/** "Ended – needs review": the admin picks make-up, finished (starts the notes flow) or cancel. */
function ReviewChoice({ session }: { session: Session }) {
  const { s } = useS()
  const { reload } = useCrm()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const choose = async (choice: 'makeup' | 'finished' | 'cancelled') => {
    setBusy(true); setFailed(false)
    const { data, error } = await supabase.functions.invoke('admin-assistant', { body: { action: 'session_review', session_id: session.id, choice } })
    setBusy(false)
    if (error || !data?.ok) { setFailed(true); return }
    await reload()
  }
  return (
    <div className="request-box">
      <b>⚠️ {s.reviewTitle}</b>
      {session.review_reason && <p>{s.reviewReason}: {session.review_reason.replace(/_/g, ' ')}{session.attended_seconds != null ? ` · ${s.attended}: ${Math.round(session.attended_seconds / 60)}′ / ${session.duration}′` : ''}</p>}
      <div className="contact-row">
        <button type="button" className="btn primary sm" disabled={busy} onClick={() => void choose('makeup')}>{s.reviewMakeup}</button>
        <button type="button" className="btn sm" disabled={busy} onClick={() => void choose('finished')}>{s.reviewFinished}</button>
        <button type="button" className="btn danger sm" disabled={busy} onClick={() => void choose('cancelled')}>{s.reviewCancel}</button>
      </div>
      {failed && <p className="red" role="alert">{s.reviewFailed}</p>}
    </div>
  )
}
