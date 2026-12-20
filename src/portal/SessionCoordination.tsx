import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { coordinationStrings } from './coordination-strings'
import LateNote from './LateNote'
type Thread = { revision: number; proposed_at: string; expected_party: string; state: string; agreed_at?: string | null }
export default function SessionCoordination({ id, state, minutes = 60, onChanged }: { id: string; state?: string; minutes?: number; onChanged?: () => Promise<void> }) {
 const { lang } = useI18n()
 const s = coordinationStrings[lang]
 const [thread, setThread] = useState<Thread | null>(null)
 const [at, setAt] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
 useEffect(() => {
  let active = true
  if (state && state !== 'confirmed') supabase.functions.invoke('session-coordination', { body: { session_id: id, action: 'read' } }).then(({ data }) => { if (active) setThread(data?.thread || null) })
  return () => { active = false }
 }, [id, state])
 if (!state || state === 'confirmed') return null
 const submit = async (action: string) => {
  setBusy(true); setMessage('')
  try {
   const { data, error } = await supabase.functions.invoke('session-coordination', { body: { session_id: id, revision: thread?.revision, action, at: at ? new Date(at).toISOString() : null } })
   if (error || !data?.ok) throw new Error()
   setMessage(s.success); setThread(null)
   await onChanged?.()
  } catch { setMessage(s.error) } finally { setBusy(false) }
 }
 return <aside className="panel coord" aria-live="polite" style={{ padding: 16, marginBlock: 12 }}>
  <strong>{s[(thread?.state === 'agreed' || thread?.agreed_at ? 'awaiting_admin' : state) as keyof typeof s] || s.negotiating}</strong>
  {thread && <p>{s.offer}: {new Date(thread.proposed_at).toLocaleString(lang, { dateStyle: 'full', timeStyle: 'short' })}</p>}
  {thread?.state === 'open' && thread.expected_party === 'student' && <>
   <button className="btn primary" disabled={busy} onClick={() => submit('accept')}>{s.accept}</button>
   <label style={{ display: 'block', marginTop: 12 }}>{s.counter} — {s.local}<input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} disabled={busy} /></label>
   <LateNote at={at ? new Date(at) : null} minutes={minutes} />
   <button className="btn" disabled={busy || !at} onClick={() => submit('propose')}>{s.send}</button>
   <button className="btn" disabled={busy} onClick={() => submit('reject')}>{s.askTutor}</button>
  </>}
  {message && <p role="status">{message}</p>}
 </aside>
}
