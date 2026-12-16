import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { useS } from './data'
import { Field } from './ui'

type TestMessage = { role: 'user' | 'assistant'; content: string; escalate?: boolean }

/** Notes the bot uses with one tutor. Tests run on the current text; only approved text reaches real chats. */
export default function TutorMemory({ tutorId }: { tutorId: string }) {
  const { s, t } = useS()
  const { profile } = useAuth()
  const [text, setText] = useState('')
  const [approved, setApproved] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [messages, setMessages] = useState<TestMessage[]>([])
  const [draft, setDraft] = useState('')
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    let live = true
    supabase.from('tutor_memory').select('draft, approved').eq('tutor_id', tutorId).maybeSingle().then(({ data, error: readError }) => {
      if (!live) return
      if (readError) setError(t.errGeneric)
      setText(data?.draft ?? '')
      setApproved(data?.approved ?? null)
      setLoaded(true)
    })
    return () => { live = false }
  }, [tutorId, t.errGeneric])

  const save = async (fields: { approved?: string | null; approved_at?: string | null; approved_by?: string | null }) => {
    setBusy(true); setError('')
    const { error: saveError } = await supabase.from('tutor_memory').upsert({ tutor_id: tutorId, draft: text, updated_at: new Date().toISOString(), ...fields })
    setBusy(false)
    if (saveError) { setError(t.errGeneric); return }
    if ('approved' in fields) setApproved(fields.approved ?? null)
  }

  const send = async (e: FormEvent) => {
    e.preventDefault()
    const content = draft.trim()
    if (!content || testing) return
    const next: TestMessage[] = [...messages, { role: 'user', content }]
    setMessages(next); setDraft(''); setTesting(true); setError('')
    const { data, error: testError } = await supabase.functions.invoke<{ reply: string; escalate: boolean }>('admin-assistant', {
      body: { action: 'tutor_memory_test', tutor_id: tutorId, memory: text, messages: next.map(({ role, content: body }) => ({ role, content: body })) },
    })
    setTesting(false)
    if (testError || !data) { setError(t.errGeneric); return }
    if (data.reply) setMessages([...next, { role: 'assistant', content: data.reply, escalate: data.escalate }])
    else setError(s.memoryNoReply)
  }

  if (!loaded) return null
  const changed = approved !== null && approved !== text
  return (
    <>
      <Field label={s.memoryNotes} full>
        <textarea rows={10} dir="auto" maxLength={6000} value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%' }} />
      </Field>
      <p><small>{s.memoryHint}</small></p>
      <p><b>{changed ? s.memoryChanged : approved !== null ? s.memoryOn : s.memoryOff}</b></p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="btn sm" disabled={busy} onClick={() => save({})}>{s.memorySave}</button>
        <button type="button" className="btn sm primary" disabled={busy || !text.trim()} onClick={() => save({ approved: text, approved_at: new Date().toISOString(), approved_by: profile?.id ?? null })}>{s.memoryApprove}</button>
        {approved !== null && <button type="button" className="btn sm danger" disabled={busy} onClick={() => save({ approved: null, approved_at: null, approved_by: null })}>{s.memoryStop}</button>}
      </div>

      <h4 style={{ marginTop: 24 }}>{s.memoryTest}</h4>
      <p><small>{s.memoryTestHint}</small></p>
      {messages.map((m, i) => (
        <p key={i} dir="auto"><b>{m.role === 'user' ? s.memoryAsTutor : s.memoryBot}:</b> {m.content}{m.escalate && <><br /><small>{s.memoryEscalates}</small></>}</p>
      ))}
      <form onSubmit={send} style={{ display: 'flex', gap: 8 }}>
        <input dir="auto" maxLength={2000} value={draft} placeholder={s.memoryTestPlaceholder} aria-label={s.memoryTest} onChange={(e) => setDraft(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
        <button className="btn sm primary" disabled={testing || !draft.trim()}>{s.memorySend}</button>
        {messages.length > 0 && <button type="button" className="btn sm" onClick={() => { setMessages([]); setError('') }}>{s.memoryReset}</button>}
      </form>
      {error && <p role="alert">{error}</p>}
    </>
  )
}
