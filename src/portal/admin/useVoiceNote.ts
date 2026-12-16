import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useS } from './data'

/** Record locally, then transcribe to an editable draft. Never sends an agent command. */
export function useVoiceNote(onTranscript: (text: string) => void, onError: (message: string) => void) {
  const { s } = useS()
  const [recording, setRecording] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [starting, setStarting] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const cancelled = useRef(false)
  const alive = useRef(true)

  const release = () => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    stream.current?.getTracks().forEach(track => track.stop())
    stream.current = null
  }
  const cancel = () => {
    cancelled.current = true
    if (recorder.current?.state === 'recording') recorder.current.stop()
    release()
    setRecording(false)
  }

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      cancelled.current = true
      if (recorder.current) {
        recorder.current.onstop = null
        if (recorder.current.state === 'recording') recorder.current.stop()
      }
      if (timer.current) clearInterval(timer.current)
      stream.current?.getTracks().forEach(track => track.stop())
    }
  }, [])

  const upload = async (audio: Blob) => {
    if (!audio.size || audio.size > 10 * 1024 * 1024) { onError(s.agentVoiceTooLarge); return }
    setProcessing(true)
    try {
      const form = new FormData()
      const ext = audio.type.includes('mp4') ? 'm4a' : audio.type.includes('ogg') ? 'ogg' : 'webm'
      form.append('audio', audio, audio instanceof File ? audio.name : `voice-note.${ext}`)
      const { data, error } = await supabase.functions.invoke('admin-assistant', { body: form })
      if (error || typeof data?.transcript !== 'string' || !data.transcript.trim()) throw error
      if (alive.current) onTranscript(data.transcript.trim())
    } catch { if (alive.current) onError(s.agentVoiceError) }
    finally { if (alive.current) setProcessing(false) }
  }

  const start = async () => {
    if (starting || recording || processing) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { onError(s.agentVoiceUnsupported); return }
    setStarting(true)
    cancelled.current = false
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!alive.current || cancelled.current) { media.getTracks().forEach(track => track.stop()); return }
      stream.current = media
      const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find(type => MediaRecorder.isTypeSupported(type))
      const instance = new MediaRecorder(media, mime ? { mimeType: mime } : undefined)
      recorder.current = instance
      const chunks: Blob[] = []
      let size = 0
      instance.ondataavailable = event => {
        if (event.data.size) { chunks.push(event.data); size += event.data.size }
        if (size > 10 * 1024 * 1024 && !cancelled.current) { cancelled.current = true; if (instance.state === 'recording') instance.stop(); onError(s.agentVoiceTooLarge) }
      }
      instance.onerror = () => { cancel(); onError(s.agentVoiceError) }
      instance.onstop = () => {
        release()
        if (alive.current) setRecording(false)
        if (!cancelled.current && alive.current) void upload(new Blob(chunks, { type: instance.mimeType || 'audio/webm' }))
      }
      instance.start(1000)
      setSeconds(0); setRecording(true)
      const started = Date.now()
      timer.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - started) / 1000)
        setSeconds(elapsed)
        if (elapsed >= 120 && instance.state === 'recording') instance.stop()
      }, 500)
    } catch (error) {
      release()
      if (alive.current) onError(error instanceof DOMException && error.name === 'NotAllowedError' ? s.agentVoicePermission : s.agentVoiceError)
    } finally { if (alive.current) setStarting(false) }
  }

  return { recording, processing, starting, seconds, start, stop: () => recorder.current?.state === 'recording' && recorder.current.stop(), cancel, upload }
}
