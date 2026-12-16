import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Bot, ChevronDown, LoaderCircle, Mic, Paperclip, Send, Square, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { AssistantLog } from '../../lib/database.types'
import { useCrm, useS } from './data'
import { useVoiceNote } from './useVoiceNote'

type Message = Pick<AssistantLog, 'id' | 'role' | 'body' | 'created_at' | 'consumed_at'> & { pending: { summary: string }[] | null }

export default function Assistant() {
  const { s } = useS()
  const { reload } = useCrm()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const input = useRef<HTMLTextAreaElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const audioFile = useRef<HTMLInputElement>(null)
  const voice = useVoiceNote(text => {
    const combined = draft.trim() ? `${draft.trim()}\n${text}` : text
    if (combined.length > 4000) { setError(s.agentVoiceLong); return }
    setDraft(combined); setNotice(s.agentVoiceReady); setError('')
  }, setError)
  const voiceBusy = voice.recording || voice.processing || voice.starting
  const locked = busy || loading || voiceBusy
  const latest = [...messages].reverse().find(message => message.role === 'assistant')
  const pending = latest?.pending?.length && !latest.consumed_at && Date.parse(latest.created_at) > now - 30 * 60000 ? latest : null

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error: failure } = await supabase.functions.invoke('admin-assistant', { body: { action: 'history' } })
      if (failure || !Array.isArray(data?.messages)) throw failure
      setMessages(data.messages)
    } catch { setError(s.agentLoadError) }
    finally { setLoading(false) }
  }, [s.agentLoadError])

  useEffect(() => { if (open) input.current?.focus() }, [open])
  useEffect(() => { if (!open) return; const timer = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(timer) }, [open])
  useEffect(() => { if (history.current) history.current.scrollTop = history.current.scrollHeight }, [messages, busy, open])

  const close = () => { voice.cancel(); setOpen(false); trigger.current?.focus() }
  const send = async (text: string) => {
    if (!text.trim() || locked) return
    setBusy(true); setError(''); setNotice('')
    try {
      const { data, error: failure } = await supabase.functions.invoke('admin-assistant', { body: { action: 'message', message: text.trim(), pending_id: pending?.id } })
      if (failure || !Array.isArray(data?.messages)) {
        let code = ''
        try { code = (await (failure?.context as Response)?.json())?.error ?? '' } catch { /* transport error */ }
        throw new Error(code)
      }
      setMessages(data.messages)
      setDraft('')
      await reload()
    } catch (failure) {
      setError(failure instanceof Error && failure.message === 'approval_expired' ? s.agentExpired : s.agentSendError)
      await load()
    } finally { setBusy(false); input.current?.focus() }
  }
  const submit = (event: FormEvent) => { event.preventDefault(); void send(draft) }

  return <div className="crm-assistant">
    {open && <section id="crm-assistant-panel" className="assistant-panel" aria-label={s.agentTitle} onKeyDown={event => { if (event.key === 'Escape') close() }}>
      <header className="assistant-header">
        <Bot size={22} aria-hidden />
        <div><h2>{s.agentTitle}</h2><p>{s.agentSubtitle}</p></div>
        <button type="button" className="icon" onClick={close} aria-label={s.agentClose}><X size={18} /></button>
      </header>
      <div ref={history} className="assistant-history" role="log" aria-label={s.agentTitle} aria-live="polite" aria-busy={loading || busy}>
        {!messages.length && !loading && <div className="assistant-empty"><Bot size={30} aria-hidden /><p>{s.agentEmpty}</p></div>}
        {loading && !messages.length && <p className="assistant-status"><LoaderCircle size={16} className="assistant-spin" aria-hidden />{s.agentThinking}</p>}
        {messages.map(message => <article key={message.id} className={`assistant-message assistant-${message.role}`}>
          <small>{message.role === 'admin' ? s.agentYou : message.role === 'action' ? s.agentResult : s.agentTitle}</small>
          <p dir="auto">{message.body}</p>
          {message.id === pending?.id && <div className="assistant-approval">
            {pending.pending?.map((action, index) => <p key={index} dir="auto">{action.summary}</p>)}
            <div><button type="button" className="btn primary sm" disabled={locked} onClick={() => void send('yes')}>{s.agentConfirm}</button>
            <button type="button" className="btn sm" disabled={locked} onClick={() => void send('no')}>{s.agentCancel}</button></div>
          </div>}
        </article>)}
        {busy && <p className="assistant-status"><LoaderCircle size={16} className="assistant-spin" aria-hidden />{s.agentThinking}</p>}
      </div>
      {error && <div className="assistant-error" role="alert"><p>{error}</p><button type="button" className="ink-link" disabled={busy || loading} onClick={() => { setError(''); void load() }}>{s.agentRetry}</button></div>}
      {(voiceBusy || notice) && <div className="assistant-voice-status" role="status">
        {voice.recording ? <><span className="assistant-record-dot" aria-hidden />{s.agentRecording} <b className="num">{Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, '0')}</b></> : voice.processing || voice.starting ? <><LoaderCircle size={15} className="assistant-spin" aria-hidden />{s.agentTranscribing}</> : notice}
      </div>}
      <form onSubmit={submit} className="assistant-composer">
        <label className="sr-only" htmlFor="crm-assistant-input">{s.agentPlaceholder}</label>
        <textarea ref={input} id="crm-assistant-input" dir="auto" value={draft} maxLength={4000} rows={2} placeholder={s.agentPlaceholder} disabled={locked}
          onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(draft) } }} />
        <button type="submit" className="btn primary" disabled={locked || !draft.trim()} aria-label={s.agentSend}><Send size={18} /></button>
        <div className="assistant-voice-controls">
          {voice.recording ? <>
            <button type="button" className="btn sm" onClick={voice.stop}><Square size={15} aria-hidden />{s.agentStopRecording}</button>
            <button type="button" className="icon" onClick={voice.cancel} aria-label={s.agentCancelRecording} title={s.agentCancelRecording}><X size={17} /></button>
          </> : <>
            <button type="button" className="btn sm" disabled={locked} onClick={() => { setError(''); setNotice(''); void voice.start() }}><Mic size={16} aria-hidden />{s.agentRecord}</button>
            <button type="button" className="icon" disabled={locked} onClick={() => audioFile.current?.click()} aria-label={s.agentUploadAudio} title={s.agentUploadAudio}><Paperclip size={17} /></button>
          </>}
          <input ref={audioFile} type="file" accept="audio/*,.m4a,.ogg,.webm,.mp3,.wav" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) { setError(''); setNotice(''); void voice.upload(file) } }} />
        </div>
        <p>{s.agentHint}</p>
      </form>
    </section>}
    <button ref={trigger} type="button" className="assistant-tab" aria-expanded={open} aria-controls="crm-assistant-panel" aria-label={open ? s.agentClose : s.agentOpen} onClick={() => { if (open) close(); else { void load(); setOpen(true) } }}>
      {open ? <ChevronDown size={20} aria-hidden /> : <Bot size={20} aria-hidden />}<span>{s.agentTitle}</span>
    </button>
  </div>
}
