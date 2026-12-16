import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Check, Copy, CreditCard, ExternalLink, Lock, Plus, Search, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Payment, PaymentStatus } from '../../lib/database.types'
import { matches, useCrm, useS } from './data'
import { Chips, Drawer, Empty, Field, Kpi, PageHeader, Pill, SearchBox } from './ui'
import DEFAULT_ZIINA_LINKS from '../../lib/ziina-links.json'

const STATUSES: PaymentStatus[] = ['pending', 'paid', 'refunded', 'failed']
const CURRENCIES = ['AED', 'GBP', 'SAR', 'QAR', 'KWD', 'USD', 'BHD', 'OMR']

export type ZiinaLinkItem = {
  id: string
  label: string
  amount?: number
  currency?: string
  url: string
}

type CallResult = {
  ok?: boolean
  error?: string
  links?: ZiinaLinkItem[]
}

async function callAssignments(body: Record<string, unknown>): Promise<CallResult> {
  const { data, error } = await supabase.functions.invoke<CallResult>('assignments', { body })
  if (data) return data
  return ((await (error as { context?: Response } | null)?.context?.json?.().catch(() => null)) as CallResult | null) ?? { ok: false, error: 'failed' }
}

const sumBy = (list: Payment[]) => list.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.currency]: (acc[p.currency] ?? 0) + Number(p.amount) }), {})

export default function Payments() {
  const { s, status, fmtDate, fmtMoney } = useS()
  const { data, nameOf } = useCrm()
  const [activeTab, setActiveTab] = useState<'recorded' | 'ziina'>('recorded')

  // Recorded payments state
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<PaymentStatus | 'all'>('all')
  const [editing, setEditing] = useState<Payment | 'new' | null>(null)

  // Ziina links state
  const [ziinaLinks, setZiinaLinks] = useState<ZiinaLinkItem[]>(DEFAULT_ZIINA_LINKS as ZiinaLinkItem[])
  const [ziinaLoading, setZiinaLoading] = useState(true)
  const [ziinaSearch, setZiinaSearch] = useState('')
  const [ziinaSort, setZiinaSort] = useState<'amount_desc' | 'amount_asc' | 'label'>('amount_desc')
  const [editingZiina, setEditingZiina] = useState<ZiinaLinkItem | 'new' | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    callAssignments({ action: 'ziina_links_get' }).then((r) => {
      if (cancelled) return
      setZiinaLoading(false)
      if (r.links && r.links.length > 0) {
        setZiinaLinks(r.links)
      } else {
        // If empty in DB, persist our comprehensive catalog of 57 links
        callAssignments({ action: 'ziina_links_save', links: DEFAULT_ZIINA_LINKS }).catch(() => {})
      }
    }).catch(() => {
      if (!cancelled) setZiinaLoading(false)
    })
    return () => { cancelled = true }
  }, [])

  const searched = useMemo(() => data.payments.filter((p) => matches(q, nameOf(p.student_id), p.package, p.currency)), [data.payments, q, nameOf])
  const counts = Object.fromEntries(STATUSES.map((st) => [st, searched.filter((p) => p.status === st).length]))
  const rows = filter === 'all' ? searched : searched.filter((p) => p.status === filter)
  const money = (m: Record<string, number>) => Object.entries(m).map(([c, n]) => fmtMoney(n, c)).join(' · ') || '—'

  // Ziina links filtering and sorting by value
  const filteredZiinaLinks = useMemo(() => {
    const query = ziinaSearch.trim().toLowerCase()
    const base = !query
      ? [...ziinaLinks]
      : ziinaLinks.filter((l) =>
          l.label.toLowerCase().includes(query) ||
          l.url.toLowerCase().includes(query) ||
          l.id.toLowerCase().includes(query) ||
          (l.currency && l.currency.toLowerCase().includes(query)) ||
          String(l.amount).includes(query),
        )

    return base.sort((a, b) => {
      if (ziinaSort === 'amount_desc') {
        const diff = Number(b.amount || 0) - Number(a.amount || 0)
        return diff !== 0 ? diff : a.label.localeCompare(b.label)
      }
      if (ziinaSort === 'amount_asc') {
        // Put unassigned (0) at the end when sorting ascending, or compare positive amounts
        if ((a.amount || 0) > 0 && (b.amount || 0) === 0) return -1
        if ((a.amount || 0) === 0 && (b.amount || 0) > 0) return 1
        const diff = Number(a.amount || 0) - Number(b.amount || 0)
        return diff !== 0 ? diff : a.label.localeCompare(b.label)
      }
      return a.label.localeCompare(b.label)
    })
  }, [ziinaLinks, ziinaSearch, ziinaSort])

  const copyToClipboard = (url: string, id: string) => {
    navigator.clipboard.writeText(url)
    setCopiedId(id)
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000)
  }

  const saveZiinaList = async (nextList: ZiinaLinkItem[]) => {
    setZiinaLinks(nextList)
    await callAssignments({ action: 'ziina_links_save', links: nextList })
  }

  return (
    <>
      <PageHeader
        title={s.payments}
        actions={
          activeTab === 'recorded' ? (
            <button className="btn primary" onClick={() => setEditing('new')}>
              <Plus size={16} /> {s.record}
            </button>
          ) : (
            <button className="btn primary" onClick={() => setEditingZiina('new')}>
              <Plus size={16} /> {s.addZiinaLink}
            </button>
          )
        }
      />

      <div className="seg" style={{ marginBottom: 16 }}>
        <button
          type="button"
          className={activeTab === 'recorded' ? 'on' : ''}
          onClick={() => setActiveTab('recorded')}
        >
          {s.tabPayments} <small>({data.payments.length})</small>
        </button>
        <button
          type="button"
          className={activeTab === 'ziina' ? 'on' : ''}
          onClick={() => setActiveTab('ziina')}
        >
          <CreditCard size={14} style={{ verticalAlign: 'middle', marginInlineEnd: 4 }} />
          {s.tabZiinaLinks} <small>({ziinaLinks.length})</small>
        </button>
      </div>

      {activeTab === 'recorded' && (
        <>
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
      )}

      {activeTab === 'ziina' && (
        <section>
          {/* Security & Student-Only Isolation Banner */}
          <div
            className="panel"
            style={{
              padding: '12px 16px',
              marginBottom: 16,
              background: '#232322',
              border: '1px solid #333331',
              borderRadius: 8,
              display: 'flex',
              gap: 12,
              alignItems: 'center',
            }}
          >
            <Lock size={20} style={{ color: '#0284c7', flexShrink: 0 }} />
            <div style={{ fontSize: 13, lineHeight: 1.5 }}>
              <b>{s.ziinaNoticeStudentsOnly}</b>
              <div className="muted" style={{ marginTop: 2 }}>{s.ziinaHandleNotice} · Base: <code>https://pay.ziina.com/eng.eslammohamm</code></div>
            </div>
          </div>

          <div className="toolbar" style={{ flexWrap: 'wrap', gap: 12 }}>
            <label className="search" style={{ minWidth: 240, flex: '1 1 240px' }}>
              <Search size={16} aria-hidden />
              <input
                value={ziinaSearch}
                onChange={(e) => setZiinaSearch(e.target.value)}
                placeholder={s.search}
                aria-label={s.search}
              />
            </label>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="muted" style={{ fontSize: 12 }}>Sort:</span>
              <select
                className="input sm"
                value={ziinaSort}
                onChange={(e) => setZiinaSort(e.target.value as 'amount_desc' | 'amount_asc' | 'label')}
                style={{ fontSize: 13, padding: '4px 8px' }}
              >
                <option value="amount_desc">{s.sortValueDesc}</option>
                <option value="amount_asc">{s.sortValueAsc}</option>
                <option value="label">{s.sortLabel}</option>
              </select>
            </div>
            <span className="muted" style={{ marginInlineStart: 'auto', fontSize: 13 }}>
              {filteredZiinaLinks.length} / {ziinaLinks.length} {s.ziinaLinksCount}
            </span>
          </div>

          <div className="table-wrap">
            {filteredZiinaLinks.length === 0 ? (
              <Empty>{ziinaLoading ? 'Loading Ziina Links…' : s.nothing}</Empty>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{s.ziinaLabel}</th>
                    <th>{s.ziinaUrl}</th>
                    <th className="hide-sm" style={{ minWidth: 140 }}>{s.amount}</th>
                    <th className="end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredZiinaLinks.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <b>{item.label}</b>
                        <small className="muted" style={{ display: 'block' }}>ID: {item.id}</small>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <code style={{ fontSize: 12, background: 'var(--surface-2, #1C1C1C)', padding: '2px 6px', borderRadius: 4 }}>
                            {item.url}
                          </code>
                        </div>
                      </td>
                      <td className="hide-sm">
                        {item.amount && item.amount > 0 ? (
                          <span className="tag" style={{ background: 'rgba(47,163,107,.14)', color: '#8FE3B0', fontWeight: 600, padding: '4px 8px' }}>
                            {item.amount} {item.currency ?? 'AED'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="tag"
                            style={{ background: 'rgba(217,164,65,.14)', color: '#F2C27B', cursor: 'pointer', border: '1px dashed #f59e0b', padding: '3px 8px' }}
                            onClick={() => setEditingZiina(item)}
                            title="Click to assign amount"
                          >
                            + {s.unassignedValue}
                          </button>
                        )}
                      </td>
                      <td className="end">
                        <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => copyToClipboard(item.url, item.id)}
                            title={s.copyLink}
                          >
                            {copiedId === item.id ? <Check size={13} style={{ color: '#16a34a' }} /> : <Copy size={13} />}
                            {copiedId === item.id ? s.copied : s.copyLink}
                          </button>
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="btn sm icon"
                            aria-label={s.testOpen}
                            title={s.testOpen}
                          >
                            <ExternalLink size={14} />
                          </a>
                          <button
                            type="button"
                            className="btn sm icon"
                            onClick={() => setEditingZiina(item)}
                            title={s.editSend}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn sm icon danger"
                            onClick={async () => {
                              if (confirm(`Remove ${item.label}?`)) {
                                const next = ziinaLinks.filter((x) => x.id !== item.id)
                                await saveZiinaList(next)
                              }
                            }}
                            title={s.delete}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {editingZiina && (
            <ZiinaLinkDrawer
              item={editingZiina === 'new' ? null : editingZiina}
              onSave={async (saved) => {
                const next = editingZiina === 'new'
                  ? [saved, ...ziinaLinks]
                  : ziinaLinks.map((x) => (x.id === saved.id ? saved : x))
                await saveZiinaList(next)
                setEditingZiina(null)
              }}
              onClose={() => setEditingZiina(null)}
            />
          )}
        </section>
      )}
    </>
  )
}

function ZiinaLinkDrawer({
  item,
  onSave,
  onClose,
}: {
  item: ZiinaLinkItem | null
  onSave: (val: ZiinaLinkItem) => Promise<void>
  onClose: () => void
}) {
  const { s } = useS()
  const [label, setLabel] = useState(item?.label ?? '')
  const [url, setUrl] = useState(item?.url ?? 'https://pay.ziina.com/eng.eslammohamm/')
  const [amount, setAmount] = useState(item?.amount ? String(item.amount) : '')
  const [currency, setCurrency] = useState(item?.currency ?? 'AED')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!url.trim()) return
    setBusy(true)
    const slug = url.split('/').filter(Boolean).pop()?.split('?')[0] || String(Date.now())
    const res: ZiinaLinkItem = {
      id: item?.id ?? `ziina_${slug}`,
      label: label.trim() || `Ziina Link (${slug})`,
      url: url.trim(),
      amount: amount ? Number(amount) : 0,
      currency,
    }
    await onSave(res)
    setBusy(false)
  }

  return (
    <Drawer open title={item ? s.editZiinaLink : s.addZiinaLink} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label={s.ziinaUrl} full>
          <input
            required
            type="url"
            dir="ltr"
            placeholder="https://pay.ziina.com/eng.eslammohamm/..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        <Field label={s.ziinaLabel} full>
          <input
            required
            dir="auto"
            placeholder="e.g. Standard Assignment (500 AED)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        <Field label={s.amount}>
          <input
            type="number"
            min={0}
            step="0.01"
            placeholder="Optional preset amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label={s.currency}>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </Field>
        <div className="form-actions full">
          <button type="button" className="btn" onClick={onClose}>{s.cancel}</button>
          <span className="grow" />
          <button className="btn primary" disabled={busy || !url.trim()}>{s.save}</button>
        </div>
      </form>
    </Drawer>
  )
}

function PaymentDrawer({ payment, onClose }: { payment: Payment | null; onClose: () => void }) {
  const { s, status } = useS()
  const { data, run } = useCrm()
  const students = data.profiles.filter((p) => p.role === 'student')
  const [f, setF] = useState({
    student_id: payment?.student_id ?? '', package: payment?.package ?? '', amount: payment ? String(payment.amount) : '',
    session_id: payment?.session_id ?? '', currency: payment?.currency ?? 'QAR', status: payment?.status ?? ('paid' as PaymentStatus),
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
