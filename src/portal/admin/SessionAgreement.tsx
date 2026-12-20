import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, Clock3, RefreshCw } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Session } from '../../lib/database.types'
import { deviceTimeZone, fmtIn, zoneCity } from '../../lib/time'
import { toLocalInput, useS, type Agreement } from './data'
import { agreementOf } from './agreement'
import PaymentChoices from './PaymentChoices'

const T = {
  ar: {
    student: 'الطالب', tutor: 'المدرّس', yes: 'وافق', wait: 'لسه مردش',
    ready: 'الطرفين وافقوا. مستني موافقتك.', applying: 'جاري تثبيت الحصة…', waitStudent: 'مستنيين رد الطالب', waitTutor: 'مستنيين رد المدرّس',
    time_passed: 'الطرفين وافقوا، بس الميعاد عدى قبل ما يتثبت. اتفق معاهم على ميعاد جديد وحطه هنا.', clash: 'الطرفين وافقوا، بس فيه حصة تانية في نفس الوقت للطالب أو المدرّس. حدد ميعاد تاني.',
    too_many_rounds: 'اقترحوا كذا ميعاد وما اتفقوش. اتفق معاهم وحدد الميعاد بنفسك.', finish_failed: 'الميعاد متفق عليه، بس التثبيت ما كملش (غالبًا زووم). جرّب تاني.',
    needs: 'الميعاد محتاج مراجعتك.', expired: 'المدرّس مردش في الوقت المحدد. ابعت الطلب تاني أو اختار مدرّس غيره.', passed: 'الميعاد ده عدى. حددوا ميعاد جديد.',
    retry: 'جرّب التثبيت تاني', paying: 'مستنيين الدفع', proof: 'الإيصال وصل. راجعه من «الدفع والسجل» تحت.',
    manual: 'حدد الميعاد بنفسك', at: 'الميعاد (بتوقيت جهازك)', consent: 'اتأكدت إن الطالب والمدرّس موافقين على الميعاد ده', set: 'سجّل الميعاد ده', setHint: 'بعد تسجيل الميعاد لازم تختار طريقة الدفع.', working: 'جاري التنفيذ…', studentTime: 'بتوقيت الطالب',
    err: { time_passed: 'ماتثبتش: الميعاد ده عدى.', clash: 'ماتثبتش: فيه حصة تانية في نفس الوقت للطالب أو المدرّس.', stale: 'ماتثبتش: الميعاد اتغير. راجع آخر ميعاد وجرّب تاني.', unfinished: 'وافقت، بس التثبيت ما كملش. التفاصيل وصلتلك على الواتساب، وتقدر تجرّب تاني.', other: 'ماتثبتش. جرّب تاني.' },
  },
  en: {
    student: 'Student', tutor: 'Tutor', yes: 'Agreed', wait: 'No answer yet',
    ready: 'Both sides agreed. Waiting for your approval.', applying: 'Confirming the session…', waitStudent: 'Waiting for the student', waitTutor: 'Waiting for the tutor',
    time_passed: 'Both sides agreed, but the time passed before it was confirmed. Agree a new time with them and set it here.', clash: 'Both sides agreed, but the student or tutor has another session then. Set another time.',
    too_many_rounds: 'They suggested several times without agreeing. Settle it with them and set the time yourself.', finish_failed: 'The time is agreed, but confirming did not finish (usually Zoom). Try again.',
    needs: 'This time needs your review.', expired: 'The tutor did not answer in time. Send the request again or pick another tutor.', passed: 'This time has passed. Set a new one.',
    retry: 'Retry confirming', paying: 'Waiting for payment', proof: 'The receipt arrived. Check it in “Payment and history” below.',
    manual: 'Set the time yourself', at: 'Time (on this device)', consent: 'I checked that the student and tutor both agree to this time', set: 'Save this time', setHint: 'After saving the time, choose how the session is paid.', working: 'Working…', studentTime: 'Student’s time',
    err: { time_passed: 'Not confirmed: that time has passed.', clash: 'Not confirmed: the student or tutor has another session then.', stale: 'Not confirmed: the time changed. Check the latest time and try again.', unfinished: 'Approved, but confirming did not finish. Details are on WhatsApp, and you can try again.', other: 'Not confirmed. Please try again.' },
  },
}

/** Where the time stands, who agreed, and the one thing the admin can do about it. */
export default function SessionAgreement({ session, thread, now, studentTz, onChanged }: {
  session: Session; thread: Agreement; now: number; studentTz: string | null; onChanged: () => Promise<void>
}) {
  const { lang } = useS()
  const t = T[lang], locale = lang === 'ar' ? 'ar' : 'en-GB', mine = deviceTimeZone()
  const a = agreementOf(session, thread, now)
  const pay = session.payment_state ?? 'none'
  const [at, setAt] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Manual time: recorded as agreed; a payment choice is still required before anything is confirmed.
  const setTime = async (iso: string) => {
    setBusy(true); setError('')
    const { error: failed } = await supabase.functions.invoke('session-coordination', { body: { session_id: session.id, revision: thread.revision, action: 'set_time', at: iso } })
    const code = failed ? (await (failed as { context?: Response }).context?.json?.().catch(() => null))?.error : null
    await onChanged()
    setBusy(false)
    if (failed) setError(code === 'time_passed' || code === 'clash' ? t.err[code as 'clash'] : ['stale_agreement', 'invalid_resolution'].includes(code) ? t.err.stale : t.err.other)
  }
  // A payment choice exists but confirming failed earlier (e.g. Zoom down): retry without choosing again.
  const retry = async () => {
    setBusy(true); setError('')
    const { data, error: failed } = await supabase.functions.invoke('admin-assistant', { body: { action: 'session_payment', step: 'retry_confirm', session_id: session.id } })
    await onChanged()
    setBusy(false)
    if (failed || !data?.ok) setError(data?.message ?? t.err.other)
  }
  const chosen = ['paid', 'trial', 'pay_later', 'free'].includes(pay)
  const choosing = ['none', 'awaiting_price'].includes(pay)

  const headline = a.stage === 'ready' ? (thread.review_reason === 'finish_failed' ? t.finish_failed : pay === 'proof_submitted' ? t.proof : ['link_sent', 'rejected'].includes(pay) ? t.paying : chosen ? t.finish_failed : t.ready)
    : a.stage === 'applying' ? t.applying
    : a.stage === 'expired' ? t.expired
    : a.stage === 'blocked' ? (thread.review_reason && thread.review_reason !== 'finish_failed' ? t[thread.review_reason] : a.student && a.tutor ? t.time_passed : t.needs)
    : a.passed ? t.passed : a.stage === 'student' ? t.waitStudent : t.waitTutor
  const manualOpen = a.stage === 'blocked' || (a.passed && a.stage !== 'expired')

  return (
    <section className={`agree ${a.stage === 'ready' ? 'is-ready' : a.stage === 'blocked' || a.passed ? 'is-blocked' : ''}`} aria-live="polite">
      <p className="agree-head">{headline}</p>
      <p className="agree-time">{fmtIn(thread.proposed_at, mine, locale)}</p>
      {studentTz && studentTz !== mine && <p className="agree-their">{t.studentTime} ({zoneCity(studentTz)}): {fmtIn(thread.proposed_at, studentTz, locale)}</p>}
      <ul className="agree-sides">
        {([['student', a.student], ['tutor', a.tutor]] as const).map(([who, ok]) => (
          <li key={who} className={ok ? 'ok' : ''}>{ok ? <Check size={16} aria-hidden /> : <Clock3 size={16} aria-hidden />}<b>{t[who]}</b><span>{ok ? t.yes : t.wait}</span></li>
        ))}
      </ul>
      {a.stage === 'ready' && choosing && <PaymentChoices session={session} onChanged={onChanged} />}
      {a.stage === 'ready' && chosen && (
        <div className="agree-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void retry()}><RefreshCw size={15} /> {busy ? t.working : t.retry}</button>
        </div>
      )}
      {error && <p className="agree-error" role="alert">{error}</p>}
      {a.stage !== 'applying' && a.stage !== 'expired' && (
        <Fold title={t.manual} open={manualOpen} key={String(manualOpen)}>
          <label className="f"><span>{t.at}</span><input type="datetime-local" value={at} min={toLocalInput(new Date(now))} onChange={(e) => { setAt(e.target.value); setConsent(false) }} disabled={busy} /></label>
          <label className="agree-check"><input type="checkbox" checked={consent} disabled={busy || !at} onChange={(e) => setConsent(e.target.checked)} /> <span>{t.consent}</span></label>
          <button type="button" className={`btn ${manualOpen ? 'primary' : ''}`} disabled={busy || !at || !consent} onClick={() => void setTime(new Date(at).toISOString())}>{busy ? t.working : t.set}</button>
          <p className="hint">{t.setHint}</p>
        </Fold>
      )}
    </section>
  )
}

/** A closed section: the title says what is inside, so the drawer stays short. */
export function Fold({ title, open = false, children }: { title: ReactNode; open?: boolean; children: ReactNode }) {
  return <details className="fold" open={open}><summary><span>{title}</span><ChevronDown size={16} aria-hidden /></summary><div className="fold-body">{children}</div></details>
}
