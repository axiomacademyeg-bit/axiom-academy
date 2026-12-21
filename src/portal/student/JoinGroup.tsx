import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { Link } from '../../lib/router'
import { useStudent, useT } from './data'

type Info = { price?: number | null; subject: string | null; starts_at: string; duration: number; organizer: string; seats: number; taken: number; left: number; closed: boolean; joined: boolean; is_organizer: boolean }

/** /dashboard/join/<code>: a friend's invite to a group class. Signing in is handled by the dashboard guard (?next= keeps the link). */
export default function JoinGroup({ code }: { code: string }) {
  const { s, lang } = useT()
  const { reload } = useStudent()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [info, setInfo] = useState<Info | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    let live = true
    void (async () => {
      const { data, error: e } = await supabase.functions.invoke('group-join', { body: { action: 'info', code } })
      if (!live) return
      if (e || !data?.info) return setError('not_found')
      setInfo(data.info as Info)
      setDone(Boolean(data.info.joined))
    })()
    return () => { live = false }
  }, [code])

  const join = async () => {
    setBusy(true); setError(null)
    const { data, error: e } = await supabase.functions.invoke('group-join', { body: { action: 'join', code } })
    setBusy(false)
    if (data?.info) setInfo(data.info as Info)
    if (data?.ok) { setDone(true); void reload(); return }
    let reason = (data as { error?: string } | null)?.error
    if (!reason && e) {
      try { reason = (await (e as { context?: Response }).context?.json())?.error } catch { /* keep generic */ }
    }
    setError(reason ?? 'failed')
  }

  const message = error === 'full' ? s.joinFull : error === 'closed' ? s.joinClosed : error === 'not_found' ? s.joinNotFound : error === 'students_only' ? s.joinStudentsOnly : error ? s.errGeneric : null
  const when = info ? `${new Date(info.starts_at).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}, ${new Date(info.starts_at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })} · ${info.duration} ${s.minutesShort}` : ''

  return (
    <div className="page" style={{ maxWidth: 560 }}>
      <div className="page-head"><div><h1>{s.joinTitle}</h1></div></div>
      {!info && !message && <p className="hint">…</p>}
      {message && !info && <p className="hint red">{message}</p>}
      {info && (
        <section className="panel" style={{ display: 'grid', gap: 10, padding: 20 }}>
          <b dir="auto" style={{ fontSize: 20 }}>{info.subject ?? '—'}</b>
          <span>{when}</span>
          {info.organizer && <small>{s.joinBy.replace('{name}', info.organizer)}</small>}
          {info.price ? <small>{s.joinPrice.replace('{n}', String(info.price))}</small> : null}
          <small>{s.seatsLine.replace('{taken}', String(info.taken)).replace('{size}', String(info.seats))}{info.left > 0 && !info.closed ? ` · ${s.joinLeft.replace('{n}', String(info.left))}` : ''}</small>
          {info.is_organizer ? <p className="hint">{s.joinOwn}</p>
            : done ? <><p className="hint">{s.joinedOk}</p><Link href="/dashboard/sessions" className="btn primary">{s.joinOpen}</Link></>
            : info.closed ? <p className="hint red">{s.joinClosed}</p>
            : info.left === 0 ? <p className="hint red">{s.joinFull}</p>
            : <button className="btn primary lg" disabled={busy} onClick={join}>{busy ? s.joining : s.joinCta}</button>}
          {message && <p className="hint red">{message}</p>}
        </section>
      )}
    </div>
  )
}
