import { useEffect, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Session } from '../../lib/database.types'
import { useCrm, useS } from './data'

// The road of one booking, from the request to the session day. Each step shows when it happened and who did it;
// a step with details (the time negotiation, the payment) opens on click. The next step to happen is highlighted.

type Ev = { id: number; kind: string; actor: string | null; payload: Record<string, unknown> | null; created_at: string }

const T = {
  en: {
    title: 'Where this booking is', requested: 'Request received', tutor: 'Tutor chosen', times: 'Time discussion', agreed: 'Time agreed',
    payment: 'Payment', confirmed: 'Session confirmed', held: 'Session day', done: 'Completed', waiting: 'Waiting', now: 'Next',
    started: 'offered a time', propose: 'suggested another time', accept: 'accepted', reply: 'replied', reject: 'declined', agreedBoth: 'both agreed', manual: 'time set by the admin', escalate: 'sent to the admin',
    pay: { none: 'Payment choice not set', awaiting_price: 'Waiting for the price', link_sent: 'Waiting for the transfer', proof_submitted: 'Receipt received — checking', rejected: 'Receipt rejected', paid: 'Payment confirmed', pay_later: 'Pay later', free: 'Free session', trial: 'Free 20-minute trial' } as Record<string, string>,
    by: { student: 'Student', tutor: 'Tutor', admin: 'Admin' } as Record<string, string>,
  },
  ar: {
    title: 'الحجز وصل لفين', requested: 'وصل الطلب', tutor: 'اتحدد المدرّس', times: 'الاتفاق على الميعاد', agreed: 'اتفقنا على الميعاد',
    payment: 'الدفع', confirmed: 'الحصة اتأكدت', held: 'يوم الحصة', done: 'خلصت', waiting: 'مستني', now: 'الخطوة الجاية',
    started: 'عرض ميعاد', propose: 'اقترح ميعاد تاني', accept: 'وافق', reply: 'رد', reject: 'رفض', agreedBoth: 'اتفق الطرفين', manual: 'الأدمن حدد الميعاد', escalate: 'اتحوّل للأدمن',
    pay: { none: 'لسه ما اتحددش الدفع', awaiting_price: 'مستني تحديد السعر', link_sent: 'مستني التحويل', proof_submitted: 'وصل الإيصال — بيتراجع', rejected: 'الإيصال مرفوض', paid: 'اتأكد الدفع', pay_later: 'الدفع لاحقًا', free: 'حصة مجانية', trial: 'تجربة مجانية 20 دقيقة' } as Record<string, string>,
    by: { student: 'الطالب', tutor: 'المدرّس', admin: 'الأدمن' } as Record<string, string>,
  },
}

type Step = { key: string; label: string; at: string | null; state: 'done' | 'now' | 'todo'; detail: string[] }

export default function Roadmap({ session: x }: { session: Session }) {
  const { lang, fmtDate } = useS()
  const { nameOf } = useCrm()
  const t = T[lang === 'ar' ? 'ar' : 'en']
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [events, setEvents] = useState<Ev[]>([])
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void supabase.from('session_coordination_events').select('id, kind, actor, payload, created_at').eq('session_id', x.id).order('id')
      .then(({ data }) => { if (live) setEvents((data ?? []) as unknown as Ev[]) })
    return () => { live = false }
  }, [x.id, x.schedule_state, x.payment_state])

  const roleOf = (id: string | null) => id === x.student_id ? 'student' : id === x.tutor_id || (x.candidate_tutor_ids ?? []).includes(id ?? '') ? 'tutor' : 'admin'
  const clock = (e: Ev) => typeof e.payload?.at === 'string' ? new Date(String(e.payload.at)).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
  const label = (e: Ev) => {
    const word = e.kind === 'agreed' ? t.agreedBoth : e.kind === 'manual_agreement' ? t.manual : ((t as Record<string, unknown>)[e.kind] as string | undefined) ?? e.kind
    return `${t.by[roleOf(e.actor)]}${e.actor ? ` (${nameOf(e.actor)})` : ''} ${word}${clock(e) ? ` · ${clock(e)}` : ''}`
  }
  const negotiation = events.filter((e) => ['started', 'propose', 'accept', 'reply', 'reject', 'escalate'].includes(e.kind))
  const agreedEv = events.find((e) => e.kind === 'agreed' || e.kind === 'manual_agreement')
  const pay = x.payment_state ?? 'none'
  const confirmed = x.schedule_state === 'confirmed'
  const candidates = x.candidate_tutor_ids ?? []
  const hasTutor = Boolean(x.tutor_id || candidates.length)
  const paidLike = ['paid', 'pay_later', 'free', 'trial'].includes(pay)
  const done = x.status === 'completed'
  const agreed = Boolean(agreedEv) || ['agreed', 'confirmed'].includes(String(x.schedule_state))
  const when = new Date(x.starts_at).toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

  const flow: (Omit<Step, 'state'> & { reached: boolean })[] = [
    { key: 'requested', label: t.requested, at: x.created_at, detail: [], reached: true },
    { key: 'tutor', label: t.tutor, at: hasTutor ? (events[0]?.created_at ?? x.created_at) : null, detail: hasTutor ? [x.tutor_id ? nameOf(x.tutor_id) : candidates.map((id) => nameOf(id)).join(' · ')] : [], reached: hasTutor },
    { key: 'times', label: t.times, at: negotiation[0]?.created_at ?? null, detail: negotiation.map(label), reached: negotiation.length > 0 },
    { key: 'agreed', label: t.agreed, at: agreedEv?.created_at ?? null, detail: agreed ? [when] : [], reached: agreed },
    { key: 'payment', label: `${t.payment} · ${t.pay[pay] ?? pay}`, at: x.paid_at ?? x.payment_proof_at ?? null, detail: x.payment_amount ? [`${x.payment_amount} EGP`] : [], reached: paidLike },
    { key: 'confirmed', label: t.confirmed, at: confirmed ? x.updated_at : null, detail: [], reached: confirmed },
    { key: 'held', label: done ? t.done : t.held, at: done ? (x.finished_at ?? x.starts_at) : x.starts_at, detail: [], reached: done },
  ]
  const firstTodo = flow.findIndex((s) => !s.reached)
  const steps: Step[] = flow.map((s, i) => ({ key: s.key, label: s.label, at: s.at, detail: s.detail, state: s.reached ? 'done' : i === firstTodo ? 'now' : 'todo' }))

  return (
    <section className="roadmap" aria-label={t.title}>
      <h3>{t.title}</h3>
      <ol>
        {steps.map((st) => {
          const canOpen = st.detail.length > 0
          const isOpen = open === st.key
          return (
            <li key={st.key} className={`rm-${st.state}`}>
              <span className="rm-dot" aria-hidden>{st.state === 'done' ? <Check size={14} /> : null}</span>
              <button type="button" className="rm-head" disabled={!canOpen} aria-expanded={canOpen ? isOpen : undefined} onClick={() => setOpen(isOpen ? null : st.key)}>
                <b>{st.label}</b>
                <small>{st.state === 'now' ? t.now : st.at ? fmtDate(st.at) : t.waiting}</small>
                {canOpen && <ChevronDown size={15} className={isOpen ? 'up' : ''} aria-hidden />}
              </button>
              {isOpen && <ul className="rm-detail">{st.detail.map((d, i) => <li key={i}>{d}</li>)}</ul>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
