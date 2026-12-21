import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useStudent, useT } from './data'

type Pay = { state: 'none' | 'awaiting' | 'proof_submitted' | 'paid' | 'rejected' | 'waived' | 'pay_later'; amount: number | null; reason: string | null; organizer?: string; vodafone_cash: string; instapay: string }
const EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'heic', 'pdf'])

/** A friend's own seat payment in a group class: what to pay, where, and the receipt upload. */
export default function GroupPayment({ sessionId, meId }: { sessionId: string; meId: string }) {
  const { s } = useT()
  const { reload } = useStudent()
  const [pay, setPay] = useState<Pay | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.functions.invoke('group-join', { body: { action: 'pay_info', session_id: sessionId } })
    if (data?.ok) setPay(data as Pay)
  }, [sessionId])
  useEffect(() => { void load() }, [load])

  const upload = async (f: File | undefined) => {
    if (!f) return
    const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
    if (!EXT.has(ext) || f.size <= 0 || f.size > 10 * 1024 * 1024) { setMsg(s.gpUploadErr); return }
    setBusy(true); setMsg('')
    const path = `${meId}/${sessionId}/${Date.now()}.${ext}`
    const { error: upErr } = await supabase.storage.from('session-receipts').upload(path, f, { contentType: f.type || 'application/octet-stream' })
    if (upErr) { setBusy(false); setMsg(s.gpUploadErr); return }
    const { data, error } = await supabase.functions.invoke('group-join', { body: { action: 'upload_receipt', session_id: sessionId, path } })
    setBusy(false)
    if (file.current) file.current.value = ''
    setMsg(error || !data?.ok ? s.gpUploadErr : s.gpUploadOk)
    await load()
  }

  const leave = async () => {
    if (!window.confirm(s.gpLeaveConfirm)) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('group-join', { body: { action: 'leave', session_id: sessionId } })
    setBusy(false)
    if (error || !data?.ok) { setMsg(s.gpUploadErr); return }
    await reload()
  }

  if (!pay) return null
  const line = pay.state === 'none' ? s.gpNone : pay.state === 'awaiting' ? s.gpAwaiting.replace('{amount}', String(pay.amount ?? 0))
    : pay.state === 'proof_submitted' ? s.gpProof : pay.state === 'paid' ? s.gpPaid : pay.state === 'waived' ? s.gpWaived : pay.state === 'pay_later' ? s.gpPayLater.replace('{amount}', String(pay.amount ?? 0)) : s.gpRejected
  const canUpload = pay.state === 'awaiting' || pay.state === 'rejected' || pay.state === 'pay_later'
  return (
    <section className="panel" style={{ padding: 14, marginBlock: 10, display: 'grid', gap: 8 }} aria-label={s.gpTitle}>
      <b>{s.gpTitle}</b>
      {pay.organizer && <small className="hint" dir="auto">{s.gpOrganizer.split('{name}').join(pay.organizer)}</small>}
      <span>{line}</span>
      {pay.state === 'rejected' && pay.reason && <small className="hint red" dir="auto">{pay.reason}</small>}
      {canUpload && (pay.vodafone_cash || pay.instapay) && (
        <small dir="ltr">{pay.vodafone_cash && <>Vodafone Cash: <b>{pay.vodafone_cash}</b></>}{pay.vodafone_cash && pay.instapay && ' · '}{pay.instapay && <>InstaPay: <b>{pay.instapay}</b></>}</small>
      )}
      {canUpload && (
        <>
          <button type="button" className="btn sm primary" disabled={busy} onClick={() => file.current?.click()}>{busy ? s.gpUploading : s.gpUpload}</button>
          <input ref={file} type="file" accept=".png,.jpg,.jpeg,.webp,.heic,.pdf,image/*,application/pdf" hidden onChange={(e) => void upload(e.target.files?.[0])} />
        </>
      )}
      {pay.state !== 'paid' && pay.state !== 'proof_submitted' && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void leave()}>{s.gpLeave}</button>}
      {msg && <small role="status" className="hint">{msg}</small>}
    </section>
  )
}
