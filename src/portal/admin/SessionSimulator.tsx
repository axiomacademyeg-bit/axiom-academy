import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, FastForward, Play, RefreshCw, ShieldAlert, UserCheck, Video, XCircle } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Session, SessionAuditLog } from '../../lib/database.types'
import { useCrm, useS } from './data'

export default function SessionSimulator({ session, onChanged }: { session: Session; onChanged: () => void }) {
  const { s, fmtDate } = useS()
  const { data, nameOf } = useCrm()
  const tutors = data.profiles.filter((p) => p.role === 'tutor' || p.role === 'admin')

  const [logs, setLogs] = useState<SessionAuditLog[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [raceMode, setRaceMode] = useState(() => (session.candidate_tutor_ids?.length ?? 0) > 1)
  const [selectedTutors, setSelectedTutors] = useState<string[]>(() =>
    session.candidate_tutor_ids?.length ? session.candidate_tutor_ids : session.tutor_id ? [session.tutor_id] : [],
  )
  const [slaOverride, setSlaOverride] = useState<'' | '15m' | '30m' | '2h'>((session.offer_sla_label as '' | '15m' | '30m' | '2h') ?? '')
  const [reassignTutorId, setReassignTutorId] = useState('')

  const loadLogs = async () => {
    const { data: rows } = await supabase
      .from('session_audit_logs')
      .select('*')
      .eq('session_id', session.id)
      .order('created_at', { ascending: true })
    if (rows) setLogs(rows as SessionAuditLog[])
  }

  useEffect(() => {
    let live = true
    void supabase
      .from('session_audit_logs')
      .select('*')
      .eq('session_id', session.id)
      .order('created_at', { ascending: true })
      .then(({ data: rows }) => {
        if (live && rows) setLogs(rows as SessionAuditLog[])
      })
    return () => { live = false }
  }, [session.id, session.lifecycle_state, session.updated_at])

  const trigger = async (simAction: string, extra?: Record<string, unknown>) => {
    setBusy(simAction)
    setStatusMsg(null)
    const { data: res, error } = await supabase.functions.invoke('admin-assistant', {
      body: {
        action: 'simulator',
        session_id: session.id,
        sim_action: simAction,
        ...extra,
      },
    })
    setBusy(null)
    if (error || !res?.ok) {
      setStatusMsg(`⚠️ ${res?.error ?? error?.message ?? 'Action rejected'}`)
    } else {
      setStatusMsg(`✅ ${simAction}`)
    }
    await loadLogs()
    onChanged()
  }

  const toggleTutor = (id: string) => {
    if (!raceMode) {
      setSelectedTutors([id])
      return
    }
    setSelectedTutors((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 6 ? [...prev, id] : prev,
    )
  }

  // Partition logs into Student WhatsApp preview, Admin/System timeline, and Tutor WhatsApp preview
  const studentMsgs = logs.filter((l) =>
    ['confirmed_notice_student', 'readiness_reminder_student', 't_minus_5m_link_dispatched_student', 'watchdog_ping_student', 'early_leave_recovery_student'].includes(l.event) ||
    (l.detail && (l.detail as { party?: string }).party === 'student'),
  )
  const tutorMsgs = logs.filter((l) =>
    ['tutor_offer_sent', 'tutor_offer_nudge', 'tutor_offer_expired_notice', 'race_slot_claimed_notice', 'confirmed_notice_tutor', 'readiness_reminder_tutor', 't_minus_5m_link_dispatched_tutor', 'watchdog_ping_tutor', 'early_leave_recovery_tutor', 'emergency_reassign_tutor'].includes(l.event) ||
    (l.detail && (l.detail as { party?: string }).party === 'tutor'),
  )

  const candidates = session.candidate_tutor_ids?.length
    ? session.candidate_tutor_ids
    : selectedTutors.length
      ? selectedTutors
      : session.tutor_id
        ? [session.tutor_id]
        : []

  return (
    <section className="request-box" style={{ marginTop: 12, border: '2px solid #3A3A38', borderRadius: 12, padding: 14, background: '#232322' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <div>
          <b style={{ color: '#3A3A38', fontSize: 15 }}>🧪 {s.simulatorTitle}</b>
          <p className="hint" style={{ margin: '2px 0 0' }}>{s.simZeroExternalTraffic}</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="tag" style={{ background: 'rgba(198,244,50,.1)', color: '#3A3A38', fontWeight: 700 }}>
            {session.lifecycle_state ?? 'NEW_BOOKING'}
          </span>
          {session.offer_sla_label && (
            <span className="tag">SLA: {session.offer_sla_label}</span>
          )}
          <button type="button" className="btn sm" onClick={() => void loadLogs()} title="Refresh">
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {statusMsg && (
        <p className="hint" style={{ padding: '6px 10px', borderRadius: 8, background: statusMsg.startsWith('⚠️') ? '#FEE2E2' : '#DCFCE7', color: statusMsg.startsWith('⚠️') ? '#F3A6B5' : '#8FE3B0', marginBottom: 10 }}>
          {statusMsg}
        </p>
      )}

      {/* 3-Column Simulator Layout */}
      <div className="sim-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, alignItems: 'start' }}>
        {/* Column 1: Student WhatsApp Preview */}
        <div style={{ background: '#232322', border: '1px solid #E2E8F0', borderRadius: 10, padding: 10 }}>
          <header style={{ borderBottom: '1px solid #232322', paddingBottom: 6, marginBottom: 8 }}>
            <b style={{ fontSize: 13 }}>📱 {s.simColStudent}</b>
            <small className="muted" style={{ display: 'block' }}>{nameOf(session.student_id)}</small>
          </header>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
            {studentMsgs.length === 0 ? (
              <small className="muted">{s.simNoEvents}</small>
            ) : (
              studentMsgs.map((m) => {
                const det = (m.detail ?? {}) as { body?: string; join_url?: string; zoom_link_included?: boolean; buttons?: string[] }
                return (
                  <div key={m.id} style={{ background: 'rgba(47,163,107,.12)', border: '1px solid #A7F3D0', borderRadius: 8, padding: 8, fontSize: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <b>{m.event}</b>
                      <small className="muted">{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small>
                    </div>
                    {det.body && <p style={{ whiteSpace: 'pre-line', margin: '4px 0' }} dir="auto">{det.body}</p>}
                    {det.zoom_link_included === false && (
                      <small style={{ color: '#8FE3B0', fontWeight: 600 }}>✓ No Zoom URL in confirmation (T-5m deferred)</small>
                    )}
                    {det.join_url && (
                      <small style={{ display: 'block', color: '#3A3A38', wordBreak: 'break-all' }}>🔗 {det.join_url}</small>
                    )}
                  </div>
                )
              })
            )}
          </div>
          <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #232322', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button type="button" className="btn sm" disabled={Boolean(busy)} onClick={() => void trigger('simulate_join', { party: 'student' })}>
              <Video size={13} /> [{s.simStudentJoin}]
            </button>
            <button type="button" className="btn sm" disabled={Boolean(busy)} onClick={() => void trigger('simulate_early_leave', { party: 'student' })}>
              <AlertTriangle size={13} /> [Send Fresh Link]
            </button>
          </div>
        </div>

        {/* Column 2: Admin Controls & Time-Travel Triggers */}
        <div style={{ background: '#232322', border: '1px solid #CBD5E1', borderRadius: 10, padding: 10 }}>
          <header style={{ borderBottom: '1px solid #232322', paddingBottom: 6, marginBottom: 8 }}>
            <b style={{ fontSize: 13 }}>🎛️ {s.simColAdmin}</b>
            {session.offer_expires_at && (
              <small className="muted" style={{ display: 'block' }}>
                {s.offerExpiresAt}: {fmtDate(session.offer_expires_at)}
              </small>
            )}
          </header>

          {/* Checkpoint 1: Tutor Assignment + Urgent Race Mode + SLA Override */}
          <div style={{ marginBottom: 10, padding: 8, background: '#232322', borderRadius: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
              <input type="checkbox" checked={raceMode} onChange={(e) => setRaceMode(e.target.checked)} />
              {s.raceMode}
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
              {tutors.map((t) => {
                const active = selectedTutors.includes(t.id)
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`btn sm ${active ? 'primary' : ''}`}
                    onClick={() => toggleTutor(t.id)}
                  >
                    {t.full_name || t.email}
                  </button>
                )
              })}
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
              <select value={slaOverride} onChange={(e) => setSlaOverride(e.target.value as '' | '15m' | '30m' | '2h')} style={{ fontSize: 12, padding: '4px 6px' }}>
                <option value="">{s.slaAuto}</option>
                <option value="15m">{s.sla15m}</option>
                <option value="30m">{s.sla30m}</option>
                <option value="2h">{s.sla2h}</option>
              </select>
              <button
                type="button"
                className="btn sm primary"
                disabled={Boolean(busy) || selectedTutors.length === 0}
                onClick={() => void trigger('assign_tutor', { tutor_ids: selectedTutors, sla_override: slaOverride || undefined })}
              >
                <Play size={13} /> [{s.simAssignTutor}]
              </button>
            </div>
          </div>

          {/* Time-Travel & Checkpoint 2 Triggers */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <button type="button" className="btn sm" disabled={Boolean(busy)} onClick={() => void trigger('simulate_nudge')}>
              <Clock size={13} /> [{s.simMidpointNudge}]
            </button>
            <button type="button" className="btn sm danger" disabled={Boolean(busy)} onClick={() => void trigger('fast_forward_expiry')}>
              <FastForward size={13} /> [{s.simFastForwardExpiry}]
            </button>
            <button type="button" className="btn sm primary" disabled={Boolean(busy)} onClick={() => void trigger('admin_approve')}>
              <CheckCircle2 size={13} /> [{s.simApproveCheckpoint2}]
            </button>
            <button type="button" className="btn sm" disabled={Boolean(busy)} onClick={() => void trigger('simulate_readiness')}>
              <Clock size={13} /> [{s.simReadinessCheck}]
            </button>
            <button type="button" className="btn sm primary" disabled={Boolean(busy)} onClick={() => void trigger('simulate_t_minus_5m')}>
              <Video size={13} /> [{s.simDispatchTMinus5}]
            </button>
            <button type="button" className="btn sm danger" disabled={Boolean(busy)} onClick={() => void trigger('simulate_t_plus_5m_no_show')}>
              <ShieldAlert size={13} /> [{s.simNoShowTPlus5}]
            </button>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 4 }}>
              <select value={reassignTutorId} onChange={(e) => setReassignTutorId(e.target.value)} style={{ fontSize: 12, flex: 1 }}>
                <option value="">{s.tutor} —</option>
                {tutors.map((t) => <option key={t.id} value={t.id}>{t.full_name || t.email}</option>)}
              </select>
              <button
                type="button"
                className="btn sm"
                disabled={Boolean(busy) || !reassignTutorId}
                onClick={() => void trigger('simulate_emergency_reassign', { tutor_id: reassignTutorId })}
              >
                [{s.simEmergencyReassign}]
              </button>
            </div>
            <button type="button" className="btn sm danger" disabled={Boolean(busy)} onClick={() => void trigger('simulate_cancel')}>
              <XCircle size={13} /> [{s.simCancelTombstone}]
            </button>
          </div>
        </div>

        {/* Column 3: Tutor WhatsApp Preview */}
        <div style={{ background: '#232322', border: '1px solid #E2E8F0', borderRadius: 10, padding: 10 }}>
          <header style={{ borderBottom: '1px solid #232322', paddingBottom: 6, marginBottom: 8 }}>
            <b style={{ fontSize: 13 }}>🎓 {s.simColTutor}</b>
            <small className="muted" style={{ display: 'block' }}>
              {candidates.length ? candidates.map((id) => nameOf(id)).join(' · ') : nameOf(session.tutor_id)}
            </small>
          </header>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
            {tutorMsgs.length === 0 ? (
              <small className="muted">{s.simNoEvents}</small>
            ) : (
              tutorMsgs.map((m) => {
                const det = (m.detail ?? {}) as { body?: string; tutor_id?: string; tutor_name?: string; offer_expires_at?: string; join_url?: string }
                return (
                  <div key={m.id} style={{ background: 'rgba(74,144,217,.14)', border: '1px solid #BFDBFE', borderRadius: 8, padding: 8, fontSize: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <b>{m.event}</b>
                      <small className="muted">{det.tutor_name ?? (det.tutor_id ? nameOf(det.tutor_id) : '')}</small>
                    </div>
                    {det.body && <p style={{ whiteSpace: 'pre-line', margin: '4px 0' }} dir="auto">{det.body}</p>}
                    {det.offer_expires_at && (
                      <small style={{ display: 'block', color: '#B45309', fontWeight: 600 }}>⏳ SLA Deadline: {fmtDate(det.offer_expires_at)}</small>
                    )}
                    {det.join_url && (
                      <small style={{ display: 'block', color: '#8DB8F0', wordBreak: 'break-all' }}>🔗 {det.join_url}</small>
                    )}
                  </div>
                )
              })
            )}
          </div>
          <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #232322', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {candidates.map((tid) => (
              <button
                key={tid}
                type="button"
                className="btn sm primary"
                disabled={Boolean(busy)}
                onClick={() => void trigger('tutor_accept', { tutor_id: tid })}
              >
                <UserCheck size={13} /> [{s.simAcceptSlot}: {nameOf(tid)}]
              </button>
            ))}
            <button type="button" className="btn sm" disabled={Boolean(busy)} onClick={() => void trigger('simulate_join', { party: 'tutor' })}>
              <Video size={13} /> [{s.simTutorJoin}]
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
