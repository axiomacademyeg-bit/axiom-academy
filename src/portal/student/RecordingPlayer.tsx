import { useCallback, useEffect, useRef, useState } from 'react'
import { Play, PlayCircle, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'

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

/** The big lime play button on a recording poster: one tap plays the video inline in the protected player. */
export function PosterPlay({ sessionId, label }: { sessionId: string; label: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="pc-poster play" aria-label={label} onClick={() => setOpen(true)}><span className="pc-play"><Play size={34} fill="currentColor" /></span></button>
      {open && <Player sessionId={sessionId} onClose={() => setOpen(false)} />}
    </>
  )
}

function Player({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [parts, setParts] = useState<number[]>([])
  const [part, setPart] = useState<number | null>(null)
  const [err, setErr] = useState(false)
  const expRef = useRef(0)
  const { profile, user } = useAuth()
  const tag = `${profile?.full_name ?? user?.email ?? ''} · ${(profile?.phone ?? '').slice(-4)}`.trim()

  const fetchUrl = useCallback(async (wantedPart: number | null = part) => {
    const { data: { session } } = await supabase.auth.getSession()
    const r = await fetch(`${MEDIA}/token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sessionId, ...(wantedPart ? { part: wantedPart } : {}) }),
    })
    if (!r.ok) throw new Error('denied')
    const d = await r.json() as { url: string; exp: number; parts?: number[]; part?: number | null }
    expRef.current = d.exp
    if (Array.isArray(d.parts)) setParts(d.parts)
    if (d.part != null) setPart(d.part)
    return d.url
  }, [sessionId, part])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        const r = await fetch(`${MEDIA}/token`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: sessionId }),
        })
        if (!r.ok) throw new Error('denied')
        const d = await r.json() as { url: string; exp: number; parts?: number[]; part?: number | null }
        if (!live) return
        expRef.current = d.exp
        if (Array.isArray(d.parts)) setParts(d.parts)
        if (d.part != null) setPart(d.part)
        setSrc(d.url)
      } catch {
        if (live) setErr(true)
      }
    })()
    return () => { live = false }
  }, [sessionId])

  // Renew a minute before expiry, keeping the position and play state.
  useEffect(() => {
    const t = setInterval(async () => {
      if (!src || expRef.current * 1000 - Date.now() > 60_000) return
      const v = video.current; if (!v) return
      const at = v.currentTime, playing = !v.paused
      try {
        const next = await fetchUrl(part)
        setSrc(next)
        requestAnimationFrame(() => { const w = video.current; if (!w) return; w.currentTime = at; if (playing) void w.play() })
      } catch { /* keep playing what is buffered */ }
    }, 20_000)
    return () => clearInterval(t)
  }, [src, part, fetchUrl])

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])

  return (
    <div className="ax-player" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="ax-player-box" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
        <button type="button" className="ax-player-x" aria-label="Close" onClick={onClose}><X size={18} /></button>
        {parts.length > 1 && (
          <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
            {parts.map((n) => (
              <button
                key={n}
                type="button"
                className={`ink-btn${n === part ? ' on' : ''}`}
                onClick={() => { setSrc(null); setErr(false); fetchUrl(n).then(setSrc).catch(() => setErr(true)) }}
              >
                Part {n}
              </button>
            ))}
          </div>
        )}
        {err ? <p className="ax-player-msg">Recording unavailable.</p> : !src ? <p className="ax-player-msg">…</p> : (
          <video ref={video} src={src} controls autoPlay playsInline preload="metadata"
            controlsList="nodownload noremoteplayback" disablePictureInPicture disableRemotePlayback
            onError={async () => { try { const v = video.current; const at = v?.currentTime ?? 0; setSrc(await fetchUrl(part)); requestAnimationFrame(() => { if (video.current) video.current.currentTime = at }) } catch { setErr(true) } }} />
        )}
        {tag && <span className="ax-wm" aria-hidden>{tag}</span>}
        {tag && <span className="ax-wm b" aria-hidden>{tag}</span>}
        <img className="ax-player-mark" src="/favicon.svg" alt="" aria-hidden draggable={false} />
      </div>
    </div>
  )
}
