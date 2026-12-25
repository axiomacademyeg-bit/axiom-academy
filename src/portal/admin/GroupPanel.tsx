import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { ExternalLink, openExternal } from '../../lib/native'
import type { Session } from '../../lib/database.types'
import { useCrm, useS } from './data'

const TX = {
  en: {
    title: 'Group class', make: 'Make this a group class', seatsLabel: 'Seats (including the organizer)', save: 'Save', copy: 'Copy link', copied: 'Copied',
    wa: 'Send link on WhatsApp', people: 'In this class', noPhone: 'no WhatsApp number', next: 'What is left to do',
    msg: 'Join the Axiom Academy class: {subject}, {when}. Take your seat here: {link}',
    full: 'The group is full ({taken}/{size}).', open: 'Share the invite link: {left} seat(s) still open ({taken}/{size}).',
    closes: 'The invite link closes {when} (12 hours before the class).', closed: 'The invite link is closed (the class starts in under 12 hours). If someone still needs a seat, raise the seat count yourself and add them.',
    tutorNo: 'No tutor yet: choose one and send the request.', tutorOk: 'Tutor chosen.',
    timeNo: 'The time is not confirmed: finish the time agreement and approve it.', timeOk: 'Time confirmed.',
    payNo: 'Payment is not set: choose how to charge (the organizer pays first; set the price in EGP, group prices are decided by the owner).', payOk: 'Payment handled.',
    phoneNo: '{names}: no WhatsApp number, so class messages cannot reach them. Ask for the number and add it in Students.', phonesOk: 'Everyone has a WhatsApp number.',
    sizeWarn: 'Seats cannot go below the students already in.',
    st: { none: 'No price yet', awaiting: 'Waiting for payment', proof_submitted: 'Receipt to check', paid: 'Paid', rejected: 'Receipt rejected', waived: 'No charge', pay_later: 'Pay later (owed)' },
    sendPrice: 'Send price', amountLbl: 'Amount (EGP)', viewReceipt: 'View receipt', confirmPay: 'Confirm payment', rejectPay: 'Reject', rejectWhy: 'Why is the receipt rejected? (the friend will see this)',
    release: 'Release seat', releaseAsk: 'Release this friend\'s seat? They lose their place in the class.', unpaid: '{names}: seat not paid yet.', allPaid: 'All friends have paid.', actionFail: 'That did not work. Reload and try again.',
  },
  ar: {
    title: 'حصة جروب', make: 'حوّلها لحصة جروب', seatsLabel: 'عدد الأماكن (مع صاحب الحجز)', save: 'حفظ', copy: 'نسخ الرابط', copied: 'تم النسخ',
    wa: 'ابعت الرابط على واتساب', people: 'المشتركين في الحصة', noPhone: 'مفيش رقم واتساب', next: 'المتبقي عليك',
    msg: 'انضم لحصة أكسيوم أكاديمي: {subject}، {when}. احجز مكانك من هنا: {link}',
    full: 'الجروب مكتمل ({taken}/{size}).', open: 'شارك رابط الدعوة: لسه {left} مكان فاضي ({taken}/{size}).',
    closes: 'رابط الدعوة بيقفل {when} (قبل الحصة بـ 12 ساعة).', closed: 'رابط الدعوة اتقفل (الحصة بعد أقل من 12 ساعة). لو حد لسه محتاج مكان، زوّد عدد الأماكن بنفسك وضيفه.',
    tutorNo: 'مفيش مدرّس لسه: اختار واحد وابعت الطلب.', tutorOk: 'المدرّس متحدد.',
    timeNo: 'الموعد لسه ما اتأكدش: كمّل الاتفاق على الميعاد واعتمده.', timeOk: 'الموعد متأكد.',
    payNo: 'الدفع لسه ما اتحددش: اختار طريقة الدفع (صاحب الحجز بيدفع الأول، وحدد السعر بالجنيه، أسعار الجروب بيحددها المالك).', payOk: 'الدفع تمام.',
    phoneNo: '{names}: مفيش رقم واتساب، فرسايل الحصة مش هتوصلهم. اطلب الرقم وضيفه من صفحة الطلبة.', phonesOk: 'كل المشتركين عندهم رقم واتساب.',
    sizeWarn: 'عدد الأماكن ما ينفعش يبقى أقل من الطلبة اللي دخلوا.',
    st: { none: 'مفيش سعر لسه', awaiting: 'مستني الدفع', proof_submitted: 'إيصال للمراجعة', paid: 'مدفوع', rejected: 'الإيصال مرفوض', waived: 'بدون رسوم', pay_later: 'ادفع بعدين (مستحق)' },
    sendPrice: 'ابعت السعر', amountLbl: 'المبلغ (EGP)', viewReceipt: 'شوف الإيصال', confirmPay: 'أكّد الدفع', rejectPay: 'ارفض', rejectWhy: 'سبب رفض الإيصال؟ (الطالب هيشوفه)',
    release: 'إلغاء المكان', releaseAsk: 'تلغي مكان الصاحب ده؟ هيفقد مكانه في الحصة.', unpaid: '{names}: لسه ما دفعوش مكانهم.', allPaid: 'كل الأصحاب دفعوا.', actionFail: 'ما نفعش. حدّث الصفحة وجرّب تاني.',
  },
}

type PayState = 'none' | 'awaiting' | 'proof_submitted' | 'paid' | 'rejected' | 'waived' | 'pay_later'
type Person = { id: string; joined_at: string; pay_state: PayState; pay_amount: number | null }

/** Admin view of a group class: invite link, who is in, and a checklist of what is still missing. */
export default function GroupPanel({ session }: { session: Session }) {
  const { lang } = useS()
  const { data, nameOf, reload } = useCrm()
  const t = TX[lang === 'ar' ? 'ar' : 'en']
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [people, setPeople] = useState<Person[]>([])
  const [size, setSize] = useState(session.group_size ?? 3)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const isGroup = Boolean(session.is_group)
  const [tick, setTick] = useState(0)
  const [amounts, setAmounts] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!isGroup) return
    let live = true
    void supabase.from('session_participants').select('student_id, joined_at, pay_state, pay_amount').eq('session_id', session.id).order('joined_at').then(({ data: rows }) => {
      if (live) setPeople((rows ?? []).map((r) => ({ id: r.student_id, joined_at: r.joined_at, pay_state: ((r as { pay_state?: PayState }).pay_state ?? 'none'), pay_amount: (r as { pay_amount?: number | null }).pay_amount ?? null })))
    })
    return () => { live = false }
  }, [isGroup, session.id, session.student_count, tick])

  const link = session.invite_code ? `https://axiomacademyeg.com/dashboard/join/${session.invite_code}` : ''
  const subject = data.subjects.find((x) => x.id === session.subject_id)?.title ?? ''
  const startsAt = new Date(session.starts_at)
  const when = `${startsAt.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}, ${startsAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
  const closesMs = startsAt.getTime() - 12 * 3600e3
  const taken = Math.max(people.length, session.student_count ?? 1)
  const seats = session.group_size ?? size

  const todo = useMemo(() => {
    const rows: { ok: boolean; text: string }[] = []
    const fill = (x: string) => x.replace('{taken}', String(taken)).replace('{size}', String(seats)).replace('{left}', String(Math.max(0, seats - taken)))
    rows.push(taken >= seats ? { ok: true, text: fill(t.full) } : { ok: false, text: fill(t.open) })
    rows.push(Date.now() < closesMs ? { ok: true, text: t.closes.replace('{when}', new Date(closesMs).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) } : { ok: false, text: t.closed })
    rows.push(session.tutor_id ? { ok: true, text: t.tutorOk } : { ok: false, text: t.tutorNo })
    rows.push(session.schedule_state === 'confirmed' ? { ok: true, text: t.timeOk } : { ok: false, text: t.timeNo })
    rows.push(['paid', 'trial', 'free', 'pay_later'].includes(session.payment_state ?? 'none') ? { ok: true, text: t.payOk } : { ok: false, text: t.payNo })
    const noPhone = people.filter((p) => !(data.profiles.find((x) => x.id === p.id)?.phone ?? '').replace(/\D/g, '')).map((p) => nameOf(p.id))
    rows.push(noPhone.length ? { ok: false, text: t.phoneNo.replace('{names}', noPhone.join(', ')) } : { ok: true, text: t.phonesOk })
    const unpaid = people.filter((p) => p.id !== session.student_id && !['paid', 'waived'].includes(p.pay_state)).map((p) => nameOf(p.id))
    rows.push(unpaid.length ? { ok: false, text: t.unpaid.replace('{names}', unpaid.join(', ')) } : { ok: true, text: t.allPaid })
    return rows
  }, [taken, seats, session.tutor_id, session.schedule_state, session.payment_state, people, data.profiles, nameOf, t, locale, closesMs])

  const act = async (body: Record<string, unknown>) => {
    setBusy(true); setErr(null)
    const { data: res, error } = await supabase.functions.invoke('group-join', { body: { ...body, session_id: session.id } })
    setBusy(false)
    if (error || !res?.ok) { setErr(t.actionFail); return null }
    setTick((n) => n + 1)
    return res as { url?: string }
  }
  const viewReceipt = async (id: string) => { const res = await act({ action: 'receipt_url', student_id: id }); if (res?.url) void openExternal(res.url) }

  const save = async (patch: { is_group: boolean; group_size: number | null }) => {
    setBusy(true); setErr(null)
    const { error } = await supabase.from('sessions').update(patch).eq('id', session.id)
    setBusy(false)
    if (error) return setErr(error.message.includes('group_size') ? t.sizeWarn : error.message)
    await reload()
  }

  if (['completed', 'cancelled', 'no_show'].includes(session.status)) return null
  if (!isGroup) {
    return (
      <div className="group-panel" style={{ display: 'grid', gap: 8, margin: '8px 0' }}>
        <b>{t.title}</b>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label={t.seatsLabel}>{[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          <button type="button" className="btn sm" disabled={busy} onClick={() => save({ is_group: true, group_size: size })}>{t.make}</button>
        </div>
        {err && <p className="agree-error" role="alert">{err}</p>}
      </div>
    )
  }

  const msg = t.msg.replace('{subject}', subject).replace('{when}', when).replace('{link}', link)
  return (
    <div className="group-panel" style={{ display: 'grid', gap: 10, margin: '8px 0' }}>
      <b>{t.title} · {taken}/{seats}</b>
      <input readOnly dir="ltr" value={link} onFocus={(e) => e.currentTarget.select()} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn sm" onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true) }}>{copied ? t.copied : t.copy}</button>
        <ExternalLink className="btn sm primary" href={`https://wa.me/?text=${encodeURIComponent(msg)}`}>{t.wa}</ExternalLink>
        <select value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label={t.seatsLabel}>{[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}</select>
        {size !== session.group_size && <button type="button" className="btn sm" disabled={busy} onClick={() => save({ is_group: true, group_size: size })}>{t.save}</button>}
      </div>
      {err && <p className="agree-error" role="alert">{err}</p>}
      <small className="muted">{t.people}</small>
      <ul style={{ margin: 0, paddingInlineStart: 18 }}>
        {people.map((p) => {
          const phone = (data.profiles.find((x) => x.id === p.id)?.phone ?? '').replace(/\D/g, '')
          const friend = p.id !== session.student_id
          return (
            <li key={p.id} style={{ marginBlock: 6 }}>
              <bdi>{nameOf(p.id)}</bdi>{!friend ? ' ★' : ''}{!phone && <small className="muted"> · {t.noPhone}</small>}
              {friend && (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
                  <small className="muted">{t.st[p.pay_state]}{p.pay_amount != null ? ` · ${p.pay_amount} EGP${lang === 'ar' ? ' للفرد' : ' per student'}` : ''}</small>
                  {['none', 'awaiting', 'rejected', 'waived', 'pay_later'].includes(p.pay_state) && (
                    <>
                      <input type="number" min={0} inputMode="numeric" aria-label={t.amountLbl} placeholder={t.amountLbl} style={{ width: 110 }} value={amounts[p.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [p.id]: e.target.value })} />
                      <button type="button" className="btn sm" disabled={busy || amounts[p.id] === undefined || amounts[p.id] === ''} onClick={() => act({ action: 'set_price', student_id: p.id, amount: Number(amounts[p.id]) })}>{t.sendPrice}</button>
                    </>
                  )}
                  {['proof_submitted', 'rejected', 'paid'].includes(p.pay_state) && p.pay_state !== 'paid' && <button type="button" className="btn sm" disabled={busy} onClick={() => viewReceipt(p.id)}>{t.viewReceipt}</button>}
                  {['none', 'awaiting', 'rejected', 'pay_later'].includes(p.pay_state) && <button type="button" className="btn sm" disabled={busy} onClick={() => { if (window.confirm(t.releaseAsk)) void act({ action: 'remove', student_id: p.id }) }}>{t.release}</button>}
                  {p.pay_state === 'pay_later' && <button type="button" className="btn sm primary" disabled={busy} onClick={() => act({ action: 'verify', student_id: p.id })}>{t.confirmPay}</button>}
                  {p.pay_state === 'proof_submitted' && (
                    <>
                      <button type="button" className="btn sm primary" disabled={busy} onClick={() => act({ action: 'verify', student_id: p.id })}>{t.confirmPay}</button>
                      <button type="button" className="btn sm" disabled={busy} onClick={() => { const reason = window.prompt(t.rejectWhy) ?? ''; void act({ action: 'reject', student_id: p.id, reason }) }}>{t.rejectPay}</button>
                    </>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <small className="muted">{t.next}</small>
      <ul style={{ margin: 0, paddingInlineStart: 18, listStyle: 'none' }}>
        {todo.map((row, i) => <li key={i}>{row.ok ? '✓' : '○'} {row.text}</li>)}
      </ul>
    </div>
  )
}
