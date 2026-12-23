import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'

export type Role = 'student' | 'tutor' | 'admin'
export type Kind = 'text' | 'image' | 'file' | 'voice' | 'need_session'
export type Thread = {
  id: string; status: 'open' | 'closed' | 'blocked'; team: boolean; subject: string | null; student: string | null; tutor: string | null; tutor_id?: string | null; student_id?: string | null
  waiting_since: string | null; unread: number; last: { kind: Kind; body: string | null; mine: boolean; at: string } | null
  held?: number; questions?: number; reported_at?: string | null; report_reason?: string | null
}
export type Message = { id: string; from: 'student' | 'tutor' | 'team'; mine: boolean; kind: Kind; body: string | null; file_name: string | null; size: number | null; status: 'checking' | 'delivered' | 'held' | 'rejected'; at: string; reason?: string | null; delivered_body?: string | null }
export type TutorSpeed = { id: string; name: string | null; answers: number; avg_min: number }

/** Waiting long enough (or on us) that an admin should look at it. */
export const needsMe = (t: Thread) => Boolean(t.held || t.reported_at || (t.waiting_since && (t.team || Date.now() - Date.parse(t.waiting_since) > 30 * 60000)))

export async function support<T>(body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke('support', { body })
  if (!error) return { data: data as T, error: null }
  const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
  return { data: null, error: detail?.error ?? 'generic' }
}

/** Runs now, every `ms` while the page is visible, and at once when the person returns to it. */
export function usePoll(run: () => Promise<void>, ms: number) {
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void run() }
    const first = setTimeout(tick, 0), id = setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => { clearTimeout(first); clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [run, ms])
}

// MP4 first: every phone can play it back. WebM is the fallback for older Chrome and Firefox.
const TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus']
const MAX_MS = 120000
/** Records up to two minutes. `done` gets the recording, never called when it is discarded. */
export function useRecorder(done: (f: File) => void, fail: (code: 'no_mic' | 'no_rec') => void) {
  const rec = useRef<MediaRecorder | null>(null)
  const keep = useRef(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const stop = useCallback((save: boolean) => {
    keep.current = save
    if (rec.current?.state === 'recording') rec.current.stop()
  }, [])
  useEffect(() => () => stop(false), [stop])
  useEffect(() => {
    if (startedAt === null) return
    const id = setInterval(() => { const ms = Date.now() - startedAt; setElapsed(ms); if (ms >= MAX_MS) stop(true) }, 250)
    return () => clearInterval(id)
  }, [startedAt, stop])

  const start = async () => {
    const type = typeof MediaRecorder === 'undefined' || !navigator.mediaDevices ? null : TYPES.find((t) => MediaRecorder.isTypeSupported(t))
    if (!type) return fail('no_rec')
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { return fail('no_mic') }
    const r = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 48000 })
    const chunks: Blob[] = []
    keep.current = false
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      rec.current = null; setStartedAt(null); setElapsed(0)
      const mime = type.split(';')[0]
      if (keep.current && chunks.length) done(new File(chunks, `voice.${mime === 'audio/mp4' ? 'm4a' : mime.slice(6)}`, { type: mime }))
    }
    rec.current = r
    r.start(500)
    setElapsed(0); setStartedAt(Date.now())
  }
  return { recording: startedAt !== null, elapsed, start, stop }
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', m4a: 'audio/mp4', webm: 'audio/webm', ogg: 'audio/ogg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
export const ACCEPT = 'image/*,.pdf,.docx,.pptx,.xlsx'
export const MAX_BYTES = 20 * 1024 * 1024

/** iPhones hand over HEIC photos and cameras make very large ones: redraw as a JPEG that every device shows. */
export async function prepareFile(f: File): Promise<File> {
  const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
  if (!f.type.startsWith('image/') || (f.size < 1.5e6 && ['jpg', 'jpeg', 'png', 'webp'].includes(ext))) return f
  try {
    const bmp = await createImageBitmap(f)
    const k = Math.min(1, 2200 / Math.max(bmp.width, bmp.height))
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) })
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    g.drawImage(bmp, 0, 0, c.width, c.height)
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.88))
    return blob ? new File([blob], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : f
  } catch { return f }
}

export async function sendMessage(thread: string, text: string, file: File | null): Promise<string | null> {
  let extra: Record<string, unknown> = {}
  if (file) {
    if (file.size > MAX_BYTES) return 'too_large'
    const mime = MIME[file.name.split('.').pop()?.toLowerCase() ?? '']
    if (!mime) return 'bad_file'
    const { data, error } = await support<{ path: string; token: string }>({ action: 'upload', thread, mime, size: file.size })
    if (!data) return error
    const up = await supabase.storage.from('support-chat').uploadToSignedUrl(data.path, data.token, file, { contentType: mime })
    if (up.error) return 'generic'
    extra = { path: data.path, name: file.name }
  }
  return (await support({ action: 'send', thread, text, ...extra })).error
}
