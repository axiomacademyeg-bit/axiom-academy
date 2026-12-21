import { useEffect, useState } from 'react'
import { Link } from '../../lib/router'
import { supabase } from '../../lib/supabase'
import { Empty } from '../admin/ui'
import Stamp from './Stamp'
import { useStudent, useT } from './data'

export default function Payments() {
  const { s, fmtDate, fmtMoney } = useT()
  const { data } = useStudent()
  const [owed, setOwed] = useState<{ session_id: string; subject: string | null; starts_at: string; amount: number; role: 'organizer' | 'friend' }[]>([])
  useEffect(() => {
    let live = true
    void (async () => {
      const r = await (supabase.rpc as unknown as (n: string) => Promise<{ data: typeof owed | null }>)('my_balance')
      if (live) setOwed((r.data ?? []).map((x) => ({ ...x, amount: Number(x.amount) })))
    })()
    return () => { live = false }
  }, [data.sessions.length])
  const total = owed.reduce((n, x) => n + x.amount, 0)

  return (
    <>
      <div className="page-head"><div><h1>{s.payments}</h1></div></div>
      <section className="panel" style={{ padding: 14, marginBottom: 14, display: 'grid', gap: 8 }}>
        <b>{s.owedTitle}</b>
        {owed.length === 0 ? <small className="hint">{s.owedNone}</small> : (
          <>
            {owed.map((x) => (
              <div key={`${x.session_id}-${x.role}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                <Link href="/dashboard/sessions"><bdi>{x.subject ?? '—'}</bdi> · {fmtDate(x.starts_at)} · <small className="hint">{x.role === 'friend' ? s.owedFriend : s.owedMine}</small></Link>
                <span className="num">{x.amount ? fmtMoney(x.amount, 'EGP') : '—'}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{s.owedTotal}</b><b className="num">{fmtMoney(total, 'EGP')}</b></div>
          </>
        )}
      </section>
      <div className="table-wrap">
        {data.payments.length === 0 ? <Empty>{s.noPayments}</Empty> : (
          <table className="tbl static">
            <thead><tr><th>{s.pkg}</th><th className="end">{s.amount}</th><th>{s.status}</th><th className="hide-sm">{s.date}</th></tr></thead>
            <tbody>
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td dir="auto"><b>{p.package}</b></td>
                  <td className="end num">{fmtMoney(Number(p.amount), p.currency)}</td>
                  <td><Stamp value={p.status} /></td>
                  <td className="hide-sm muted">{fmtDate(p.paid_at ?? p.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}
