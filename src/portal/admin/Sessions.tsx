import SessionCoordination from '../SessionCoordination'
import SessionJourney from '../SessionJourney'
import SessionSimulator from './SessionSimulator'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, Download, FileText, FlaskConical, List, MessageCircle, Plus, RefreshCw, ShieldAlert, Video } from 'lucide-react'
import { supabase, filesOfSession, downloadMaterial } from '../../lib/supabase'
import type { Session, SessionStatus } from '../../lib/database.types'
import { DAY, toLocalInput, useCrm, useS } from './data'
import { deviceTimeZone, fmtIn, zoneCity } from '../../lib/time'
import { openLater, studentMessage, waLink } from '../../lib/whatsapp'
import { Drawer, Empty, Field, PageHeader, Pill } from './ui'

const STATUSES: SessionStatus[] = ['requested', 'scheduled', 'completed', 'needs_review', 'cancelled', 'no_show']

function startOfWeek(t: number) {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 1) % 7)) // weeks start on Saturday (GCC)
  return d.getTime()
}

export default function Sessions() {
  const { s, lang, fmtDate } = useS()
  const { data, nameOf } = useCrm()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [now] = useState(() => Date.now())
  const [weekStart, setWeekStart] = useState(() => startOfWeek(Date.now()))
  const [view, setView] = useState<'week' | 'list'>('week')
  const [openId, setOpenId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('open'))  // deep link from the alert email
  const [booking, setBooking] = useState<string | null>(null) // prefilled datetime-local

  const days = Array.from({ length: 7 }, (_, i) => weekStart + i * DAY)
  const inWeek = useMemo(
    () => data.sessions.filter((x) => { const t = new Date(x.starts_at).getTime(); return t >= weekStart && t < weekStart + 7 * DAY }),
    [data.sessions, weekStart],
  )
  const upcoming = data.sessions.filter((x) => new Date(x.starts_at).getTime() >= now - DAY)
  const subjectOf = (id: string | null) => data.subjects.find((x) => x.id === id)?.title ?? '—'
  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const today = startOfDay(now)
  const open = data.sessions.find((x) => x.id === openId) ?? null
  const requests = data.sessions.filter((x) => x.status === 'requested' && new Date(x.starts_at).getTime() > now)

  const rangeLabel = `${new Date(weekStart).toLocaleDateString(locale, { day: 'numeric', month: 'short' })} – ${new Date(weekStart + 6 * DAY).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}`

  return (
    <>
      <PageHeader title={s.sessions} subtitle={view === 'week' ? rangeLabel : undefined}
        actions={<button className="btn primary" onClick={() => setBooking(toLocalInput(new Date(now + DAY)))}><Plus size={16} /> {s.book}</button>} />

      {requests.length > 0 && (
        <section className="panel flush requests">
          <header><h2>{s.requestsTitle} <span className="count">{requests.length}</span></h2></header>
          <ul className="rows tasks">
            {requests.map((x) => (
              <li key={x.id} onClick={() => setOpenId(x.id)} className="clickable">
                <div className="date-chip amber-chip">
                  <b>{new Date(x.starts_at).toLocaleDateString(locale, { day: 'numeric' })}</b>
                  <small>{new Date(x.starts_at).toLocaleDateString(locale, { month: 'short' })}</small>
                </div>
                <div className="grow">
                  <b>{x.ref && <small className="muted">S-{x.ref} · </small>}<bdi>{nameOf(x.student_id)}</bdi> · <bdi>{subjectOf(x.subject_id)}</bdi></b>
                  <small>{fmtDate(x.starts_at)} · {x.duration}′{x.student_timezone && x.student_timezone !== deviceTimeZone() && <> · <b className="their-time">{zoneCity(x.student_timezone)} {fmtIn(x.starts_at, x.student_timezone, locale, false)}</b></>}{x.request_note && <> · <span dir="auto">{x.request_note.slice(0, 80)}</span></>}</small>
                </div>
                <span className="tag">{filesOfSession(data.files, data.links, x.id).length} 📎</span>
                <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); setOpenId(x.id) }}>{s.confirmReq}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="toolbar">
        {view === 'week' && (
          <div className="seg">
            <button onClick={() => setWeekStart(weekStart - 7 * DAY)} aria-label={s.prev}><ChevronLeft size={16} className="flip" /></button>
            <button onClick={() => setWeekStart(startOfWeek(Date.now()))}>{s.today}</button>
            <button onClick={() => setWeekStart(weekStart + 7 * DAY)} aria-label={s.next}><ChevronRight size={16} className="flip" /></button>
          </div>
        )}
        <span className="grow" />
        <div className="seg">
          <button className={view === 'week' ? 'on' : ''} onClick={() => setView('week')}><CalendarDays size={15} /> {s.week}</button>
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
              <thead><tr><th>{s.when}</th><th>{s.student}</th><th className="hide-sm">{s.subject}</th><th className="hide-md">{s.tutor}</th><th>{s.status}</th></tr></thead>
              <tbody>
                {upcoming.map((x) => (
                  <tr key={x.id} onClick={() => setOpenId(x.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenId(x.id)}>
                    <td>{fmtDate(x.starts_at)}</td>
                    <td>{x.ref && <small className="muted">S-{x.ref} </small>}<bdi>{nameOf(x.student_id)}</bdi></td>
                    <td className="hide-sm"><bdi>{subjectOf(x.subject_id)}</bdi></td>
                    <td className="hide-md"><bdi>{nameOf(x.tutor_id)}</bdi></td>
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
  const { s, status, fmtDate, lang } = useS()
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

  const student = data.profiles.find((p) => p.id === session.student_id)
  const tutor = data.profiles.find((p) => p.id === f.tutor_id)
  const subject = data.subjects.find((x) => x.id === session.subject_id)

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
    window.open(waLink(tutor.phone, fallbackText), '_blank', 'noopener')
    setNotice(s.waFallback)
    setSent(false)
  }

  // Step 2: confirm on the server — it creates the Zoom meeting, saves the link and emails the student.
  // A link typed here is used as-is. WhatsApp then opens to the student with their own local time.
  const [notice, setNotice] = useState<string | null>(null)
  const confirm = async (whatsapp: boolean) => {
    const tab = whatsapp && student?.phone ? openLater() : null
    setWaBusy(true); setNotice(null)
    const { data: res, error } = await supabase.functions.invoke<{ zoom_link: string | null; emailed: boolean; awaiting_tutor?: boolean; zoom_error: string | null; tutor_notification?: { ok: boolean; error?: string; already_sent?: boolean } }>('zoom-confirm', {
      body: {
        session_id: session.id,
        tutor_id: f.tutor_id || null,
        tutor_ids: raceMode && raceTutorIds.length ? raceTutorIds : undefined,
        sla_override: slaOverride || undefined,
        notes: f.notes,
        zoom_link: f.zoom_link.trim() || null,
        lang,
      },
    })
    setWaBusy(false)
    if (error || !res) { tab?.close(); setNotice(s.confirmFailed); return }
    setSent(Boolean(res.tutor_notification?.ok))
    setF(current => ({ ...current, status: session.status, zoom_link: res.zoom_link ?? current.zoom_link }))
    await reload()
    if (tab && student?.phone) {
      tab.go(waLink(student.phone, studentMessage({
        lang, studentName: student.full_name, studentTz: session.student_timezone ?? student.timezone, subject: subject?.title ?? 'Session',
        startsAt: session.starts_at, duration: session.duration, zoom: res.zoom_link, pending: res.awaiting_tutor,
      })))
    }
    if (res.zoom_error || (!res.emailed && !res.awaiting_tutor) || !res.tutor_notification?.ok) {
      setNotice([res.zoom_error && s.zoomFailed, !res.emailed && !res.awaiting_tutor && s.emailFailed, !res.tutor_notification?.ok && (res.tutor_notification?.error === 'session_ended' ? s.tutorNotifyEnded : res.tutor_notification?.error === 'notification_in_progress' ? s.tutorNotifyPending : res.tutor_notification?.error === 'delivery_uncertain' ? s.tutorNotifyUncertain : s.tutorNotifyFailed)].filter(Boolean).join(' ')); return
    }
    onClose()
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

  return (
    <Drawer open title={`${session.ref ? `S-${session.ref} · ` : ''}${nameOf(session.student_id)}`} subtitle={`${fmtDate(session.starts_at)} · ${session.duration}′ · ${data.subjects.find((x) => x.id === session.subject_id)?.title ?? '—'} · ${nameOf(session.tutor_id)}`} onClose={onClose}>
      <div className="contact-row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {session.lifecycle_state && <span className="tag"><b>{s.lifecycleState}:</b> {session.lifecycle_state}</span>}
        {session.offer_sla_label && <span className="tag"><b>SLA:</b> {session.offer_sla_label}</span>}
        {session.offer_expires_at && session.lifecycle_state === 'TUTOR_OFFERED' && (
          <span className="tag">⏳ {s.offerExpiresAt}: {fmtDate(session.offer_expires_at)}</span>
        )}
        {session.zoom_link && <a className="btn" href={session.zoom_link} target="_blank" rel="noreferrer"><Video size={15} /> {s.join}</a>}
        {!session.is_test && (
          <button type="button" className="btn sm" disabled={waBusy} onClick={() => void enableSimulator()}>
            <FlaskConical size={14} /> {s.enableTestMode}
          </button>
        )}
      </div>
      {session.lifecycle_state === 'OFFER_EXPIRED' && (
        <div className="request-box" style={{ borderColor: '#DC2626', background: '#FEF2F2' }}>
          <b style={{ color: '#991B1B' }}>🚨 {s.offerExpiredAlert}</b>
        </div>
      )}
      {(session.watchdog_alerted_at || session.status === 'scheduled') && (
        <div className="request-box">
          <b><ShieldAlert size={15} style={{ verticalAlign: 'middle' }} /> {s.emergencyReassign}</b>
          {session.watchdog_alerted_at && <p className="hint red">{s.noShowWatchdogAlert}</p>}
          <div className="wa-row" style={{ marginTop: 6 }}>
            <select value={emergencyTutorId} onChange={(e) => setEmergencyTutorId(e.target.value)} aria-label={s.emergencyReassign}>
              <option value="">{s.tutor} —</option>
              {tutors.filter((t) => t.id !== session.tutor_id).map((p) => (
                <option key={p.id} value={p.id}>{p.full_name || p.email}</option>
              ))}
            </select>
            <button type="button" className="btn primary sm" disabled={!emergencyTutorId || waBusy} onClick={() => void runEmergencyReassign()}>
              <RefreshCw size={14} /> [{s.emergencyReassignBtn}]
            </button>
          </div>
          {emergencyDone && <p className="hint">{s.emergencyReassignDone}</p>}
        </div>
      )}
      {session.is_test && <SessionSimulator session={session} onChanged={reload} />}
      <TimePair iso={session.starts_at} studentTz={session.student_timezone ?? data.profiles.find((p) => p.id === session.student_id)?.timezone ?? null} />
      {session.status === 'needs_review' && <ReviewChoice session={session} />}
      <Disruptions session={session} />
      {session.ai_brief && (
        <div className="request-box">
          <b>{s.requestBrief}</b>
          {session.ai_brief.summary && <p>{session.ai_brief.summary}{session.ai_brief.level ? ` (${session.ai_brief.level})` : ''}</p>}
          {session.ai_brief.looks_like_assignment && <p>⚠️ {s.looksLikeAssignment}</p>}
          {session.ai_brief.files.map((f) => <small key={f.name} className="file" dir="auto">{f.name} — {f.category.replace('_', ' ')} · {f.topics}</small>)}
          {session.ai_brief.picks.length > 0 && <p>{s.suggestedTutors}: {session.ai_brief.picks.map((p, i) => `${i + 1}. ${p.name} — ${p.reason}`).join(' · ')}</p>}
        </div>
      )}
      {(session.request_note || files.length > 0) && (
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
        </div>
      )}
      <section className="wa-flow">
        <h3>{s.tutorSelection}</h3>
        <p className="hint">{s.tutorConfirmHint}</p>
        <div className="wa-row" style={{ marginBottom: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={raceMode} onChange={(e) => setRaceMode(e.target.checked)} />
            <span>{s.raceMode}</span>
          </label>
          <select value={slaOverride} onChange={(e) => setSlaOverride(e.target.value as '' | '15m' | '30m' | '2h')} aria-label={s.slaTimer}>
            <option value="">{s.slaAuto}</option>
            <option value="15m">{s.sla15m}</option>
            <option value="30m">{s.sla30m}</option>
            <option value="2h">{s.sla2h}</option>
          </select>
        </div>
        {raceMode && (
          <div style={{ marginBottom: 8 }}>
            <p className="hint">{s.raceModeHint}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {tutors.map((p) => {
                const on = raceTutorIds.includes(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`btn sm ${on ? 'primary' : ''}`}
                    onClick={() => setRaceTutorIds((prev) => on ? prev.filter((x) => x !== p.id) : prev.length < 3 ? [...prev, p.id] : prev)}
                  >
                    {p.full_name || p.email}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <div className="wa-row">
          <select value={f.tutor_id} onChange={(e) => { setF({ ...f, tutor_id: e.target.value }); setSent(false) }} aria-label={s.tutor}>
            <option value="">{s.tutor} —</option>
            {tutors.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}{p.phone ? '' : ' ⚠'}</option>)}
          </select>
          <button type="button" className="btn wa" disabled={!tutor?.phone || waBusy} onClick={sendToTutor}>
            {sent ? <Check size={15} /> : <MessageCircle size={15} />} {sent ? s.sent : s.sendTutor}
          </button>
        </div>
        {!f.tutor_id && <p className="hint">{s.pickTutor}</p>}
        {tutor && !tutor.phone && <p className="hint red">{s.noPhone}</p>}

        <h3>{s.step2}</h3>
        <div className="wa-row">
          <input type="url" dir="ltr" placeholder={s.zoomAuto} value={f.zoom_link} onChange={(e) => setF({ ...f, zoom_link: e.target.value })} />
          <button type="button" className="btn wa primary" disabled={!f.tutor_id || waBusy} onClick={() => confirm(true)}>
            <MessageCircle size={15} /> {isRequest ? s.confirmStudent : s.messageStudent}
          </button>
        </div>
        {!student?.phone && <p className="hint red">{s.noPhone}</p>}
        {waBusy && <p className="hint" role="status">{s.sessionWorking}</p>}
        {notice && <p className="hint red" role="alert">{notice}</p>}
      </section>

      <SessionCoordination id={session.id} state={session.schedule_state} admin onChanged={reload} />
      <SessionJourney session={session} admin onChanged={reload} />
      <form onSubmit={submit} className="form-grid">
        <Field label={s.status} full>
          <div className="stage">
            {STATUSES.map((st) => <button type="button" key={st} className={f.status === st ? 'on' : ''} onClick={() => setF({ ...f, status: st })}>{status(st)}</button>)}
          </div>
        </Field>
        <Field label={s.recording} full><input type="url" dir="ltr" value={f.recording_url} onChange={(e) => setF({ ...f, recording_url: e.target.value })} /></Field>
        <Field label={s.notes} full><textarea rows={4} dir="auto" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="form-actions full">
          <button type="button" className="btn danger" onClick={async () => { if (await run(() => supabase.from('sessions').delete().eq('id', session.id))) onClose() }}>{s.delete}</button>
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>{s.cancel}</button>
          {isRequest
            ? <>
                <button type="button" className="btn" onClick={async () => {
                  if (session.zoom_meeting_id) await supabase.functions.invoke('admin-assistant', { body: { action: 'revoke_session_zoom', session_id: session.id, reason: 'CANCELLED' } })
                  if (await run(() => supabase.from('sessions').update({ status: 'cancelled' }).eq('id', session.id))) onClose()
                }}>{s.decline}</button>
                <button type="button" className="btn primary" disabled={waBusy} onClick={() => confirm(false)}>{s.confirmNotifyTutor}</button>
              </>
            : <button className="btn primary">{s.save}</button>}
        </div>
      </form>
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
