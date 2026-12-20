import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Payment, PaymentStatus } from '../../lib/database.types'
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

  const searched = useMemo(() => data.payments.filter((p) => matches(q, nameOf(p.student_id), p.package, p.currency)), [data.payments, q, nameOf])
  const counts = Object.fromEntries(STATUSES.map((st) => [st, searched.filter((p) => p.status === st).length]))
  const rows = filter === 'all' ? searched : searched.filter((p) => p.status === filter)
  const money = (m: Record<string, number>) => Object.entries(m).map(([c, n]) => fmtMoney(n, c)).join(' · ') || '—'

  return (
    <>
      <PageHeader title={s.payments} actions={<button className="btn primary" onClick={() => setEditing('new')}><Plus size={16} /> {s.record}</button>} />
      <PaymentSettingsCard />
      <section className="panel" style={{ padding: 16, marginBottom: 16 }}>
        <h2>{lang === 'ar' ? 'المستحقات' : 'Owed'}</h2>
        <div className="table-wrap"><table className="tbl">
          <thead><tr><th>{s.student}</th><th>{s.sessions}</th><th>{s.amount}</th><th>{lang === 'ar' ? 'الساعات المستحقة' : 'Hours owed'}</th></tr></thead>
          <tbody>{data.sessions.filter((x) => Number(x.owed_hours) > 0 && x.payment_state !== 'paid' && x.status !== 'cancelled').map((x) => (
            <tr key={x.id}><td>{nameOf(x.student_id)}</td><td><a href={`/admin/sessions?open=${x.id}`}>S-{x.ref}</a></td><td>{x.payment_amount ? fmtMoney(x.payment_amount, 'EGP') : '—'}</td><td>{x.owed_hours}</td></tr>
          ))}</tbody>
        </table></div>
        {!data.sessions.some((x) => Number(x.owed_hours) > 0 && x.payment_state !== 'paid' && x.status !== 'cancelled') && <p className="hint">{s.nothing}</p>}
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
