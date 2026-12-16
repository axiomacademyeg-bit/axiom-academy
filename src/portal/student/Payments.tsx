import { Empty } from '../admin/ui'
import Stamp from './Stamp'
import { useStudent, useT } from './data'

export default function Payments() {
  const { s, fmtDate, fmtMoney } = useT()
  const { data } = useStudent()

  return (
    <>
      <div className="page-head"><div><h1>{s.payments}</h1></div></div>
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
