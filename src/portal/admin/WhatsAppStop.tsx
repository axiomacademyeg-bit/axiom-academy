import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleCheck, CirclePause, CirclePlay, LoaderCircle, Power, ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useS } from './data'

export default function WhatsAppStop() {
  const { s, lang } = useS()
  const [paused, setPaused] = useState<boolean | null>(null)
  const [people, setPeople] = useState(false)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [action, setAction] = useState<'pause' | 'resume'>('pause')
  const [confirmStart, setConfirmStart] = useState(false)
  const [error, setError] = useState(false)
  const [confirmedAt, setConfirmedAt] = useState<Date | null>(null)
  const requestVersion = useRef(0)
  const stopping = useRef(false)
  const refresh = useCallback(async () => {
    if (stopping.current) return
    const version = ++requestVersion.current
    try {
      const { data, error: failure } = await supabase.functions.invoke('admin-assistant', { body: { action: 'whatsapp_status' }, timeout: 10000 })
      if (version !== requestVersion.current) return
      if (failure || typeof data?.paused !== 'boolean') { setPaused(null); return }
      setPaused(data.paused); setPeople(data.people === true)
    } catch { if (version === requestVersion.current) setPaused(null) }
  }, [])
  useEffect(() => {
    const versionRef = requestVersion
    const initial = window.setTimeout(() => { void refresh() }, 0)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 20000)
    window.addEventListener('focus', refresh)
    return () => { ++versionRef.current; window.clearTimeout(initial); window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [refresh])

  const changeReplies = async (nextPaused: boolean) => {
    if (stopping.current) return
    stopping.current = true; ++requestVersion.current
    setAction(nextPaused ? 'pause' : 'resume'); setConfirmStart(false)
    setBusy(true); setError(false); setConfirmedAt(null)
    const controller = new AbortController()
    let watchdog: ReturnType<typeof window.setTimeout> | undefined
    try {
      const deadline = new Promise<never>((_resolve, reject) => {
        watchdog = window.setTimeout(() => { controller.abort(); reject(new Error('pause_timeout')) }, 15000)
      })
      const { data, error: failure } = await Promise.race([
        supabase.functions.invoke('admin-assistant', { body: { action: nextPaused ? 'pause_whatsapp' : 'resume_whatsapp', ...(!nextPaused ? { confirm_resume: true } : {}) }, signal: controller.signal, timeout: 15000 }),
        deadline,
      ])
      if (failure || data?.paused !== nextPaused) throw new Error('pause_unconfirmed')
      setPaused(nextPaused); setConfirmedAt(new Date())
    } catch { setPaused(null); setError(true) }
    finally { window.clearTimeout(watchdog); stopping.current = false; setBusy(false) }
  }

  const [open, setOpen] = useState(false)
  const live = paused === false
  const state = busy ? 'busy' : live ? (people ? 'team' : 'live') : paused === true ? 'off' : 'unknown'
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return <div className={`wa-switch wa-${state}`}>
    <button type="button" className="wa-switch-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={s.waControlTitle} title={s.waControlTitle}>
      <span className="wa-core">{busy ? <LoaderCircle size={18} className="assistant-spin" aria-hidden /> : <Power size={18} aria-hidden />}</span>
      <span className="wa-switch-label">{live ? (people ? 'TEAM' : 'LIVE') : paused === true ? 'OFF' : '…'}</span>
    </button>
    {open && <section className={`wa-pop ${busy ? 'is-busy' : ''}`} aria-busy={busy} aria-label={s.waControlTitle}>
      <div className="wa-pop-copy">
        <div className="wa-pop-head"><b><ShieldCheck size={16} aria-hidden />{s.waControlTitle}</b><i className="wa-chip">{live ? (people ? 'TEAM' : 'LIVE') : paused === true ? 'OFF' : '—'}</i></div>
        <span className="wa-pop-state" role="status">{busy ? (action === 'pause' ? s.waStopping : s.waStarting) : paused === true ? s.waRepliesPaused : paused === false ? (people ? s.waTeam : s.waRepliesActive) : s.waRepliesUnknown}</span>
        <small>{s.waStopHint}</small>
        {(busy || confirmedAt) && <div className="wa-pop-note" role="status" aria-live="polite">
          {busy ? <LoaderCircle size={18} className="assistant-spin" aria-hidden /> : <CircleCheck size={18} aria-hidden />}
          <span>{busy ? (action === 'pause' ? s.waStopWorking : s.waStartWorking) : `${action === 'pause' ? s.waStopConfirmed : s.waStartConfirmed} ${confirmedAt!.toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`}</span>
        </div>}
        {error && <p className="red" role="alert">{action === 'pause' ? s.waStopError : s.waStartError}</p>}
      </div>
      {confirmStart && <div className="wa-pop-confirm" role="group" aria-label={s.waStartConfirmTitle}>
        <p>{s.waStartConfirmText}</p>
        <div><button type="button" className="btn primary sm" onClick={() => void changeReplies(false)} disabled={busy}>{s.waStartConfirmTitle}</button>
        <button type="button" className="btn sm" onClick={() => setConfirmStart(false)} disabled={busy}>{s.cancel}</button></div>
      </div>}
      <div className="wa-pop-actions">
        {paused !== true && <button type="button" className="btn danger" onClick={() => void changeReplies(true)} disabled={busy}>
          {busy && action === 'pause' ? <LoaderCircle size={17} className="assistant-spin" aria-hidden /> : <CirclePause size={17} aria-hidden />}
          {busy && action === 'pause' ? s.waStopping : s.waStopNow}
        </button>}
        {paused === true && <button type="button" className="btn primary" onClick={() => setConfirmStart(true)} disabled={busy || confirmStart}>
          {busy && action === 'resume' ? <LoaderCircle size={17} className="assistant-spin" aria-hidden /> : <CirclePlay size={17} aria-hidden />}
          {busy && action === 'resume' ? s.waStarting : s.waStartNow}
        </button>}
        {paused === null && !busy && <button type="button" className="btn" disabled={checking} onClick={async () => { setChecking(true); try { await refresh() } finally { setChecking(false) } }}>{checking ? s.waCheckingStatus : s.waRefreshStatus}</button>}
      </div>
    </section>}
  </div>
}
