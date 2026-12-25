import { useI18n } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { Check, CreditCard, Receipt, CalendarCheck, Handshake, Upload, ExternalLink } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { openFile } from '../lib/native'
import { trackGrowthEvent } from '../lib/analytics'
import type { Session } from '../lib/database.types'

// The road from "time agreed" to "confirmed" (EGP, Vodafone Cash first, InstaPay later):
// agreed → awaiting_price → admin sets EGP price → student transfers & uploads receipt (portal or WhatsApp) →
// admin confirms or rejects (reason) → session confirmed (Zoom + reminders + tutor details with NO price).

const T = {
  en: {
    trial: 'Free 20-minute trial', continue: 'Continue (pay)', stop: 'Stop at 20 minutes', trialPrompt: 'Continue with payment, or stop after 20 minutes with no charge?', paused: 'Session paused until payment is confirmed.', stopping: 'Your session will end after the free 20 minutes.',
    agreeing: 'Agreeing a time', agreed: 'Time agreed', awaitingPrice: 'Waiting for price', link: 'Waiting for payment',
    paid: 'Payment confirmed', confirmed: 'Session confirmed', payLater: 'Pay later', free: 'Free session',
    proof: 'Receipt received — checking', rejected: 'Receipt rejected — please re-upload',
    vfc: 'Vodafone Cash', insta: 'InstaPay', due: 'Payment deadline',
    uploadBtn: 'Upload receipt (image or PDF)', uploading: 'Uploading…', uploadOk: 'Receipt uploaded. We will review it shortly.',
    uploadErr: 'Could not upload receipt. Use PNG, JPG, WEBP, HEIC or PDF up to 10 MB.',
    uploadDup: 'This receipt was already used for another session. Please upload the receipt for this session.',
    uploadShort: 'Your receipt shows {total} EGP and {required} EGP is due. Please transfer the remaining {diff} EGP and upload that receipt here.', uploadOver: 'Received. Your receipt shows {total} EGP, which is {diff} EGP more than due; the team will review the extra.', uploadSame: 'We already have this receipt. {diff} EGP is still due: please upload the receipt for the remaining amount.', stillDue: 'Still due: {diff} EGP',
    payHint: 'Transfer the amount above, then upload the receipt screenshot here or send it to us on WhatsApp.',
    setPrice: 'Save price & send', markPaid: 'Mark paid', verify: 'Confirm payment', reject: 'Reject',
    rejectReason: 'Reason for rejection', viewReceipt: 'View receipt', amount: 'Amount (EGP)',
    empty: 'Nothing here yet.', history: 'Scheduling and payment history',
    by: { student: 'Student', tutor: 'Tutor', admin: 'Admin', system: 'System' } as Record<string, string>,
    kinds: {
      started: 'offered a time', propose: 'proposed another time', reply: 'replied', accept: 'accepted', agreed: 'both agreed',
      reject: 'declined the time', escalate: 'the time went to the admin', manual_agreement: 'set the time', resolve: 'approved',
      timer_recovery: 'timer recovered', payment_price_set: 'set the price', payment_link_sent: 'sent payment instructions',
      payment_proof_received: 'uploaded the receipt', payment_verified: 'confirmed payment', payment_rejected: 'rejected the receipt',
      payment_pay_later: 'confirmed, pay later', payment_free: 'marked as free',
    } as Record<string, string>,
  },
  ar: {
    trial: 'تجربة مجانية 20 دقيقة', continue: 'أكمّل (بدفع)', stop: 'أتوقف عند 20 دقيقة', trialPrompt: 'تحب تكمل بدفع ولا تقف عند الدقيقة 20 بدون رسوم؟', paused: 'الحصة موقوفة مؤقتًا لحين تأكيد الدفع.', stopping: 'الحصة هتنتهي بعد الـ 20 دقيقة المجانية.',
    agreeing: 'جاري الاتفاق على الميعاد', agreed: 'اتفقنا على الميعاد', awaitingPrice: 'في انتظار تحديد السعر', link: 'في انتظار التحويل',
    paid: 'اتأكد الدفع', confirmed: 'اتثبت الموعد', payLater: 'الدفع لاحقًا', free: 'حصة مجانية',
    proof: 'وصل الإيصال — جاري المراجعة', rejected: 'الإيصال مرفوض — ارفعه تاني',
    vfc: 'Vodafone Cash', insta: 'InstaPay', due: 'المهلة',
    uploadBtn: 'ارفع الإيصال (صورة أو PDF)', uploading: 'جاري الرفع…', uploadOk: 'الإيصال وصل وهنراجعه فورًا.',
    uploadErr: 'تعذر رفع الإيصال. استخدم صورة أو PDF بحد أقصى 10 ميجا.',
    uploadDup: 'الإيصال ده اتبعت قبل كده لحصة تانية. ارفع إيصال التحويل الخاص بالحصة دي.',
    uploadShort: 'الإيصال فيه {total} جنيه والمطلوب {required} جنيه. حوّل الباقي ({diff} جنيه) وارفع إيصاله هنا.', uploadOver: 'وصلنا. الإيصال فيه {total} جنيه، يعني {diff} جنيه زيادة عن المطلوب، والإدارة هتراجع الزيادة.', uploadSame: 'الإيصال ده وصلنا قبل كده. فاضل {diff} جنيه: ارفع إيصال تحويل الباقي.', stillDue: 'فاضل: {diff} جنيه',
    payHint: 'حوّل المبلغ فوق، وبعدين ارفع صورة الإيصال هنا أو ابعتها لنا على الواتساب.',
    setPrice: 'احفظ السعر وابعت للطالب', markPaid: 'تسجيل مدفوعة', verify: 'تأكيد الدفع', reject: 'رفض',
    rejectReason: 'سبب الرفض', viewReceipt: 'عرض الإيصال', amount: 'المبلغ (EGP)',
    empty: 'لسه مفيش حاجة هنا.', history: 'سجل الاتفاق والدفع',
    by: { student: 'الطالب', tutor: 'المدرّس', admin: 'الأدمن', system: 'السيستم' } as Record<string, string>,
    kinds: {
      started: 'عرض ميعاد', propose: 'اقترح ميعاد تاني', reply: 'رد', accept: 'وافق', agreed: 'الطرفين اتفقوا',
      reject: 'رفض الميعاد', escalate: 'اتحول للأدمن', manual_agreement: 'حدد الميعاد', resolve: 'وافق',
      timer_recovery: 'استعادة المؤقت', payment_price_set: 'حدد السعر', payment_link_sent: 'بعت تفاصيل التحويل',
      payment_proof_received: 'رفع الإيصال', payment_verified: 'أكد الدفع', payment_rejected: 'رفض الإيصال',
      payment_pay_later: 'ثبّت والدفع بعدين', payment_free: 'حصة مجانية',
    } as Record<string, string>,
  },
}

type Event = { id: string; created_at: string; kind: string; by: string; at: string | null; text: string | null }
const AGREED = ['awaiting_admin', 'applying', 'confirmed']
const ALLOWED_RECEIPT_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'heic', 'pdf'])

export default function SessionJourney({ session, admin = false, onChanged }: { session: Session; admin?: boolean; onChanged?: () => Promise<void> | void }) {
  const { lang } = useI18n()
  const t = T[lang]
  const pay = session.payment_state ?? 'none'
  const [events, setEvents] = useState<Event[]>([])
  const [amount, setAmount] = useState(() => session.payment_amount ? String(session.payment_amount) : '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [payInfo, setPayInfo] = useState<{ vodafone_cash?: string; instapay?: string }>({})
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (admin || pay !== 'paid' || !session.payment_amount) return
    const key = `ax_paid_${session.id}`
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, '1')
      trackGrowthEvent({ name: 'Purchase', params: { value: Number(session.payment_amount), currency: session.payment_currency ?? 'EGP' } })
    }
  }, [admin, pay, session.id, session.payment_amount, session.payment_currency])

  useEffect(() => {
    if (admin || !['link_sent', 'rejected', 'proof_submitted', 'pay_later'].includes(pay)) return
    let live = true
    void supabase.rpc('student_payment_instructions' as never).then(({ data }) => {
      if (live && data && typeof data === 'object') setPayInfo(data as { vodafone_cash?: string; instapay?: string })
    })
    return () => { live = false }
  }, [admin, pay])

  useEffect(() => {
    if (!admin) return
    let live = true
    supabase.functions.invoke('session-coordination', { body: { session_id: session.id, action: 'read' } })
      .then(({ data }) => { if (live) setEvents(data?.events ?? []) })
    return () => { live = false }
  }, [admin, session.id, session.schedule_state, pay])

  const agreed = AGREED.includes(session.schedule_state) || pay !== 'none'
  const confirmed = session.schedule_state === 'confirmed'
  if (!agreed && !(admin && events.length)) return admin ? <p className="hint">{t.empty}</p> : null
  if (!admin && confirmed && pay === 'none') return null

  const skipped = ['pay_later', 'free', 'trial'].includes(pay)
  const priceDone = ['link_sent', 'proof_submitted', 'rejected', 'paid'].includes(pay)
  const steps = [
    { key: 'agreed', icon: Handshake, label: agreed ? t.agreed : t.agreeing, done: agreed },
    { key: 'link', icon: CreditCard, label: skipped ? (pay === 'trial' ? t.trial : pay === 'free' ? t.free : t.payLater) : pay === 'awaiting_price' ? t.awaitingPrice : t.link, done: priceDone || skipped,
      note: ['link_sent', 'rejected'].includes(pay) && session.payment_amount ? `${session.payment_amount} EGP` : null },
    { key: 'paid', icon: Receipt, label: pay === 'proof_submitted' ? t.proof : pay === 'rejected' ? t.rejected : t.paid, done: pay === 'paid' || skipped, warn: pay === 'rejected', active: pay === 'proof_submitted' },
    { key: 'confirmed', icon: CalendarCheck, label: t.confirmed, done: confirmed },
  ]
  if (confirmed && pay === 'none') steps.splice(1, 2)
  if (skipped) steps.splice(2, 1)
  const current = steps.findIndex((s) => !s.done)

  const act = async (step: 'price' | 'verify' | 'reject' | 'mark') => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('admin-assistant', {
      body: {
        action: 'session_payment',
        step,
        session_id: session.id,
        ...((step === 'price' || step === 'mark') && Number(amount) > 0 ? { amount: Number(amount), currency: 'EGP' } : {}),
        ...(step === 'reject' ? { reason } : {}),
      },
    })
    setMsg(error ? 'Error' : data?.message ?? '')
    setBusy(false)
    await onChanged?.()
  }

  const openReceipt = async () => {
    const { data } = await supabase.functions.invoke<{ url?: string }>('admin-assistant', { body: { action: 'receipt_url', session_id: session.id } })
    if (data?.url) void openFile(data.url)
  }

  // Scenario 16: a short receipt keeps the upload open for the rest of the amount.
  const shortPaid = pay === 'proof_submitted' && String(session.payment_reject_reason ?? '').startsWith('short_payment')
  const uploadReceipt = async (file: File | undefined) => {
    if (!file) return
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!ALLOWED_RECEIPT_EXT.has(ext) || file.size <= 0 || file.size > 10 * 1024 * 1024) { setMsg(t.uploadErr); return }
    setBusy(true); setMsg('')
    const path = `${session.student_id}/${session.id}/${Date.now()}.${ext}`
    const { error: upErr } = await supabase.storage.from('session-receipts').upload(path, file, { contentType: file.type || 'application/octet-stream' })
    if (upErr) { setBusy(false); setMsg(t.uploadErr); return }
    type Diff = { total: number; required: number; diff: number }
    const { data, error } = await supabase.functions.invoke<{ ok?: boolean; error?: string; short?: Diff; over?: Diff; missing?: number }>('session-coordination', { body: { action: 'upload_receipt', session_id: session.id, path } })
    setBusy(false)
    if (fileRef.current) fileRef.current.value = ''
    const fill = (text: string, d: Partial<Diff>) => text.replace('{total}', String(d.total ?? '')).replace('{required}', String(d.required ?? '')).replace('{diff}', String(d.diff ?? ''))
    setMsg(data?.error === 'duplicate_receipt' ? t.uploadDup : data?.error === 'same_receipt' ? fill(t.uploadSame, { diff: data.missing })
      : error || !data?.ok ? t.uploadErr : data.short ? fill(t.uploadShort, data.short) : data.over ? fill(t.uploadOver, data.over) : t.uploadOk)
    await onChanged?.()
  }

  return (
    <section className={admin ? 'journey' : 'panel journey'} style={admin ? undefined : { padding: 16, marginBlock: 12 }} aria-label={t.history}>
      {session.is_trial && <p className="hint">{t.trial}</p>}
      {!admin && session.is_trial && session.status === 'scheduled' && session.trial_prompt_sent_at && !session.trial_student_choice && <div>
        <p>{t.trialPrompt}</p>
        {(['continue', 'stop'] as const).map((choice) => <button key={choice} type="button" className="portal-btn" disabled={busy} onClick={async () => {
          setBusy(true)
          try {
            const { data, error } = await supabase.functions.invoke('session-coordination', { body: { action: 'trial_choice', session_id: session.id, choice } })
            setMsg(error ? 'Error' : data?.message ?? '')
            await onChanged?.()
          } finally { setBusy(false) }
        }}>{t[choice]}</button>)}
      </div>}
      {session.trial_continue_paused_at && pay !== 'paid' && <p role="status">{t.paused}</p>}
      {session.trial_student_choice === 'stop' && <p>{t.stopping}</p>}
      {admin && session.free_reason && <p>{t.free}: {session.free_reason}</p>}
      <ol className="journey-steps">
        {steps.map((s, i) => {
          const Icon = s.done ? Check : s.icon
          const state = s.warn ? 'warn' : s.done ? 'done' : i === current || s.active ? 'now' : 'todo'
          return (
            <li key={s.key} className={`journey-step ${state}`}>
              <span className="journey-dot"><Icon size={14} aria-hidden /></span>
              <span className="journey-label">{s.label}{s.note ? <small> · {s.note}</small> : null}</span>
            </li>
          )
        })}
      </ol>

      {!admin && (['link_sent', 'rejected', 'pay_later'].includes(pay) || shortPaid) && (
        <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
          {session.payment_amount ? <p><b>{session.payment_amount} EGP</b></p> : null}
          {shortPaid && <p style={{ color: '#F0C062' }}>{t.stillDue.replace('{diff}', String(Math.round((Number(session.payment_amount ?? 0) - Number(session.payment_received_amount ?? 0)) * 100) / 100))}</p>}
          {payInfo.vodafone_cash && <p dir="ltr">{t.vfc}: <b>{payInfo.vodafone_cash}</b></p>}
          {payInfo.instapay && <p dir="ltr">{t.insta}: <b>{payInfo.instapay}</b></p>}
          {session.payment_due_at && (
            <p style={{ fontSize: 'var(--fs-sm)', opacity: 0.85 }}>
              {t.due}: {new Date(session.payment_due_at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
            </p>
          )}
          {pay === 'rejected' && session.payment_reject_reason && (
            <p style={{ color: '#F0C062' }}>{session.payment_reject_reason}</p>
          )}
          <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.webp,.heic,.pdf" hidden onChange={(e) => void uploadReceipt(e.target.files?.[0])} />
          <button type="button" className="portal-btn primary" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Upload size={16} aria-hidden /> {busy ? t.uploading : t.uploadBtn}
          </button>
          <p style={{ fontSize: 'var(--fs-sm)', opacity: 0.8 }}>{t.payHint}</p>
        </div>
      )}

      {admin && pay !== 'paid' && agreed && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12, alignItems: 'center' }}>
          {['none', 'awaiting_price', 'rejected', 'link_sent', 'pay_later'].includes(pay) && <>
            <input type="number" min={1} inputMode="numeric" placeholder={t.amount} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 130 }} disabled={busy} />
            {(!confirmed || (session.is_trial && session.trial_student_choice === 'continue') || Number(session.owed_hours) > 0) && <button type="button" className="btn sm primary" disabled={busy || !(Number(amount) > 0)} onClick={() => act('price')}><CreditCard size={14} /> {t.setPrice}</button>}
            <button type="button" className="btn sm" disabled={busy || !(Number(amount) > 0)} onClick={() => act('mark')}><Receipt size={14} /> {t.markPaid}</button>
          </>}
          {session.payment_proof_drive_id && (
            <button type="button" className="btn sm" onClick={() => void openReceipt()}><ExternalLink size={14} /> {t.viewReceipt}</button>
          )}
          {pay === 'proof_submitted' && <button type="button" className="btn sm primary" disabled={busy} onClick={() => act('verify')}><Receipt size={14} /> {t.verify}</button>}
          {pay === 'proof_submitted' && (
            <>
              <input type="text" placeholder={t.rejectReason} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: 180 }} disabled={busy} />
              <button type="button" className="btn sm danger" disabled={busy} onClick={() => act('reject')}>{t.reject}</button>
            </>
          )}
        </div>
      )}
      {msg && <p role="status" style={{ marginTop: 8 }}>{msg}</p>}

      {admin && events.length > 0 && (
        <details style={{ marginTop: 12 }} open={!confirmed}>
          <summary>{t.history}</summary>
          <ol className="journey-history">
            {events.map((e) => (
              <li key={e.id}>
                <time>{new Date(e.created_at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</time>
                {' · '}<b>{t.by[e.by] ?? e.by}</b> {t.kinds[e.kind] ?? e.kind}
                {e.at && <> — <b>{new Date(e.at).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</b></>}
                {e.text && <> — <q>{e.text}</q></>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
}
