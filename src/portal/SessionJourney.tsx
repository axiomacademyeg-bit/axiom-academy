import { useEffect, useState } from 'react'
import { Check, CreditCard, Receipt, CalendarCheck, Handshake, ExternalLink } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { openExternal } from '../lib/native'
import { trackGrowthEvent } from '../lib/analytics'
import type { Session } from '../lib/database.types'

// The road from "time agreed" to "confirmed" (owner's rule, 2026-11-08): agreed → payment link → paid → confirmed.
// Students see the stages and a Pay button; the admin also gets the payment actions and the full negotiation history.

const T = {
  en: {
    agreeing: 'Agreeing a time', agreed: 'Time agreed', link: 'Payment link sent', paid: 'Payment confirmed', confirmed: 'Session confirmed',
    payLater: 'Pay later', free: 'Free trial', proof: 'Receipt received — checking', rejected: 'Receipt not accepted',
    pay: 'Pay now', payHint: 'After paying, send the receipt screenshot to us on WhatsApp.',
    sendLink: 'Send payment link', later: 'Confirm, pay later', verify: 'Verify payment', markPaid: 'Mark session paid', reject: 'Reject receipt', amount: 'Amount (AED)',
    history: 'Scheduling and payment history', by: { student: 'Student', tutor: 'Tutor', admin: 'Admin', system: 'System' } as Record<string, string>,
    kinds: { started: 'offered a time', propose: 'proposed another time', reply: 'replied', accept: 'accepted', agreed: 'both agreed', reject: 'declined the time', escalate: 'sent to admin', manual_agreement: 'set the time', resolve: 'approved', timer_recovery: 'timer recovered',
      payment_link_sent: 'sent the payment link', payment_proof_received: 'sent the receipt', payment_verified: 'verified the payment', payment_rejected: 'rejected the receipt', payment_pay_later: 'confirmed, pay later', payment_free: 'marked as free trial' } as Record<string, string>,
  },
  ar: {
    agreeing: 'جاري الاتفاق على الميعاد', agreed: 'اتفقنا على الميعاد', link: 'اتبعت لينك الدفع', paid: 'اتأكد الدفع', confirmed: 'اتثبت الموعد',
    payLater: 'الدفع لاحقًا', free: 'حصة تجريبية مجانية', proof: 'وصل الإيصال — جاري المراجعة', rejected: 'الإيصال غير مقبول',
    pay: 'ادفع دلوقتي', payHint: 'بعد الدفع ابعتلنا صورة الإيصال على الواتساب.',
    sendLink: 'ابعت لينك الدفع', later: 'ثبّت والدفع بعدين', verify: 'تأكيد الدفع', markPaid: 'تسجيل الحصة مدفوعة', reject: 'رفض الإيصال', amount: 'المبلغ (AED)',
    history: 'سجل الاتفاق والدفع', by: { student: 'الطالب', tutor: 'المدرس', admin: 'الأدمن', system: 'السيستم' } as Record<string, string>,
    kinds: { started: 'عرض ميعاد', propose: 'اقترح ميعاد تاني', reply: 'رد', accept: 'وافق', agreed: 'الطرفين اتفقوا', reject: 'رفض الميعاد', escalate: 'اتحول للأدمن', manual_agreement: 'حدد الميعاد', resolve: 'وافق', timer_recovery: 'استعادة المؤقت',
      payment_link_sent: 'بعت لينك الدفع', payment_proof_received: 'بعت الإيصال', payment_verified: 'أكد الدفع', payment_rejected: 'رفض الإيصال', payment_pay_later: 'ثبّت والدفع بعدين', payment_free: 'حصة تجريبية مجانية' } as Record<string, string>,
  },
}

type Event = { id: string; created_at: string; kind: string; by: string; at: string | null; text: string | null }
const AGREED = ['awaiting_admin', 'applying', 'confirmed']

export default function SessionJourney({ session, admin = false, onChanged }: { session: Session; admin?: boolean; onChanged?: () => Promise<void> | void }) {
  const lang = document.documentElement.lang.startsWith('ar') ? 'ar' : 'en'
  const t = T[lang]
  const pay = session.payment_state ?? 'none'
  const [events, setEvents] = useState<Event[]>([])
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (admin || pay !== 'paid' || !session.payment_amount) return
    const key = `pa_paid_${session.id}`
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, '1')
      trackGrowthEvent({ name: 'Purchase', params: { value: Number(session.payment_amount), currency: 'AED' } })
    }
  }, [admin, pay, session.id, session.payment_amount])

  useEffect(() => {
    if (!admin) return
    let live = true
    supabase.functions.invoke('session-coordination', { body: { session_id: session.id, action: 'read' } })
      .then(({ data }) => { if (live) setEvents(data?.events ?? []) })
    return () => { live = false }
  }, [admin, session.id, session.schedule_state, pay])

  const agreed = AGREED.includes(session.schedule_state) || pay !== 'none'
  const confirmed = session.schedule_state === 'confirmed'
  if (!agreed && !(admin && events.length)) return null
  // Sessions confirmed before payments were tracked: nothing to show the student.
  if (!admin && confirmed && pay === 'none') return null

  const skipped = pay === 'pay_later' || pay === 'free'
  const linkDone = ['link_sent', 'proof_submitted', 'rejected', 'paid'].includes(pay)
  const steps = [
    { key: 'agreed', icon: Handshake, label: agreed ? t.agreed : t.agreeing, done: agreed },
    { key: 'link', icon: CreditCard, label: skipped ? (pay === 'free' ? t.free : t.payLater) : t.link, done: linkDone || skipped,
      note: pay === 'link_sent' && session.payment_amount ? `${session.payment_amount} ${session.payment_currency ?? 'AED'}` : null },
    { key: 'paid', icon: Receipt, label: pay === 'proof_submitted' ? t.proof : pay === 'rejected' ? t.rejected : t.paid, done: pay === 'paid' || skipped, warn: pay === 'rejected', active: pay === 'proof_submitted' },
    { key: 'confirmed', icon: CalendarCheck, label: t.confirmed, done: confirmed },
  ]
  if (confirmed && pay === 'none') steps.splice(1, 2)
  const current = steps.findIndex((s) => !s.done)

  const act = async (step: 'link' | 'later' | 'verify' | 'reject' | 'mark') => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('admin-assistant', { body: { action: 'session_payment', step, session_id: session.id, ...((step === 'link' || step === 'mark') && Number(amount) > 0 ? { amount: Number(amount) } : {}) } })
    setMsg(error ? 'Error' : data?.message ?? '')
    setBusy(false)
    await onChanged?.()
  }

  return (
    <section className="panel journey" style={{ padding: 16, marginBlock: 12 }} aria-label={t.history}>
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

      {!admin && ['link_sent', 'rejected'].includes(pay) && session.payment_url && (
        <div style={{ marginTop: 12 }}>
          <button type="button" className="portal-btn primary" onClick={() => openExternal(session.payment_url!)}>
            <ExternalLink size={16} aria-hidden /> {t.pay}{session.payment_amount ? ` · ${session.payment_amount} ${session.payment_currency ?? 'AED'}` : ''}
          </button>
          <p style={{ marginTop: 8, fontSize: 'var(--fs-sm)', opacity: 0.8 }}>{t.payHint}</p>
        </div>
      )}

      {admin && pay !== 'paid' && agreed && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12, alignItems: 'center' }}>
          {['none', 'rejected', 'link_sent', 'pay_later'].includes(pay) && <>
            <input type="number" min={1} inputMode="numeric" placeholder={t.amount} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 120 }} disabled={busy} />
            {!confirmed && <button type="button" className="btn sm primary" disabled={busy} onClick={() => act('link')}><CreditCard size={14} /> {t.sendLink}</button>}
            {!confirmed && <button type="button" className="btn sm" disabled={busy} onClick={() => act('later')}><Check size={14} /> {t.later}</button>}
            <button type="button" className="btn sm primary" disabled={busy} onClick={() => act('mark')}><Receipt size={14} /> {t.markPaid}</button>
          </>}
          {['proof_submitted', 'link_sent', 'rejected'].includes(pay) && <button type="button" className="btn sm primary" disabled={busy} onClick={() => act('verify')}><Receipt size={14} /> {t.verify}</button>}
          {pay === 'proof_submitted' && <button type="button" className="btn sm danger" disabled={busy} onClick={() => act('reject')}>{t.reject}</button>}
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
