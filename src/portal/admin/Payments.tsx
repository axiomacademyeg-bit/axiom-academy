import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { CourseEarning, CoursePayout, Payment, PaymentStatus } from '../../lib/database.types'
import { matches, useCrm, useS } from './data'
import { Chips, Drawer, Empty, Field, Kpi, PageHeader, Pill, SearchBox } from './ui'

const STATUSES: PaymentStatus[] = ['pending', 'paid', 'refunded', 'failed']
const CURRENCIES = ['EGP', 'USD']

const sumBy = (list: Payment[]) => list.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.currency]: (acc[p.currency] ?? 0) + Number(p.amount) }), {})

export default function Payments() {
  const { s, lang, status, fmtDate, fmtMoney } = useS()
  const { data, nameOf } = useCrm()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<PaymentStatus | 'all'>('all')
  const [editing, setEditing] = useState<Payment | 'new' | null>(null)
  const [seatDebts, setSeatDebts] = useState<{ session_id: string; student_id: string; pay_amount: number | null }[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      const r = await supabase.from('session_participants').select('session_id, student_id, pay_amount').eq('pay_state', 'pay_later')
      if (live) setSeatDebts((r.data ?? []) as typeof seatDebts)
    })()
    return () => { live = false }
  }, [data.sessions.length])

  const searched = useMemo(() => data.payments.filter((p) => matches(q, nameOf(p.student_id), p.package, p.currency)), [data.payments, q, nameOf])
  const counts = Object.fromEntries(STATUSES.map((st) => [st, searched.filter((p) => p.status === st).length]))
  const rows = filter === 'all' ? searched : searched.filter((p) => p.status === filter)
  const money = (m: Record<string, number>) => Object.entries(m).map(([c, n]) => fmtMoney(n, c)).join(' · ') || '—'

  return (
    <>
      <PageHeader title={s.payments} actions={<button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} /> {s.record}</button>} />
      <PaymentSettingsCard />
      <GroupPricesCard />
      <CoursePayablesCard />
      <section className="panel" style={{ padding: 16, marginBottom: 16 }}>
        <h2>{lang === 'ar' ? 'المستحقات' : 'Owed'}</h2>
        <div className="table-wrap"><table className="tbl">
          <thead><tr><th>{s.student}</th><th>{s.sessions}</th><th>{s.amount}</th><th>{lang === 'ar' ? 'الساعات المستحقة' : 'Hours owed'}</th></tr></thead>
          <tbody>{data.sessions.filter((x) => Number(x.owed_hours) > 0 && x.payment_state !== 'paid' && x.status !== 'cancelled').map((x) => (
            <tr key={x.id}><td>{nameOf(x.student_id)}</td><td><a href={`/admin/sessions?open=${x.id}`}>S-{x.ref}</a></td><td>{x.payment_amount ? fmtMoney(x.payment_amount, 'EGP') : '—'}</td><td>{x.owed_hours}</td></tr>
          ))}
            {seatDebts.filter((d) => data.sessions.some((x) => x.id === d.session_id && x.status !== 'cancelled')).map((d) => {
              const x = data.sessions.find((y) => y.id === d.session_id)!
              return <tr key={`${d.session_id}-${d.student_id}`}><td>{nameOf(d.student_id)} <small className="hint">({lang === 'ar' ? 'مكان صاحب' : 'friend seat'})</small></td><td><a href={`/admin/sessions?open=${x.id}`}>S-{x.ref}</a></td><td>{d.pay_amount ? fmtMoney(d.pay_amount, 'EGP') : '—'}</td><td>{x.owed_hours}</td></tr>
            })}</tbody>
        </table></div>
        {!seatDebts.length && !data.sessions.some((x) => Number(x.owed_hours) > 0 && x.payment_state !== 'paid' && x.status !== 'cancelled') && <p className="hint">{s.nothing}</p>}
      </section>
      <div className="kpis two">
        <Kpi label={s.total} value={money(sumBy(data.payments.filter((p) => p.status === 'paid')))} />
        <Kpi label={s.outstanding} value={money(sumBy(data.payments.filter((p) => p.status === 'pending')))} />
      </div>

      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        <Chips value={filter} options={STATUSES} counts={counts} label={status} onChange={setFilter} />
      </div>

      <div className="table-wrap">
        {rows.length === 0 ? <Empty>{s.nothing}</Empty> : (
          <table className="tbl">
            <thead><tr><th>{s.student}</th><th>{s.package}</th><th className="end">{s.amount}</th><th>{s.status}</th><th className="hide-sm">{s.paidAt}</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} onClick={() => setEditing(p)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setEditing(p)}>
                  <td><bdi>{nameOf(p.student_id)}</bdi></td>
                  <td dir="auto">{p.package}</td>
                  <td className="end num"><b>{fmtMoney(Number(p.amount), p.currency)}</b></td>
                  <td><Pill value={p.status} /></td>
                  <td className="hide-sm muted">{p.paid_at ? fmtDate(p.paid_at) : '—'}</td>
                </tr>
              ))}
              {seatDebts.filter((d) => data.sessions.some((x) => x.id === d.session_id && x.status !== 'cancelled')).map((d) => {
              const x = data.sessions.find((y) => y.id === d.session_id)!
              return <tr key={`${d.session_id}-${d.student_id}`}><td>{nameOf(d.student_id)} <small className="hint">({lang === 'ar' ? 'مكان صاحب' : 'friend seat'})</small></td><td><a href={`/admin/sessions?open=${x.id}`}>S-{x.ref}</a></td><td>{d.pay_amount ? fmtMoney(d.pay_amount, 'EGP') : '—'}</td><td>{x.owed_hours}</td></tr>
            })}
          </tbody>
          </table>
        )}
      </div>

      {editing && <PaymentDrawer payment={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function PaymentSettingsCard() {
  const { lang } = useS()
  const [vfc, setVfc] = useState('')
  const [insta, setInsta] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let alive = true
    void supabase.functions.invoke<{ settings?: { vodafone_cash?: string; instapay?: string } }>('admin-assistant', {
      body: { action: 'payment_settings_get' },
    }).then(({ data }) => {
      if (!alive || !data?.settings) return
      setVfc(data.settings.vodafone_cash ?? '')
      setInsta(data.settings.instapay ?? '')
    })
    return () => { alive = false }
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('admin-assistant', {
      body: { action: 'payment_settings_save', vodafone_cash: vfc, instapay: insta },
    })
    setSaving(false)
    setMsg(error || !data?.ok ? (lang === 'ar' ? 'تعذر الحفظ.' : 'Could not save settings.') : (lang === 'ar' ? 'تم حفظ بيانات الدفع.' : 'Payment settings saved.'))
  }

  return (
    <section className="panel" style={{ padding: 16, marginBottom: 16 }}>
      <h2 style={{ fontSize: 'var(--fs-base)', marginBottom: 10 }}>
        {lang === 'ar' ? 'بيانات التحويل (مصر — EGP)' : 'Payment details (Egypt — EGP)'}
      </h2>
      <form onSubmit={save} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        <Field label={lang === 'ar' ? 'رقم Vodafone Cash' : 'Vodafone Cash number'}>
          <input dir="ltr" value={vfc} onChange={(e) => setVfc(e.target.value)} placeholder="010…" />
        </Field>
        <Field label={lang === 'ar' ? 'حساب InstaPay (لاحقًا)' : 'InstaPay handle (later)'}>
          <input dir="ltr" value={insta} onChange={(e) => setInsta(e.target.value)} placeholder="name@instapay" />
        </Field>
        <button className="btn primary" disabled={saving}>
          {saving ? (lang === 'ar' ? 'جاري الحفظ…' : 'Saving…') : (lang === 'ar' ? 'حفظ' : 'Save')}
        </button>
      </form>
      {msg && <p role="status" className="hint" style={{ marginTop: 8 }}>{msg}</p>}
    </section>
  )
}

function GroupPricesCard() {
  const { lang } = useS()
  const [prices, setPrices] = useState<Record<string, string>>({ '2': '', '3': '', '4': '', '5': '' })
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let alive = true
    void supabase.functions.invoke<{ prices?: Record<string, number> }>('group-join', { body: { action: 'prices_get' } }).then(({ data }) => {
      if (!alive || !data?.prices) return
      setPrices({ '2': '', '3': '', '4': '', '5': '', ...Object.fromEntries(Object.entries(data.prices).map(([k, v]) => [k, String(v)])) })
    })
    return () => { alive = false }
  }, [])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('group-join', { body: { action: 'prices_save', prices } })
    setSaving(false)
    setMsg(error || !data?.ok ? (lang === 'ar' ? 'تعذر الحفظ.' : 'Could not save prices.') : (lang === 'ar' ? 'تم حفظ أسعار الجروب.' : 'Group prices saved.'))
  }

  return (
    <section className="panel" style={{ padding: 16, marginBottom: 16 }}>
      <h2 style={{ fontSize: 'var(--fs-base)', marginBottom: 4 }}>{lang === 'ar' ? 'أسعار حصص الجروب (للفرد بالجنيه)' : 'Group class prices (EGP per student)'}</h2>
      <p className="hint" style={{ marginBottom: 10 }}>{lang === 'ar' ? 'سيب الخانة فاضية لو السعر لسه ما اتحددش: الصاحب اللي ينضم مش هيتطلب منه دفع تلقائي، وهتحدد له سعره من الحصة.' : 'Leave a size empty until the price is decided: a friend who joins is not asked to pay automatically, and you set their price from the session.'}</p>
      <form onSubmit={save} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        {['2', '3', '4', '5'].map((n) => (
          <Field key={n} label={lang === 'ar' ? `${n} أصحاب` : `${n} students`}>
            <input type="number" min={0} inputMode="numeric" dir="ltr" value={prices[n]} onChange={(e) => setPrices({ ...prices, [n]: e.target.value })} placeholder="—" />
          </Field>
        ))}
        <button className="btn primary" disabled={saving}>{saving ? (lang === 'ar' ? 'جاري الحفظ…' : 'Saving…') : (lang === 'ar' ? 'حفظ' : 'Save')}</button>
      </form>
      {msg && <p role="status" className="hint" style={{ marginTop: 8 }}>{msg}</p>}
    </section>
  )
}

function CoursePayablesCard() {
  const { lang, fmtMoney } = useS()
  const { nameOf } = useCrm()
  const [earnings, setEarnings] = useState<CourseEarning[]>([])
  const [payouts, setPayouts] = useState<CoursePayout[]>([])
  const [refs, setRefs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = async () => {
    const [e, p] = await Promise.all([
      supabase.from('course_earnings').select('*').order('created_at', { ascending: false }).limit(500),
      supabase.from('course_payouts').select('*').order('paid_at', { ascending: false }).limit(50),
    ])
    setEarnings((e.data ?? []) as CourseEarning[])
    setPayouts((p.data ?? []) as CoursePayout[])
  }

  useEffect(() => { const timer = setTimeout(() => { void load() }, 0); return () => clearTimeout(timer) }, [])

  const grouped = useMemo(() => {
    const map = new Map<string, { instructor_id: string; pending: number; paid: number; reversed: number; count: number }>()
    for (const row of earnings) {
      const cur = map.get(row.instructor_id) ?? { instructor_id: row.instructor_id, pending: 0, paid: 0, reversed: 0, count: 0 }
      cur.count += 1
      if (row.status === 'pending') cur.pending += Number(row.net_egp)
      else if (row.status === 'paid') cur.paid += Number(row.net_egp)
      else cur.reversed += Number(row.net_egp)
      map.set(row.instructor_id, cur)
    }
    return [...map.values()]
  }, [earnings])

  const recordPayout = async (instructorId: string) => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.functions.invoke<{ ok?: boolean }>('course-admin', {
      body: { action: 'record_payout', instructor_id: instructorId, reference: refs[instructorId] ?? '' },
    })
    setBusy(false)
    if (error || !data?.ok) { setMsg(lang === 'ar' ? 'تعذر تسجيل الدفعة.' : 'Could not record payout.'); return }
    setRefs((prev) => ({ ...prev, [instructorId]: '' }))
    setMsg(lang === 'ar' ? 'تم تسجيل الدفعة.' : 'Payout recorded.')
    void load()
  }

  return (
    <section className="panel" style={{ padding: 16, marginBottom: 16 }}>
      <h2 style={{ fontSize: 'var(--fs-base)', marginBottom: 10 }}>
        {lang === 'ar' ? 'مستحقات المدرّسين من الكورسات' : 'Course instructor payables'}
      </h2>
      {grouped.length === 0 ? (
        <p className="hint">{lang === 'ar' ? 'لا توجد مستحقات كورسات بعد.' : 'No course earnings recorded yet.'}</p>
      ) : (
        <div className="table-wrap"><table className="tbl">
          <thead><tr>
            <th>{lang === 'ar' ? 'المدرّس' : 'Instructor'}</th>
            <th className="end">{lang === 'ar' ? 'معلّق' : 'Pending'}</th>
            <th className="end">{lang === 'ar' ? 'مدفوع' : 'Paid out'}</th>
            <th className="end">{lang === 'ar' ? 'مرتجع' : 'Reversed'}</th>
            <th>{lang === 'ar' ? 'مرجع التحويل' : 'Reference'}</th>
            <th />
          </tr></thead>
          <tbody>
            {grouped.map((g) => (
              <tr key={g.instructor_id}>
                <td><bdi>{nameOf(g.instructor_id)}</bdi></td>
                <td className="end num">{fmtMoney(g.pending, 'EGP')}</td>
                <td className="end num">{fmtMoney(g.paid, 'EGP')}</td>
                <td className="end num">{fmtMoney(g.reversed, 'EGP')}</td>
                <td><input aria-label={lang === 'ar' ? 'مرجع التحويل' : 'Reference'} value={refs[g.instructor_id] ?? ''} onChange={(e) => setRefs((prev) => ({ ...prev, [g.instructor_id]: e.target.value }))} placeholder="VF-123" style={{ minHeight: 44 }} /></td>
                <td><button type="button" className="btn sm primary" disabled={busy || g.pending <= 0} onClick={() => void recordPayout(g.instructor_id)} style={{ minHeight: 44 }}>{lang === 'ar' ? 'تسجيل دفعة' : 'Record payout'}</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {payouts.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="tbl">
            <thead><tr><th>{lang === 'ar' ? 'المدرّس' : 'Instructor'}</th><th className="end">{lang === 'ar' ? 'المبلغ' : 'Amount'}</th><th>{lang === 'ar' ? 'المرجع' : 'Reference'}</th><th>{lang === 'ar' ? 'التاريخ' : 'Paid at'}</th></tr></thead>
            <tbody>{payouts.map((p) => (
              <tr key={p.id}><td><bdi>{nameOf(p.instructor_id)}</bdi></td><td className="end num">{fmtMoney(Number(p.amount_egp), 'EGP')}</td><td>{p.reference || '—'}</td><td className="muted">{p.paid_at.slice(0, 10)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {msg && <p role="status" className="hint" style={{ marginTop: 8 }}>{msg}</p>}
    </section>
  )
}

function PaymentDrawer({ payment, onClose }: { payment: Payment | null; onClose: () => void }) {
  const { s, status } = useS()
  const { data, run } = useCrm()
  const students = data.profiles.filter((p) => p.role === 'student')
  const [f, setF] = useState({
    student_id: payment?.student_id ?? '', package: payment?.package ?? '', amount: payment ? String(payment.amount) : '',
    session_id: payment?.session_id ?? '', currency: payment?.currency ?? 'EGP', status: payment?.status ?? ('paid' as PaymentStatus),
  })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const paid_at = f.status === 'paid' ? payment?.paid_at ?? new Date().toISOString() : null
    const row = { session_id: f.session_id || null, student_id: f.student_id, package: f.package.trim(), amount: Number(f.amount), currency: f.currency, status: f.status, paid_at }
    const ok = await run(() => (payment ? supabase.from('payments').update(row).eq('id', payment.id) : supabase.from('payments').insert(row)))
    if (ok) onClose()
  }

  return (
    <Drawer open title={payment ? payment.package : s.record} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label={s.student} full>
          <select required value={f.student_id} onChange={(e) => setF({ ...f, student_id: e.target.value, session_id: '' })}>
            <option value="">—</option>{students.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
          </select>
        </Field>
        <Field label={s.paymentSession} full>
          <select value={f.session_id} disabled={Boolean(payment?.status === 'paid')} onChange={(e) => setF({ ...f, session_id: e.target.value })}>
            <option value="">—</option>{data.sessions.filter((session) => session.student_id === f.student_id && !session.is_test && session.status !== 'cancelled').map((session) => <option key={session.id} value={session.id}>{`S-${session.ref}`}</option>)}
          </select>
        </Field>
        <Field label={s.package} full><input required dir="auto" placeholder="8 sessions" value={f.package} onChange={(e) => setF({ ...f, package: e.target.value })} /></Field>
        <Field label={s.amount}><input required type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label={s.currency}>
          <select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
        </Field>
        <Field label={s.status} full>
          <div className="stage">
            {STATUSES.map((st) => <button type="button" key={st} className={f.status === st ? 'on' : ''} onClick={() => setF({ ...f, status: st })}>{status(st)}</button>)}
          </div>
        </Field>
        <div className="form-actions full">
          {payment && <button type="button" className="btn danger" onClick={async () => { if (await run(() => supabase.from('payments').delete().eq('id', payment.id))) onClose() }}>{s.delete}</button>}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>{s.cancel}</button>
          <button className="btn primary">{s.save}</button>
        </div>
      </form>
    </Drawer>
  )
}
