import { useState } from 'react'
import { CreditCard, Gift, Hourglass, NotebookPen, Ticket } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Session } from '../../lib/database.types'
import { useCrm, useS } from './data'

// The four ways an agreed session can be paid. Nothing confirms a session without one of them.
const T = {
  en: {
    title: 'How is this session paid?',
    payNow: 'Pay now', payNowHint: 'Student gets the Vodafone Cash details and uploads a receipt. Zoom is created only after you confirm the payment.',
    trial: 'Free 20-minute trial', trialHint: 'Zoom and reminders now. At minute 15 the student chooses Continue (pay) or Stop. First session only.',
    trialUsed: 'This student already had a trial.', override: 'Grant another trial anyway',
    later: 'Pay later', laterHint: 'Confirm now. The amount is added to the Owed list on the Payments page.',
    free: 'Free', freeHint: 'Confirm now. Nothing is owed. A reason is required.',
    amount: 'Amount (EGP)', hours: 'Hours owed (optional)', reason: 'Reason',
    send: 'Save price and send to student', confirmTrial: 'Confirm as free trial', confirmLater: 'Confirm, pay later', confirmFree: 'Confirm as free',
    credit: 'Use credit', creditHint: 'The student has credit from a cancelled class. One credit is used and the class is confirmed free.', confirmCredit: 'Use 1 credit and confirm',
    working: 'Working…',
  },
  ar: {
    title: 'الحصة دي هتتدفع إزاي؟',
    payNow: 'الدفع الآن', payNowHint: 'الطالب يوصله رقم Vodafone Cash ويرفع الإيصال. لينك Zoom يتعمل بعد ما تأكد الدفع بس.',
    trial: 'تجربة مجانية 20 دقيقة', trialHint: 'Zoom والتذكيرات دلوقتي. في الدقيقة 15 الطالب يختار يكمل (بدفع) أو يقف. لأول حصة بس.',
    trialUsed: 'الطالب ده خد التجربة قبل كده.', override: 'اديله تجربة تانية برضه',
    later: 'الدفع لاحقًا', laterHint: 'ثبّت دلوقتي. المبلغ يتسجل في قائمة «مستحقات» في صفحة الدفع.',
    free: 'مجانية', freeHint: 'ثبّت دلوقتي. مفيش مبلغ مستحق. لازم تكتب السبب.',
    amount: 'المبلغ (EGP)', hours: 'عدد الساعات المستحقة (اختياري)', reason: 'السبب',
    send: 'احفظ السعر وابعت للطالب', confirmTrial: 'ثبّت كتجربة مجانية', confirmLater: 'ثبّت والدفع بعدين', confirmFree: 'ثبّت كحصة مجانية',
    credit: 'استخدم الرصيد', creditHint: 'الطالب عنده رصيد من حصة اتلغت. هيتخصم رصيد حصة واحدة والحصة تتثبت مجانًا.', confirmCredit: 'اخصم رصيد حصة وثبّت',
    working: 'جاري التنفيذ…',
  },
}

type Choice = 'price' | 'trial' | 'later' | 'free' | 'credit'

export default function PaymentChoices({ session, onChanged }: { session: Session; onChanged: () => Promise<void> | void }) {
  const { lang } = useS()
  const { data } = useCrm()
  const t = T[lang]
  const [pick, setPick] = useState<Choice | null>(null)
  const [amount, setAmount] = useState(session.payment_amount ? String(session.payment_amount) : '')
  const [hours, setHours] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const student = data.profiles.find((p) => p.id === session.student_id)
  const otherTrial = data.sessions.some((x) => x.id !== session.id && x.student_id === session.student_id && x.status !== 'cancelled' && (x.is_trial || x.status === 'completed' || Boolean(x.finished_at)))
  const trialUsed = Boolean(student?.trial_used) || otherTrial
  const credits = Number(student?.free_session_credits ?? 0)

  const run = async (step: Choice) => {
    setBusy(true); setMsg('')
    const body: Record<string, unknown> = { action: 'session_payment', step, session_id: session.id }
    if (step === 'price' || step === 'later') body.amount = Number(amount)
    if (step === 'later' && Number(hours) > 0) body.hours = Number(hours)
    if (step === 'free') body.reason = reason.trim()
    const { data: res, error } = await supabase.functions.invoke('admin-assistant', { body })
    setBusy(false)
    setMsg(error ? 'Error' : res?.message ?? '')
    await onChanged()
  }

  const options: { key: Choice; icon: typeof CreditCard; label: string; hint: string }[] = [
    { key: 'price', icon: CreditCard, label: t.payNow, hint: t.payNowHint },
    { key: 'trial', icon: Hourglass, label: t.trial, hint: t.trialHint },
    { key: 'later', icon: NotebookPen, label: t.later, hint: t.laterHint },
    { key: 'free', icon: Gift, label: t.free, hint: t.freeHint },
    ...(credits > 0 ? [{ key: 'credit' as const, icon: Ticket, label: `${t.credit} (${credits})`, hint: t.creditHint }] : []),
  ]
  const amountOk = Number(amount) > 0

  return (
    <div className="pay-choices">
      <p className="agree-head">{t.title}</p>
      <div className="contact-row" role="radiogroup" aria-label={t.title}>
        {options.map((o) => (
          <button key={o.key} type="button" role="radio" aria-checked={pick === o.key} className={`btn sm ${pick === o.key ? 'primary' : ''}`} disabled={busy} onClick={() => { setPick(o.key); setMsg('') }}>
            <o.icon size={14} aria-hidden /> {o.label}
          </button>
        ))}
      </div>
      {pick && <p className="hint">{options.find((o) => o.key === pick)!.hint}</p>}
      {(pick === 'price' || pick === 'later') && (
        <div className="contact-row">
          <input type="number" min={1} inputMode="numeric" placeholder={t.amount} aria-label={t.amount} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={busy} style={{ width: 140 }} />
          {pick === 'later' && <input type="number" min={0} step="0.5" placeholder={t.hours} aria-label={t.hours} value={hours} onChange={(e) => setHours(e.target.value)} disabled={busy} style={{ width: 180 }} />}
          <button type="button" className="btn primary" disabled={busy || (!amountOk && !(pick === 'later' && Number(hours) > 0))} onClick={() => void run(pick)}>{busy ? t.working : pick === 'price' ? t.send : t.confirmLater}</button>
        </div>
      )}
      {pick === 'trial' && (
        <div className="contact-row">
          {trialUsed && <>
            <span className="hint red">{t.trialUsed}</span>
          </>}
          <button type="button" className="btn primary" disabled={busy || trialUsed} onClick={() => void run('trial')}>{busy ? t.working : t.confirmTrial}</button>
        </div>
      )}
      {pick === 'free' && (
        <div className="contact-row">
          <input type="text" dir="auto" maxLength={300} placeholder={t.reason} aria-label={t.reason} value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} style={{ minWidth: 220 }} />
          <button type="button" className="btn primary" disabled={busy || !reason.trim()} onClick={() => void run('free')}>{busy ? t.working : t.confirmFree}</button>
        </div>
      )}
      {pick === 'credit' && (
        <div className="contact-row">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void run('credit')}>{busy ? t.working : t.confirmCredit}</button>
        </div>
      )}
      {msg && <p role="status" className="hint">{msg}</p>}
    </div>
  )
}
