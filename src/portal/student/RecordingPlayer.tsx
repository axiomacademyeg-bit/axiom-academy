import { useCallback, useEffect, useRef, useState } from 'react'
import { PlayCircle, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'

const MEDIA = 'https://media.axiomacademyeg.com'

/** Protected playback: a short-lived URL per viewing from the media worker, renewed while watching; no download, Axiom mark on top. */
export function WatchRecording({ sessionId, label }: { sessionId: string; label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="ink-btn" onClick={() => setOpen(true)}><PlayCircle size={15} /> {label}</button>
      {open && <Player sessionId={sessionId} onClose={() => setOpen(false)} />}
    </>
  )
}

function Player({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [err, setErr] = useState(false)
  const expRef = useRef(0)

  const fetchUrl = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession()
    const r = await fetch(`${MEDIA}/token`, { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ session_id: sessionId }) })
    if (!r.ok) throw new Error('denied')
    const d = await r.json() as { url: string; exp: number }
    expRef.current = d.exp
    return d.url
  }, [sessionId])

  useEffect(() => { fetchUrl().then(setSrc).catch(() => setErr(true)) }, [fetchUrl])

  // Renew a minute before expiry, keeping the position and play state.
  useEffect(() => {
    const t = setInterval(async () => {
      if (!src || expRef.current * 1000 - Date.now() > 60_000) return
      const v = video.current; if (!v) return
      const at = v.currentTime, playing = !v.paused
      try {
        const next = await fetchUrl()
        setSrc(next)
        requestAnimationFrame(() => { const w = video.current; if (!w) return; w.currentTime = at; if (playing) void w.play() })
      } catch { /* keep playing what is buffered */ }
    }, 20_000)
    return () => clearInterval(t)
  }, [src, fetchUrl])

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])

  return (
    <div className="ax-player" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="ax-player-box" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
        <button type="button" className="ax-player-x" aria-label="Close" onClick={onClose}><X size={18} /></button>
        {err ? <p className="ax-player-msg">Recording unavailable.</p> : !src ? <p className="ax-player-msg">…</p> : (
          <video ref={video} src={src} controls autoPlay playsInline preload="metadata"
            controlsList="nodownload noremoteplayback" disablePictureInPicture disableRemotePlayback
            onError={async () => { try { const v = video.current; const at = v?.currentTime ?? 0; setSrc(await fetchUrl()); requestAnimationFrame(() => { if (video.current) video.current.currentTime = at }) } catch { setErr(true) } }} />
        )}
        <img className="ax-player-mark" src="/favicon.svg" alt="" aria-hidden draggable={false} />
      </div>
    </div>
  )
}
