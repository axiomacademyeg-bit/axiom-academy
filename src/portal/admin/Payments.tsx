import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { navigate } from '../../lib/router'
import type { CourseEarning, CoursePayout, Payment, PaymentStatus } from '../../lib/database.types'
import { DAY, matches, useCrm, useS } from './data'
import { Chips, Drawer, Empty, Field, Kpi, PageHeader, Panel, Pill, SearchBox } from './ui'

// Numbers on top cover both places money is tracked: payment records and each class's payment state. Each number opens
// the list behind it (a row opens the class, or the payment record). Test classes are left out.
const MONEY_KINDS = ['collected', 'waiting', 'proof', 'later', 'refunded', 'free'] as const
type MoneyKind = (typeof MONEY_KINDS)[number]
type MoneyRow = { key: string; student_id: string; session_id: string | null; payment: Payment | null; amount: number | null; currency: string; at: string; state: string }
const MP = ['30', 'all'] as const
const MT = {
  en: {
    period: { '30': 'Last 30 days', all: 'All time' } as Record<(typeof MP)[number], string>, hint: 'Click any number to see who is behind it', close: 'Close', none: 'Nothing here.',
    label: { collected: 'Collected', waiting: 'Waiting for payment', proof: 'Proof to check', later: 'Pay later / owed', refunded: 'Refunded or failed', free: 'Free or trial classes' } as Record<MoneyKind, string>,
    hintOf: { collected: (n: number) => `${n} payments`, waiting: () => 'price, link sent or proof rejected', proof: () => 'payment screenshots waiting for you', later: () => 'agreed to pay after the class', refunded: (n: number) => `${n} payments`, free: () => 'no payment expected' } as Record<MoneyKind, (n: number) => string>,
    cols: { student: 'Student', klass: 'Class', amount: 'Amount', when: 'Date', state: 'State' },
    state: { paid: 'Paid', pending: 'Pending', refunded: 'Refunded', failed: 'Failed', awaiting_price: 'Price not set', link_sent: 'Payment link sent', proof_submitted: 'Proof to check', rejected: 'Proof rejected', pay_later: 'Pay later', owed: 'Hours owed', seat: 'Friend seat, pay later', free: 'Free', trial: 'Trial' } as Record<string, string>,
  },
  ar: {
    period: { '30': 'آخر 30 يوم', all: 'كل الوقت' } as Record<(typeof MP)[number], string>, hint: 'دوس على أي رقم تشوف مين وراه', close: 'اقفل', none: 'مفيش حاجة هنا.',
    label: { collected: 'اللي اتحصّل', waiting: 'مستنيين الدفع', proof: 'إثبات دفع محتاج مراجعة', later: 'هيدفعوا بعدين / عليهم فلوس', refunded: 'اترجعت أو فشلت', free: 'حصص مجانية أو تجربة' } as Record<MoneyKind, string>,
    hintOf: { collected: (n: number) => `${n} عملية دفع`, waiting: () => 'سعر، لينك اتبعت أو إثبات اترفض', proof: () => 'صور تحويل مستنياك', later: () => 'اتفقوا يدفعوا بعد الحصة', refunded: (n: number) => `${n} عملية`, free: () => 'مفيش دفع متوقع' } as Record<MoneyKind, (n: number) => string>,
    cols: { student: 'الطالب', klass: 'الحصة', amount: 'المبلغ', when: 'التاريخ', state: 'الحالة' },
    state: { paid: 'اتدفعت', pending: 'مستني', refunded: 'اترجعت', failed: 'فشلت', awaiting_price: 'لسه السعر ما اتحددش', link_sent: 'اتبعت لينك الدفع', proof_submitted: 'إثبات محتاج مراجعة', rejected: 'الإثبات اترفض', pay_later: 'هيدفع بعدين', owed: 'عليه ساعات', seat: 'مكان صاحب، هيدفع بعدين', free: 'مجانية', trial: 'تجربة' } as Record<string, string>,
  },
}

const STATUSES: PaymentStatus[] = ['pending', 'paid', 'refunded', 'failed']
const CURRENCIES = ['EGP', 'USD']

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

  // ── Numbers and drill-down ──
  const M = MT[lang === 'ar' ? 'ar' : 'en']
  const [mp, setMp] = useState<(typeof MP)[number]>('30')
  const [drill, setDrill] = useState<MoneyKind | null>(null)
  const [now] = useState(() => Date.now())
  const lists = useMemo(() => {
    const since = mp === 'all' ? 0 : now - 30 * DAY
    const inP = (iso?: string | null) => Boolean(iso) && new Date(iso as string).getTime() >= since
    const real = data.sessions.filter((x) => !x.is_test)
    const live = real.filter((x) => x.status !== 'cancelled' && x.status !== 'no_show')
    const out: Record<MoneyKind, MoneyRow[]> = { collected: [], waiting: [], proof: [], later: [], refunded: [], free: [] }
    const fromSession = (x: (typeof real)[number], state: string, at = x.starts_at): MoneyRow => ({
      key: `s-${x.id}-${state}`, student_id: x.student_id, session_id: x.id, payment: null, amount: x.payment_amount ?? null, currency: x.payment_currency ?? 'EGP', at, state })
    const fromPayment = (p: Payment): MoneyRow => ({
      key: `p-${p.id}`, student_id: p.student_id, session_id: p.session_id ?? null, payment: p, amount: Number(p.amount), currency: p.currency, at: p.paid_at ?? p.created_at, state: p.status })
    for (const p of data.payments) {
      if (p.status === 'paid' && inP(p.paid_at)) out.collected.push(fromPayment(p))
      else if (p.status === 'pending') out.waiting.push(fromPayment(p))
      else if ((p.status === 'refunded' || p.status === 'failed') && inP(p.paid_at ?? p.created_at)) out.refunded.push(fromPayment(p))
    }
    for (const x of real) if (x.payment_state === 'paid' && inP(x.paid_at) && x.payment_amount) out.collected.push(fromSession(x, 'paid', x.paid_at ?? x.starts_at))
    for (const x of live) {
      const st = x.payment_state ?? 'none'
      if (st === 'awaiting_price' || st === 'link_sent' || st === 'rejected') out.waiting.push(fromSession(x, st))
      else if (st === 'proof_submitted') out.proof.push(fromSession(x, st))
      else if (st === 'pay_later') out.later.push(fromSession(x, st))
      else if (Number(x.owed_hours) > 0 && st !== 'paid') out.later.push(fromSession(x, 'owed'))
      if ((st === 'free' || st === 'trial') && inP(x.starts_at)) out.free.push(fromSession(x, st))
    }
    for (const d of seatDebts) {
      const x = live.find((y) => y.id === d.session_id)
      if (x) out.later.push({ key: `seat-${d.session_id}-${d.student_id}`, student_id: d.student_id, session_id: x.id, payment: null, amount: d.pay_amount, currency: 'EGP', at: x.starts_at, state: 'seat' })
    }
    for (const k of MONEY_KINDS) out[k].sort((a, b) => b.at.localeCompare(a.at))
    return out
  }, [data.payments, data.sessions, seatDebts, mp, now])
  const sumRows = (rs: MoneyRow[]) => rs.reduce<Record<string, number>>((acc, r) => (r.amount ? { ...acc, [r.currency]: (acc[r.currency] ?? 0) + r.amount } : acc), {})
  const refOf = (id: string | null) => (id ? data.sessions.find((x) => x.id === id)?.ref : undefined)
  const openRow = (r: MoneyRow) => { if (r.payment) setEditing(r.payment); else if (r.session_id) navigate(`/admin/sessions?open=${r.session_id}`); else navigate(`/admin/students?open=${r.student_id}`) }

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
      <div className="toolbar fbx-toolbar">
        <div className="chips" role="tablist">
          {MP.map((p) => <button key={p} role="tab" aria-selected={mp === p} className={mp === p ? 'on' : ''} onClick={() => setMp(p)}>{M.period[p]}</button>)}
        </div>
      </div>
      <div className="kpis">
        {MONEY_KINDS.map((k) => {
          const rs = lists[k], amount = k === 'collected' || k === 'refunded'
          return <Kpi key={k} label={M.label[k]} hint={amount ? M.hintOf[k](rs.length) : money(sumRows(rs)) !== '—' ? `${M.hintOf[k](rs.length)} · ${money(sumRows(rs))}` : M.hintOf[k](rs.length)}
            value={amount ? money(sumRows(rs)) : <span className={rs.length && (k === 'proof' || k === 'waiting') ? 'red' : ''}>{rs.length}</span>}
            onClick={() => setDrill((d) => (d === k ? null : k))} active={drill === k} />
        })}
      </div>
      <p className="ax-clickhint muted">{M.hint}</p>
      {drill && (
        <Panel title={<>{M.label[drill]} <span className="ax-drill-n" dir="ltr">{lists[drill].length}</span></>}
          action={<button type="button" className="icon" onClick={() => setDrill(null)} aria-label={M.close} title={M.close}><X size={16} /></button>} flush>
          <div className="ax-drill">
            {lists[drill].length === 0 ? <Empty>{M.none}</Empty> : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead><tr><th>{M.cols.student}</th><th className="hide-sm">{M.cols.klass}</th><th className="end">{M.cols.amount}</th><th>{M.cols.state}</th><th className="hide-sm">{M.cols.when}</th></tr></thead>
                  <tbody>{lists[drill].map((r) => (
                    <tr key={r.key} onClick={() => openRow(r)} style={{ cursor: 'pointer' }}>
                      <td><b dir="auto">{nameOf(r.student_id)}</b></td>
                      <td className="hide-sm" dir="ltr">{refOf(r.session_id) ? `S-${refOf(r.session_id)}` : r.payment ? <span dir="auto">{r.payment.package}</span> : '—'}</td>
                      <td className="end num">{r.amount ? <b>{fmtMoney(r.amount, r.currency)}</b> : '—'}</td>
                      <td><small className={r.state === 'proof_submitted' || r.state === 'rejected' || r.state === 'failed' ? 'red' : r.state === 'paid' ? '' : 'muted'}>{M.state[r.state] ?? r.state}</small></td>
                      <td className="hide-sm">{fmtDate(r.at)}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
          </div>
        </Panel>
      )}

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
