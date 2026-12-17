import AssignmentTree from './AssignmentTree'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  AlertTriangle, Check, CheckCircle2, Clock, CreditCard, Download, ExternalLink,
  FileCheck, FileText, Filter, LayoutGrid, List, MessageCircle, Plus, Send,
  ShieldAlert, ShieldCheck, Sparkles, UserCheck, XCircle,
} from 'lucide-react'
import { supabase, downloadMaterial } from '../../lib/supabase'
import type {
  Assignment, AssignmentAlert, AssignmentFile, AssignmentKind, AssignmentLifecycleState,
  AssignmentMessage, AssignmentPaymentProof, AssignmentStatus, DeliveryReport,
} from '../../lib/database.types'
import { DAY, matches, useCrm, useS } from './data'
import { Drawer, Empty, Field, PageHeader, Pill } from './ui'

const STATUSES: AssignmentStatus[] = ['requested', 'assigned', 'in_progress', 'delivered', 'cancelled']

const LIFECYCLE_STAGES: AssignmentLifecycleState[] = [
  'INTAKE_IN_PROGRESS',
  'AWAITING_ADMIN_ASSIGNMENT',
  'TUTOR_OFFERED',
  'PENDING_TUTOR_PRICE',
  'ADMIN_PRICING_REVIEW',
  'AWAITING_STUDENT_PAYMENT',
  'IN_PROGRESS',
  'AWAITING_ADMIN_QA',
  'DELIVERED',
  'CANCELLED',
]

type SavedView =
  | 'all'
  | 'urgent_today'
  | 'verify_ziina'
  | 'awaiting_approval'
  | 'pending_sanitization'
  | 'qa_queue'
  | 'payouts_due'
  | 'disputes'

type ZiinaPreset = { label: string; amount: number; currency: string; url: string }

type Fn = {
  ok?: boolean
  error?: string
  folder?: string
  templates?: { name: string; language: string; status: string; category: string }[]
  picks?: { tutor_id: string; reason: string }[]
  report?: DeliveryReport
  links?: ZiinaPreset[]
  succeeded?: { assignment_id: string; a_code?: string; new_version?: number }[]
  failed?: { assignment_id: string; error: string; current_version?: number }[]
}

/** Call the assignments function; returns the JSON body even on an error status. */
async function call(body: Record<string, unknown>): Promise<Fn> {
  const { data, error } = await supabase.functions.invoke<Fn>('assignments', { body })
  if (data) return data
  return ((await (error as { context?: Response } | null)?.context?.json?.().catch(() => null)) as Fn | null) ?? { ok: false, error: 'failed' }
}

export default function Assignments() {
  const { s, fmtDate } = useS()
  const { data, reload, nameOf } = useCrm()
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [savedView, setSavedView] = useState<SavedView>('all')
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<AssignmentStatus | 'open' | 'all'>('all')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkNotice, setBulkNotice] = useState<string | null>(null)
  const [tpl, setTpl] = useState<Fn['templates']>()
  const [ziinaPresets, setZiinaPresets] = useState<ZiinaPreset[]>([])
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    call({ action: 'templates' }).then((r) => setTpl(r.templates))
    call({ action: 'ziina_links_get' }).then((r) => { if (r.links) setZiinaPresets(r.links) })
    const timer = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])

  const held = data.messages.filter((m) => m.moderation === 'held')
  const openAlerts = data.assignmentAlerts.filter((al) => al.status !== 'RESOLVED')

  // Compute Top KPI Summary Bar & Operational Metrics
  const kpis = useMemo(() => {
    const tasks = data.tasks
    const active = tasks.filter((a) => !['DELIVERED', 'CANCELLED'].includes(a.lifecycle_state ?? 'INTAKE_IN_PROGRESS')).length
    const due24h = tasks.filter((a) => {
      const d = a.student_deadline ?? a.due_at
      if (!d || ['DELIVERED', 'CANCELLED'].includes(a.lifecycle_state ?? '')) return false
      const diff = new Date(d).getTime() - nowMs
      return diff > 0 && diff <= DAY
    }).length
    const proofsPending = tasks.filter((a) => a.payment_collection_state === 'PROOF_SUBMITTED').length
    const sanitizePending = data.assignmentFiles.filter((f) => f.classification === 'SANITIZED_PENDING_REVIEW').length
    const qaQueue = tasks.filter((a) => a.lifecycle_state === 'AWAITING_ADMIN_QA' || a.exception_state === 'AWAITING_REVISION_QA').length
    const exceptions = tasks.filter((a) => a.exception_state && a.exception_state !== 'NONE').length

    // Operational metrics
    const deliveredTasks = tasks.filter((a) => a.lifecycle_state === 'DELIVERED' || a.status === 'delivered')
    const onTimeCount = deliveredTasks.filter((a) => {
      const d = a.student_deadline ?? a.due_at
      return !d || new Date(a.updated_at ?? a.created_at).getTime() <= new Date(d).getTime()
    }).length
    const onTimeRate = deliveredTasks.length > 0 ? Math.round((onTimeCount / deliveredTasks.length) * 100) : 100

    const qaEvaluated = tasks.filter((a) => a.first_pass_qa_approved !== null && a.first_pass_qa_approved !== undefined)
    const firstPassQaRate = qaEvaluated.length > 0
      ? Math.round((qaEvaluated.filter((a) => a.first_pass_qa_approved).length / qaEvaluated.length) * 100)
      : 100

    const offeredTasks = tasks.filter((a) => a.tutor_id !== null)
    const acceptedTasks = offeredTasks.filter((a) => !['INTAKE_IN_PROGRESS', 'AWAITING_ADMIN_ASSIGNMENT', 'TUTOR_OFFERED'].includes(a.lifecycle_state ?? ''))
    const tutorAcceptRate = offeredTasks.length > 0 ? Math.round((acceptedTasks.length / offeredTasks.length) * 100) : 100

    const pricedTasks = tasks.filter((a) => Number(a.student_price_final ?? 0) > 0 && Number(a.tutor_cost_agreed ?? 0) >= 0)
    const avgMargin = pricedTasks.length > 0
      ? Math.round(pricedTasks.reduce((acc, a) => acc + (Number(a.student_price_final ?? 0) - Number(a.tutor_cost_agreed ?? 0)), 0) / pricedTasks.length)
      : 0

    const handledTasks = tasks.filter((a) => Number(a.admin_handling_seconds ?? 0) > 0)
    const avgAdminMin = handledTasks.length > 0
      ? Math.round(handledTasks.reduce((acc, a) => acc + Number(a.admin_handling_seconds ?? 0), 0) / handledTasks.length / 60)
      : 12

    return { active, due24h, proofsPending, sanitizePending, qaQueue, exceptions, onTimeRate, firstPassQaRate, tutorAcceptRate, avgMargin, avgAdminMin }
  }, [data.tasks, data.assignmentFiles, nowMs])

  // Apply Saved Views + Combinable Filters
  const filteredTasks = useMemo(() => {
    return data.tasks.filter((a) => {
      const code = a.a_code || `A-${a.ref}`
      if (search && !matches(search, code, a.title, a.details, nameOf(a.student_id), nameOf(a.tutor_id))) return false
      if (statusFilter === 'open' && ['delivered', 'cancelled'].includes(a.status)) return false
      if (statusFilter !== 'all' && statusFilter !== 'open' && a.status !== statusFilter) return false

      if (savedView === 'urgent_today') {
        const d = a.student_deadline ?? a.due_at
        if (!d) return false
        const diff = new Date(d).getTime() - nowMs
        return diff <= DAY && !['DELIVERED', 'CANCELLED'].includes(a.lifecycle_state ?? '')
      }
      if (savedView === 'verify_ziina') {
        return a.payment_collection_state === 'PROOF_SUBMITTED'
      }
      if (savedView === 'awaiting_approval') {
        return a.lifecycle_state === 'ADMIN_PRICING_REVIEW' || a.payment_collection_state === 'PROOF_SUBMITTED'
      }
      if (savedView === 'pending_sanitization') {
        return a.lifecycle_state === 'INTAKE_IN_PROGRESS' || data.assignmentFiles.some((f) => f.assignment_id === a.id && f.classification === 'SANITIZED_PENDING_REVIEW')
      }
      if (savedView === 'qa_queue') {
        return a.lifecycle_state === 'AWAITING_ADMIN_QA' || a.exception_state === 'REVISION_REQUESTED' || a.exception_state === 'AWAITING_REVISION_QA'
      }
      if (savedView === 'payouts_due') {
        return a.tutor_payout_state === 'PENDING_ELIGIBILITY' || a.tutor_payout_state === 'AUTHORIZED'
      }
      if (savedView === 'disputes') {
        return Boolean(a.exception_state && a.exception_state !== 'NONE')
      }
      return true
    })
  }, [data.tasks, data.assignmentFiles, search, statusFilter, savedView, nameOf, nowMs])

  const open = data.tasks.find((a) => a.id === openId) ?? null
  const pendingTpl = (tpl ?? []).filter((t) => t.status !== 'APPROVED')

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const runBulkAction = async (bulkAction: 'ASSIGN_ADMIN_OWNER' | 'SEND_REMINDER' | 'EXPORT_CSV') => {
    if (selectedIds.length === 0) return
    if (bulkAction === 'EXPORT_CSV') {
      const rows = filteredTasks.filter((a) => selectedIds.includes(a.id))
      const csv = [
        ['A-Code', 'Title', 'Student', 'Tutor', 'Lifecycle', 'Payment State', 'Student Price', 'Tutor Cost (EGP)', 'Student Deadline'].join(','),
        ...rows.map((a) => [
          a.a_code || `A-${a.ref}`,
          `"${(a.title || '').replace(/"/g, '""')}"`,
          `"${nameOf(a.student_id)}"`,
          `"${nameOf(a.tutor_id)}"`,
          a.lifecycle_state ?? 'INTAKE_IN_PROGRESS',
          a.payment_collection_state ?? 'UNPAID',
          a.student_price_final ?? '',
          a.tutor_cost_agreed ?? '',
          a.student_deadline ?? a.due_at ?? '',
        ].join(',')),
      ].join('\n')
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `assignments-export-${new Date().toISOString().slice(0, 10)}.csv`
      link.click()
      URL.revokeObjectURL(url)
      return
    }
    setBulkBusy(true)
    setBulkNotice(null)
    const items = selectedIds.map((id) => {
      const found = data.tasks.find((x) => x.id === id)
      return { assignmentId: id, expectedVersion: found?.version ?? 1 }
    })
    const r = await call({ action: 'bulk_action', bulk_action: bulkAction, items })
    setBulkBusy(false)
    if (r.succeeded || r.failed) {
      const succCount = r.succeeded?.length ?? 0
      const failList = r.failed ?? []
      setBulkNotice(
        failList.length > 0
          ? `Succeeded: ${succCount}/${items.length}. Failed: ${failList.map((f) => `${f.assignment_id.slice(0, 6)} (${f.error})`).join(', ')}`
          : `Bulk action completed (${succCount}/${items.length}).`,
      )
    } else if (!r.ok) {
      setBulkNotice(r.error ?? s.confirmFailed)
    }
    reload()
  }

  return (
    <>
      <PageHeader
        title={s.accTitle}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div className="seg">
              <button type="button" className={viewMode === 'table' ? 'on' : ''} onClick={() => setViewMode('table')}>
                <List size={14} /> {s.viewTable}
              </button>
              <button type="button" className={viewMode === 'kanban' ? 'on' : ''} onClick={() => setViewMode('kanban')}>
                <LayoutGrid size={14} /> {s.viewKanban}
              </button>
            </div>
            <button className="btn primary" onClick={() => setCreating(true)}>
              <Plus size={16} /> {s.accNew}
            </button>
          </div>
        }
      />

      {pendingTpl.length > 0 && (
        <p className="hint" role="status">
          {s.tplPending} <small>({pendingTpl.map((t) => `${t.name}: ${t.status}`).join(' · ')})</small>
        </p>
      )}

      {/* 1. Top KPI Summary Bar & Operational Metrics */}
      <section className="panel" style={{ marginBottom: 14, padding: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
          <div className="stat-box" style={{ padding: 10, borderRadius: 8, background: 'var(--surface-2, #232322)', border: '1px solid var(--border, #333331)' }}>
            <small className="muted">{s.kpiActive}</small>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{kpis.active}</div>
          </div>
          <div className="stat-box" style={{ padding: 10, borderRadius: 8, background: kpis.due24h > 0 ? 'rgba(217,164,65,.14)' : 'var(--surface-2, #232322)', border: '1px solid var(--border, #333331)' }}>
            <small className="muted">{s.kpiDue24h}</small>
            <div style={{ fontSize: 22, fontWeight: 700, color: kpis.due24h > 0 ? '#b45309' : undefined }}>{kpis.due24h}</div>
          </div>
          <div
            className="stat-box"
            onClick={() => setSavedView('verify_ziina')}
            style={{ cursor: 'pointer', padding: 10, borderRadius: 8, background: kpis.proofsPending > 0 ? 'rgba(74,144,217,.14)' : 'var(--surface-2, #232322)', border: '1px solid var(--border, #333331)' }}
          >
            <small className="muted">{s.kpiProofs}</small>
            <div style={{ fontSize: 22, fontWeight: 700, color: kpis.proofsPending > 0 ? '#8DB8F0' : undefined }}>{kpis.proofsPending}</div>
          </div>
          <div
            className="stat-box"
            onClick={() => setSavedView('pending_sanitization')}
            style={{ cursor: 'pointer', padding: 10, borderRadius: 8, background: 'var(--surface-2, #232322)', border: '1px solid var(--border, #333331)' }}
          >
            <small className="muted">{s.kpiSanitize}</small>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{kpis.sanitizePending}</div>
          </div>
          <div
            className="stat-box"
            onClick={() => setSavedView('qa_queue')}
            style={{ cursor: 'pointer', padding: 10, borderRadius: 8, background: 'var(--surface-2, #232322)', border: '1px solid var(--border, #333331)' }}
          >
            <small className="muted">{s.kpiQaQueue}</small>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{kpis.qaQueue}</div>
          </div>
          <div
            className="stat-box"
            onClick={() => setSavedView('disputes')}
            style={{ cursor: 'pointer', padding: 10, borderRadius: 8, background: kpis.exceptions > 0 ? 'rgba(240,192,98,.12)' : 'var(--surface-2, #232322)', border: '1px solid var(--border, #333331)' }}
          >
            <small className="muted">{s.kpiExceptions}</small>
            <div style={{ fontSize: 22, fontWeight: 700, color: kpis.exceptions > 0 ? '#F0C062' : undefined }}>{kpis.exceptions}</div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border, #333331)', fontSize: 13 }}>
          <span><b>{s.metricOnTime}:</b> {kpis.onTimeRate}%</span>
          <span><b>{s.metricFirstPassQa}:</b> {kpis.firstPassQaRate}%</span>
          <span><b>{s.metricTutorAccept}:</b> {kpis.tutorAcceptRate}%</span>
          <span><b>{s.metricAdminTime}:</b> ~{kpis.avgAdminMin} min</span>
        </div>
      </section>

      {/* 3. 3-Tier Alert & Escalation Center */}
      {openAlerts.length > 0 && (
        <section className="panel flush requests" style={{ marginBottom: 14 }}>
          <header>
            <h2>
              <AlertTriangle size={16} /> {s.alertCenter} <span className="count">{openAlerts.length}</span>
            </h2>
          </header>
          <ul className="rows tasks">
            {openAlerts.slice(0, 8).map((al) => (
              <AlertRow key={al.id} alert={al} onOpenAssignment={(id) => setOpenId(id)} />
            ))}
          </ul>
        </section>
      )}

      {held.length > 0 && (
        <section className="panel flush requests" style={{ marginBottom: 14 }}>
          <header>
            <h2>
              <ShieldAlert size={16} /> {s.review} <span className="count">{held.length}</span>
            </h2>
          </header>
          <p className="hint" style={{ padding: '0 16px' }}>{s.reviewHint}</p>
          <ul className="rows tasks">
            {held.map((m) => <HeldRow key={m.id} m={m} />)}
          </ul>
        </section>
      )}

      {/* 2. Saved Views & Combinable Filters */}
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="seg" style={{ flexWrap: 'wrap' }}>
          {([
            ['all', s.viewAllTasks],
            ['urgent_today', s.viewUrgent],
            ['verify_ziina', s.viewZiina],
            ['awaiting_approval', s.viewApproval],
            ['pending_sanitization', s.viewSanitize],
            ['qa_queue', s.viewQa],
            ['payouts_due', s.viewPayouts],
            ['disputes', s.viewDisputes],
          ] as const).map(([key, label]) => (
            <button key={key} type="button" className={savedView === key ? 'on' : ''} onClick={() => setSavedView(key)}>
              {label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginInlineStart: 'auto' }}>
          <Filter size={14} className="muted" />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as AssignmentStatus | 'open' | 'all')} aria-label={s.status}>
            <option value="all">{s.all}</option>
            <option value="open">Open</option>
            {STATUSES.map((st) => <option key={st} value={st}>{s[`t_${st}`]}</option>)}
          </select>
          <input
            type="search"
            placeholder={s.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 180 }}
          />
        </div>
      </div>

      {/* 4. Restricted Bulk Actions Bar */}
      {selectedIds.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, padding: '10px 14px', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', background: 'rgba(74,144,217,.14)', border: '1px solid #bfdbfe' }}>
          <b>{selectedIds.length} {s.bulkSelected}</b>
          <button type="button" className="btn sm" disabled={bulkBusy} onClick={() => runBulkAction('ASSIGN_ADMIN_OWNER')}>
            <UserCheck size={14} /> {s.bulkAssignOwner}
          </button>
          <button type="button" className="btn sm" disabled={bulkBusy} onClick={() => runBulkAction('SEND_REMINDER')}>
            <Clock size={14} /> {s.bulkSendReminder}
          </button>
          <button type="button" className="btn sm" disabled={bulkBusy} onClick={() => runBulkAction('EXPORT_CSV')}>
            <Download size={14} /> {s.bulkExportCsv}
          </button>
          <button type="button" className="btn sm" onClick={() => setSelectedIds([])}>{s.bulkClear}</button>
          <small className="muted" style={{ marginInlineStart: 'auto' }}>{s.bulkForbiddenHint}</small>
          {bulkNotice && <p className="hint" style={{ width: '100%', margin: 0 }}>{bulkNotice}</p>}
        </div>
      )}

      {/* Table View vs Stage Kanban View */}
      {viewMode === 'table' ? (
        <div className="table-wrap">
          {filteredTasks.length === 0 ? <Empty>{s.noTasks}</Empty> : (
            <table className="tbl">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input
                      type="checkbox"
                      checked={filteredTasks.length > 0 && selectedIds.length === filteredTasks.length}
                      onChange={(e) => setSelectedIds(e.target.checked ? filteredTasks.map((x) => x.id) : [])}
                    />
                  </th>
                  <th>{s.ref}</th>
                  <th>{s.title}</th>
                  <th className="hide-sm">{s.student}</th>
                  <th className="hide-md">{s.tutor}</th>
                  <th>{s.lifecycle}</th>
                  <th>{s.paymentState}</th>
                  <th className="hide-sm">{s.studentDeadline}</th>
                </tr>
              </thead>
              <tbody>
                {filteredTasks.map((a) => {
                  const code = a.a_code || `A-${a.ref}`
                  const lc = a.lifecycle_state ?? 'INTAKE_IN_PROGRESS'
                  const pay = a.payment_collection_state ?? 'UNPAID'
                  const dueStr = a.student_deadline ?? a.due_at
                  return (
                    <tr key={a.id} onClick={() => setOpenId(a.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenId(a.id)}>
                      <td onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={selectedIds.includes(a.id)} onChange={() => toggleSelect(a.id)} />
                      </td>
                      <td>
                        <b>{code}</b>
                        {a.exception_state && a.exception_state !== 'NONE' && (
                          <span className="tag" style={{ background: 'rgba(240,192,98,.16)', color: '#F3A6B5', marginInlineStart: 4 }}>{a.exception_state}</span>
                        )}
                      </td>
                      <td>
                        <bdi>{a.title}</bdi>
                        {(a.service_type === 'CAPSTONE_MENTORSHIP' || a.kind === 'capstone') && <small className="muted"> · {s.kCapstone}</small>}
                      </td>
                      <td className="hide-sm"><bdi>{nameOf(a.student_id)}</bdi></td>
                      <td className="hide-md"><bdi>{a.tutor_id ? nameOf(a.tutor_id) : '—'}</bdi></td>
                      <td><Pill value={a.status} label={lc} /></td>
                      <td>
                        <span
                          className="tag"
                          style={{
                            background: pay === 'VERIFIED' ? 'rgba(47,163,107,.14)' : pay === 'PROOF_SUBMITTED' ? 'rgba(74,144,217,.18)' : pay === 'PROOF_REJECTED' ? 'rgba(240,192,98,.16)' : undefined,
                            color: pay === 'VERIFIED' ? '#8FE3B0' : pay === 'PROOF_SUBMITTED' ? '#1e40af' : pay === 'PROOF_REJECTED' ? '#F3A6B5' : undefined,
                          }}
                        >
                          {pay}
                        </span>
                      </td>
                      <td className="hide-sm">{dueStr ? fmtDate(dueStr) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 12 }}>
          {LIFECYCLE_STAGES.map((stage) => {
            const stageTasks = filteredTasks.filter((a) => (a.lifecycle_state ?? 'INTAKE_IN_PROGRESS') === stage)
            return (
              <div key={stage} className="panel" style={{ minWidth: 260, maxWidth: 290, flexShrink: 0, padding: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <b style={{ fontSize: 12 }}>{stage}</b>
                  <span className="tag">{stageTasks.length}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {stageTasks.map((a) => (
                    <div
                      key={a.id}
                      onClick={() => setOpenId(a.id)}
                      style={{ cursor: 'pointer', padding: 10, borderRadius: 8, background: 'var(--surface-2, #232322)', border: '1px solid var(--border, #333331)' }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                        <b>{a.a_code || `A-${a.ref}`}</b>
                        <span className="tag">{a.payment_collection_state ?? 'UNPAID'}</span>
                      </div>
                      <div style={{ fontWeight: 600, marginTop: 4 }} dir="auto">{a.title}</div>
                      <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                        {nameOf(a.student_id)} {a.tutor_id ? `→ ${nameOf(a.tutor_id)}` : ''}
                      </small>
                    </div>
                  ))}
                  {stageTasks.length === 0 && <small className="muted">{s.nothing}</small>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {open && (
        <AssignmentWorkspaceDrawer
          a={open}
          ziinaPresets={ziinaPresets}
          onSaveZiinaPresets={async (nextLinks) => {
            setZiinaPresets(nextLinks)
            await call({ action: 'ziina_links_save', links: nextLinks })
          }}
          onClose={() => setOpenId(null)}
        />
      )}
      {creating && <NewTask onClose={() => setCreating(false)} />}
    </>
  )
}

function AlertRow({ alert, onOpenAssignment }: { alert: AssignmentAlert; onOpenAssignment: (id: string) => void }) {
  const { s } = useS()
  const { data, reload } = useCrm()
  const a = data.tasks.find((x) => x.id === alert.assignment_id)
  const [busy, setBusy] = useState(false)

  const ack = async () => {
    setBusy(true)
    await supabase.from('assignment_alerts').update({ status: 'RESOLVED', acknowledged_at: new Date().toISOString() }).eq('id', alert.id)
    setBusy(false)
    reload()
  }

  const tierColor = alert.severity === 'CRITICAL' ? '#F0C062' : alert.severity === 'HIGH' ? '#d97706' : '#2563eb'
  const msgText = String(alert.payload?.message ?? alert.payload?.reason ?? alert.alert_type)

  return (
    <li>
      <div className="grow" style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="tag" style={{ background: tierColor, color: '#fff', fontWeight: 700 }}>{alert.severity}</span>
          <b style={{ cursor: 'pointer' }} onClick={() => onOpenAssignment(alert.assignment_id)}>
            {a?.a_code || `#A${a?.ref ?? ''}`} · {alert.alert_type}
          </b>
        </div>
        <p dir="auto" style={{ margin: '4px 0 0' }}>{msgText}</p>
      </div>
      <div className="contact-row">
        <button type="button" className="btn sm" onClick={() => onOpenAssignment(alert.assignment_id)}>Open</button>
        <button type="button" className="btn sm primary" disabled={busy} onClick={ack}>
          <Check size={14} /> {s.alertAck}
        </button>
      </div>
    </li>
  )
}

function HeldRow({ m }: { m: AssignmentMessage }) {
  const { s } = useS()
  const { data, reload, nameOf } = useCrm()
  const a = data.tasks.find((x) => x.id === m.assignment_id)
  const review = data.reviews.find((r) => r.message_id === m.id)
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const act = async (action: 'approve' | 'block') => {
    setBusy(true)
    await call({ action, message_id: m.id, ...(action === 'approve' && text !== null ? { text } : {}) })
    setBusy(false); reload()
  }
  return (
    <li>
      <div className="grow" style={{ minWidth: 0 }}>
        <b>{a?.a_code || `#A${a?.ref}`} · <bdi>{a?.title}</bdi> · {s.msgFrom} {m.sender === 'tutor' ? nameOf(a?.tutor_id ?? null) : nameOf(a?.student_id ?? null)}</b>
        <small className="red">{review?.reason}</small>
        {text === null
          ? <p dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{review?.original ?? m.body}{m.file_name && <> 📎 {m.file_name}</>}</p>
          : <textarea rows={3} dir="auto" value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%' }} />}
        {review?.ai_report && <Report r={review.ai_report} />}
        {review?.drive_id && <button className="btn sm" disabled={busy} onClick={async () => { setBusy(true); await call({ action: 'check_file', message_id: m.id }); setBusy(false); reload() }}><Sparkles size={13} /> {s.aiRecheck}</button>}
        {m.file_id && <button className="btn sm" onClick={() => { const f = data.files.find((x) => x.id === m.file_id); if (f) downloadMaterial(f) }}><Download size={13} /> {s.download}</button>}
      </div>
      <div className="contact-row">
        {text === null && <button className="btn sm" onClick={() => setText(review?.original ?? m.body ?? '')}>{s.editSend}</button>}
        <button className="btn sm danger" disabled={busy} onClick={() => act('block')}>{s.block}</button>
        <button className="btn sm primary" disabled={busy} onClick={() => act('approve')}><Check size={14} /> {s.approve}</button>
      </div>
    </li>
  )
}

/** 5. 6-Tab Assignment Detail Workspace Drawer */
function AssignmentWorkspaceDrawer({
  a,
  ziinaPresets,
  onSaveZiinaPresets,
  onClose,
}: {
  a: Assignment
  ziinaPresets: ZiinaPreset[]
  onSaveZiinaPresets: (links: ZiinaPreset[]) => Promise<void>
  onClose: () => void
}) {
  const { s, fmtDate, lang } = useS()
  const { data, run, reload, nameOf } = useCrm()
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const [tab, setTab] = useState<'overview' | 'tree' | 'files' | 'financials' | 'qa' | 'messages' | 'audit'>('overview')
  const [presetLabelInput, setPresetLabelInput] = useState('')

  const tutors = data.profiles.filter((p) => p.role === 'tutor' || p.role === 'admin')
  const [tutorId, setTutorId] = useState(a.tutor_id ?? data.assignments.find((x) => x.student_id === a.student_id)?.tutor_id ?? '')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [to, setTo] = useState<'tutor' | 'student'>('tutor')
  const [text, setText] = useState('')

  // Deadlines & Buffer state
  const [studentDeadlineInput, setStudentDeadlineInput] = useState(
    (a.student_deadline ?? a.due_at) ? new Date(a.student_deadline ?? a.due_at!).toISOString().slice(0, 16) : '',
  )
  const [bufferHoursInput, setBufferHoursInput] = useState(String(a.buffer_hours_snapshot ?? 24))

  // Financials & Ziina state
  const [tutorAgreedInput, setTutorAgreedInput] = useState(String(a.tutor_cost_agreed ?? a.tutor_price_proposed ?? ''))
  const [studentPriceInput, setStudentPriceInput] = useState(String(a.student_price_final ?? ''))
  const [currencyInput, setCurrencyInput] = useState(a.currency ?? 'AED')
  const [ziinaUrlInput, setZiinaUrlInput] = useState(a.ziina_payment_url ?? '')
  const [ziinaRefInput, setZiinaRefInput] = useState('')
  const [rejectReasonInput, setRejectReasonInput] = useState('')
  const [payoutRefInput, setPayoutRefInput] = useState('')
  const [qaNotesInput, setQaNotesInput] = useState('')

  const legacyFiles = data.files.filter((f) => f.assignment_id === a.id)
  const tierFiles = data.assignmentFiles.filter((f) => f.assignment_id === a.id)
  const proofs = data.paymentProofs.filter((p) => p.assignment_id === a.id)
  const payouts = data.tutorPayouts.filter((p) => p.assignment_id === a.id)
  const finEvents = data.financialEvents.filter((e) => e.assignment_id === a.id)
  const auditLogs = data.assignmentAuditLogs.filter((l) => l.assignment_id === a.id)
  const thread = data.messages.filter((m) => m.assignment_id === a.id)
  const tutor = data.profiles.find((p) => p.id === tutorId)

  // Check if any payment proof has a duplicate sha256_hash across all assignments
  const hasDuplicateProof = proofs.some((p) =>
    Boolean(p.duplicate_of_proof_id) || data.paymentProofs.some((other) => other.id !== p.id && other.sha256_hash === p.sha256_hash),
  ) || data.assignmentAlerts.some((al) => al.assignment_id === a.id && al.alert_type === 'DUPLICATE_PAYMENT_SCREENSHOT' && al.status !== 'RESOLVED')

  const [aiBusy, setAiBusy] = useState<'analyze' | 'suggest' | null>(null)
  const [picks, setPicks] = useState<{ tutor_id: string; reason: string }[] | null>(null)

  const runTransition = async (action: string, payload: Record<string, unknown> = {}) => {
    setBusy(true)
    setNotice(null)
    const r = await call({
      action: 'transition',
      assignment_id: a.id,
      transition_action: action,
      expected_version: a.version ?? 1,
      payload,
    })
    setBusy(false)
    if (!r.ok) {
      setNotice(r.error ?? s.confirmFailed)
      return false
    }
    reload()
    return true
  }

  const analyze = async () => {
    setAiBusy('analyze'); setNotice(null)
    const r = await call({ action: 'analyze', assignment_id: a.id })
    setAiBusy(null)
    if (!r.ok) setNotice(s.aiUnavailable)
    reload()
  }

  const suggest = async () => {
    setAiBusy('suggest'); setNotice(null)
    const r = await call({ action: 'suggest_tutor', assignment_id: a.id })
    setAiBusy(null)
    if (!r.ok) return setNotice(s.aiUnavailable)
    setPicks(r.picks ?? [])
  }

  const sendToTutor = async () => {
    setBusy(true); setNotice(null)
    const r = await call({ action: 'send_to_tutor', assignment_id: a.id, tutor_id: tutorId })
    setBusy(false)
    if (!r.ok) setNotice(r.folder ? `${s.tutorWaFailed} ${r.folder}` : (r.error ?? s.confirmFailed))
    reload()
  }

  const post = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    const r = await call({ action: 'post', assignment_id: a.id, to, text })
    setBusy(false)
    if (!r.ok) return setNotice(s.confirmFailed)
    setText(''); reload()
  }

  const deliver = async () => {
    setBusy(true)
    await call({ action: 'deliver', assignment_id: a.id })
    setBusy(false); reload()
  }

  const code = a.a_code || `#A${a.ref}`

  return (
    <Drawer
      open
      title={`${code} · ${a.title}`}
      subtitle={`${nameOf(a.student_id)} · ${a.lifecycle_state ?? 'INTAKE_IN_PROGRESS'} · ${a.payment_collection_state ?? 'UNPAID'}`}
      onClose={onClose}
    >
      {/* 6-Tab Navigation */}
      <div className="seg" style={{ flexWrap: 'wrap', marginBottom: 14, width: '100%' }}>
        <button type="button" className={tab === 'overview' ? 'on' : ''} onClick={() => setTab('overview')}>{s.tabOverview}</button>
        <button type="button" className={tab === 'tree' ? 'on' : ''} onClick={() => setTab('tree')}>{s.tabTree}</button>
        <button type="button" className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>
          {s.tabFiles} {tierFiles.some((f) => f.classification === 'SANITIZED_PENDING_REVIEW') && '●'}
        </button>
        <button type="button" className={tab === 'financials' ? 'on' : ''} onClick={() => setTab('financials')}>
          {s.tabFinancials} {a.payment_collection_state === 'PROOF_SUBMITTED' && '●'}
        </button>
        <button type="button" className={tab === 'qa' ? 'on' : ''} onClick={() => setTab('qa')}>{s.tabQa}</button>
        <button type="button" className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}>{s.tabMessages}</button>
        <button type="button" className={tab === 'audit' ? 'on' : ''} onClick={() => setTab('audit')}>{s.tabAudit}</button>
      </div>

      {notice && <p className="hint red" role="alert" style={{ overflowWrap: 'anywhere' }}>{notice}</p>}

      {tab === 'tree' && <AssignmentTree a={a} code={code} />}

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (
        <>
          <div className="request-box" style={{ marginBottom: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
              <div><small className="muted">{s.lifecycle}</small><div><b>{a.lifecycle_state ?? 'INTAKE_IN_PROGRESS'}</b></div></div>
              <div><small className="muted">{s.paymentState}</small><div><b>{a.payment_collection_state ?? 'UNPAID'}</b></div></div>
              <div><small className="muted">{s.payoutState}</small><div><b>{a.tutor_payout_state ?? 'NOT_ELIGIBLE'}</b></div></div>
              <div><small className="muted">{s.exceptionState}</small><div><b>{a.exception_state ?? 'NONE'}</b></div></div>
            </div>
            {a.details && <><hr style={{ margin: '10px 0' }} /><b>{s.details}</b><p dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{a.details}</p></>}
          </div>

          <section className="wa-flow" style={{ marginBottom: 12 }}>
            <h3>{s.studentDeadline} & {s.tutorDeadline}</h3>
            <div className="form-grid">
              <Field label={s.studentDeadline}>
                <input type="datetime-local" value={studentDeadlineInput} onChange={(e) => setStudentDeadlineInput(e.target.value)} />
              </Field>
              <Field label={s.bufferHours}>
                <input type="number" min={1} max={168} value={bufferHoursInput} onChange={(e) => setBufferHoursInput(e.target.value)} />
              </Field>
            </div>
            <p className="hint">
              <b>{s.tutorDeadline}:</b> {a.tutor_deadline ? fmtDate(a.tutor_deadline) : '—'} (v{a.deadline_version ?? 1})
            </p>
            <button
              type="button"
              className="btn sm"
              disabled={busy || !studentDeadlineInput}
              onClick={() => {
                const sDate = new Date(studentDeadlineInput)
                const buf = Number(bufferHoursInput) || 24
                const tDate = new Date(sDate.getTime() - buf * 3600_000)
                runTransition('OVERRIDE_BUFFER', {
                  student_deadline: sDate.toISOString(),
                  tutor_deadline: tDate.toISOString(),
                  buffer_hours: buf,
                })
              }}
            >
              <Clock size={14} /> {s.overrideBuffer}
            </button>
          </section>

          <section className="ai-box">
            <h3><Sparkles size={15} /> {s.aiBrief}</h3>
            {a.ai_sanitized_brief || a.ai_summary ? <p dir="auto">{a.ai_sanitized_brief || a.ai_summary}</p> : <p className="muted">—</p>}
            {a.ai_facts && (
              <>
                <div className="ai-facts">
                  {a.ai_facts.word_count && <span className="tag">{s.aiWords}: {a.ai_facts.word_count}</span>}
                  {a.ai_facts.referencing && <span className="tag">{s.aiRef}: {a.ai_facts.referencing}</span>}
                  {a.ai_facts.due && <span className="tag">{s.aiDue}: {a.ai_facts.due}</span>}
                </div>
                {a.ai_facts.requirements.length > 0 && <ul className="ai-list">{a.ai_facts.requirements.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ul>}
              </>
            )}
            <button type="button" className="btn sm" disabled={aiBusy !== null} onClick={analyze}>
              <Sparkles size={14} /> {aiBusy === 'analyze' ? s.aiAnalyzing : s.aiAnalyze}
            </button>
          </section>

          <section className="wa-flow">
            <h3>{s.sendAssignment}</h3>
            <button type="button" className="btn sm" disabled={aiBusy !== null} onClick={suggest} style={{ marginBottom: 8 }}>
              <Sparkles size={14} /> {aiBusy === 'suggest' ? s.aiSuggesting : s.aiSuggest}
            </button>
            {picks && (picks.length === 0 ? <p className="hint">{s.aiNoPicks}</p> : (
              <ul className="ai-picks">
                {picks.map((p, i) => (
                  <li key={p.tutor_id}>
                    <button type="button" className={tutorId === p.tutor_id ? 'on' : ''} onClick={() => setTutorId(p.tutor_id)}>
                      <b>{i + 1}. {nameOf(p.tutor_id)}</b><small dir="auto">{p.reason}</small>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
            <div className="wa-row">
              <select value={tutorId} onChange={(e) => setTutorId(e.target.value)} aria-label={s.tutor}>
                <option value="">{s.tutor} —</option>
                {tutors.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}{p.phone ? '' : ' ⚠'}</option>)}
              </select>
              <button type="button" className="btn wa" disabled={!tutor?.phone || busy} onClick={sendToTutor}>
                <MessageCircle size={15} /> {a.tutor_wa_message_id && a.tutor_id === tutorId ? s.resend : s.sendAssignment}
              </button>
            </div>
            {tutor && !tutor.phone && <p className="hint red">{s.noPhone}</p>}
          </section>
        </>
      )}

      {/* TAB 2: FILES & QUARANTINE */}
      {tab === 'files' && (
        <section className="wa-flow">
          <h3><FileCheck size={16} /> {s.tabFiles}</h3>
          {tierFiles.length === 0 && legacyFiles.length === 0 && <Empty>{s.nothing}</Empty>}
          {tierFiles.map((tf: AssignmentFile) => (
            <div key={tf.id} className="panel" style={{ padding: 10, marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <b>{tf.safe_file_name || tf.original_file_name}</b>
                  <small className="muted" style={{ display: 'block' }}>
                    {s.fileVisibility}: <b>{tf.classification}</b> · Stage: <b>{tf.file_stage}</b>
                  </small>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {tf.classification === 'SANITIZED_PENDING_REVIEW' && (
                    <>
                      <button
                        type="button"
                        className="btn sm primary"
                        disabled={busy}
                        onClick={() => runTransition('PROMOTE_SANITIZED_FILE', { file_id: tf.id, ai_sanitized_brief: a.ai_sanitized_brief ?? a.ai_summary })}
                      >
                        <ShieldCheck size={14} /> {s.approveSanitize}
                      </button>
                      <button
                        type="button"
                        className="btn sm danger"
                        disabled={busy}
                        onClick={() => runTransition('QUARANTINE_FILE', { file_id: tf.id, reason: 'PII / Unsafe content detected' })}
                      >
                        <XCircle size={14} /> {s.quarantineFile}
                      </button>
                    </>
                  )}
                </div>
              </div>
              {tf.pii_scan_report?.flags && tf.pii_scan_report.flags.length > 0 && (
                <p className="hint red" style={{ marginTop: 6 }}>
                  PII Flags: {tf.pii_scan_report.flags.join(', ')}
                </p>
              )}
            </div>
          ))}

          {legacyFiles.length > 0 && (
            <>
              <b style={{ display: 'block', marginTop: 12 }}>{s.attached}</b>
              {legacyFiles.map((x) => (
                <div key={x.id} className="file" style={{ marginTop: 6 }}>
                  <FileText size={16} aria-hidden />
                  <span className="grow truncate" dir="auto">{x.original_name}</span>
                  {x.from_tutor && <span className="tag">{s.tutor}</span>}
                  <button
                    type="button"
                    className="btn sm"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      await call({
                        action: 'sanitize_upload',
                        assignment_id: a.id,
                        original_file_name: x.original_name,
                        mime_type: x.mime_type,
                        extracted_text: a.details ?? x.original_name,
                      })
                      setBusy(false)
                      reload()
                    }}
                  >
                    <Sparkles size={13} /> {s.sanitizeNow}
                  </button>
                  <button type="button" className="icon" aria-label={s.download} onClick={() => downloadMaterial(x)}>
                    <Download size={15} />
                  </button>
                </div>
              ))}
            </>
          )}
        </section>
      )}

      {/* TAB 3: FINANCIALS & ZIINA PROOFS (CORE HARD GATE) */}
      {tab === 'financials' && (
        <>
          <section className="wa-flow" style={{ marginBottom: 14 }}>
            <h3><CreditCard size={16} /> {s.pricingSection}</h3>
            <div className="form-grid">
              <Field label={s.tutorProposed}>
                <input disabled value={a.tutor_price_proposed != null ? `${a.tutor_price_proposed} EGP` : '—'} />
              </Field>
              <Field label={`${s.currency} (student)`}>
                <select value={currencyInput} onChange={(e) => setCurrencyInput(e.target.value)}>
                  <option value="AED">AED</option>
                  <option value="GBP">GBP</option>
                  <option value="SAR">SAR</option>
                  <option value="USD">USD</option>
                </select>
              </Field>
              <Field label={`${s.tutorAgreed} (EGP)`}>
                <input type="number" min={0} step="0.01" value={tutorAgreedInput} onChange={(e) => setTutorAgreedInput(e.target.value)} />
              </Field>
              <Field label={s.studentFinalPrice}>
                <input type="number" min={0} step="0.01" value={studentPriceInput} onChange={(e) => setStudentPriceInput(e.target.value)} />
              </Field>
              {ziinaPresets.length > 0 && (
                <Field label={s.ziinaPresetSelect} full>
                  <select
                    value=""
                    onChange={(e) => {
                      const found = ziinaPresets.find((p) => p.url === e.target.value)
                      if (found) {
                        setZiinaUrlInput(found.url)
                        if (found.amount > 0) setStudentPriceInput(String(found.amount))
                        if (found.currency) setCurrencyInput(found.currency)
                      }
                    }}
                  >
                    <option value="">{s.ziinaPresetSelect}</option>
                    {[...ziinaPresets]
                      .sort((a, b) => {
                        const diff = Number(b.amount || 0) - Number(a.amount || 0)
                        return diff !== 0 ? diff : a.label.localeCompare(b.label)
                      })
                      .map((p, idx) => (
                        <option key={idx} value={p.url}>
                          {p.amount > 0 ? `${p.amount} ${p.currency} — ${p.label}` : `${p.label} (${s.unassignedValue})`}
                        </option>
                      ))}
                  </select>
                </Field>
              )}
              <Field label={s.ziinaLinkLabel} full>
                <input
                  type="url"
                  placeholder="https://pay.ziina.com/..."
                  value={ziinaUrlInput}
                  onChange={(e) => setZiinaUrlInput(e.target.value)}
                />
              </Field>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8, marginBottom: 8 }}>
              <input
                placeholder={s.ziinaPresetLabelPh}
                value={presetLabelInput}
                onChange={(e) => setPresetLabelInput(e.target.value)}
                style={{ flex: 1, minWidth: 180 }}
              />
              <button
                type="button"
                className="btn sm"
                disabled={busy || !ziinaUrlInput.trim() || !studentPriceInput}
                onClick={async () => {
                  const newPreset: ZiinaPreset = {
                    label: presetLabelInput.trim() || `${studentPriceInput} ${currencyInput}`,
                    amount: Number(studentPriceInput),
                    currency: currencyInput,
                    url: ziinaUrlInput.trim(),
                  }
                  const updated = [...ziinaPresets.filter((p) => p.url !== newPreset.url), newPreset]
                  await onSaveZiinaPresets(updated)
                  setPresetLabelInput('')
                }}
              >
                <Plus size={13} /> {s.saveZiinaPreset}
              </button>
            </div>
            <p className="hint">
              Tutor is paid in EGP · student pays in {currencyInput} · Quote v{a.quote_version ?? 1}
            </p>
            <button
              type="button"
              className="btn primary"
              disabled={busy || !studentPriceInput}
              onClick={() =>
                runTransition('SEND_STUDENT_QUOTE', {
                  tutor_cost_agreed: Number(tutorAgreedInput || 0),
                  student_price_final: Number(studentPriceInput),
                  currency: currencyInput,
                  // The prefilled link belongs to the old price; only a link the admin picked is sent.
                  ziina_payment_url: ziinaUrlInput.trim() === (a.ziina_payment_url ?? '') ? null : ziinaUrlInput.trim() || null,
                })
              }
            >
              <Send size={14} /> {s.approvePricingSendZiina}
            </button>
          </section>

          {/* Side-by-Side Ziina Payment Screenshot Verification */}
          <section className="wa-flow" style={{ marginBottom: 14 }}>
            <h3><ShieldCheck size={16} /> {s.proofsSection}</h3>
            {hasDuplicateProof && (
              <div className="panel" style={{ background: 'rgba(240,192,98,.12)', border: '2px solid #F0C062', color: '#F3A6B5', padding: 10, marginBottom: 10, fontWeight: 700 }}>
                <AlertTriangle size={16} /> {s.duplicateHashAlert}
              </div>
            )}

            {proofs.length === 0 ? (
              <p className="muted">{s.noProofsYet}</p>
            ) : (
              proofs.map((proof: AssignmentPaymentProof) => (
                <div key={proof.id} className="panel" style={{ padding: 12, marginBottom: 10, border: '1px solid var(--border, #333331)' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div>
                      <b>Expected Amount</b>
                      <div style={{ fontSize: 18, fontWeight: 700, color: '#8DB8F0' }}>
                        {a.student_price_final ?? proof.expected_amount ?? '—'} {a.currency ?? proof.currency}
                      </div>
                      <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                        Quote v{proof.quote_version} · Status: <b>{proof.status}</b>
                      </small>
                      <small className="muted" style={{ display: 'block', wordBreak: 'break-all' }}>
                        SHA-256: {proof.sha256_hash.slice(0, 20)}…
                      </small>
                      {proof.ziina_reference && (
                        <small style={{ display: 'block', marginTop: 4 }}>Ziina Ref: <b>{proof.ziina_reference}</b></small>
                      )}
                    </div>
                    <div>
                      <b>Uploaded Receipt</b>
                      <div style={{ marginTop: 4 }}>
                        <span className="tag"><ExternalLink size={12} /> File #{proof.file_id.slice(0, 8)}</span>
                      </div>
                      <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                        Uploaded: {fmtDate(proof.created_at)}
                      </small>
                    </div>
                  </div>

                  {proof.status === 'PENDING_REVIEW' && (
                    <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border, #333331)' }}>
                      <div className="form-grid" style={{ marginBottom: 8 }}>
                        <input
                          placeholder={s.ziinaRefPlaceholder}
                          value={ziinaRefInput}
                          onChange={(e) => setZiinaRefInput(e.target.value)}
                        />
                        <input
                          placeholder={s.rejectionReasonPlaceholder}
                          value={rejectReasonInput}
                          onChange={(e) => setRejectReasonInput(e.target.value)}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn primary"
                          disabled={busy}
                          onClick={() =>
                            runTransition('VERIFY_PAYMENT', {
                              proof_id: proof.id,
                              ziina_reference: ziinaRefInput.trim() || `ZIINA-${Date.now()}`,
                            })
                          }
                        >
                          <CheckCircle2 size={15} /> {s.verifyPaymentBtn}
                        </button>
                        <button
                          type="button"
                          className="btn danger"
                          disabled={busy}
                          onClick={() =>
                            runTransition('REJECT_PAYMENT_PROOF', {
                              proof_id: proof.id,
                              rejection_reason: rejectReasonInput.trim() || 'Unclear screenshot or payment not received in Ziina',
                            })
                          }
                        >
                          <XCircle size={15} /> {s.rejectScreenshotBtn}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </section>

          {/* Tutor Payout Accounting */}
          <section className="wa-flow">
            <h3>{s.payoutSection}</h3>
            <p className="hint">
              State: <b>{a.tutor_payout_state ?? 'NOT_ELIGIBLE'}</b> · Agreed Cost: <b>{a.tutor_cost_agreed ?? '—'} EGP</b>
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn sm"
                disabled={busy || a.tutor_payout_state === 'AUTHORIZED' || a.tutor_payout_state === 'PAID_EXTERNALLY'}
                onClick={() => runTransition('AUTHORIZE_PAYOUT', { amount: a.tutor_cost_agreed ?? 0 })}
              >
                {s.authorizePayoutBtn}
              </button>
              <input
                placeholder={s.payoutRefPlaceholder}
                value={payoutRefInput}
                onChange={(e) => setPayoutRefInput(e.target.value)}
                style={{ maxWidth: 220 }}
              />
              <button
                type="button"
                className="btn sm primary"
                disabled={busy || !payoutRefInput.trim() || a.tutor_payout_state === 'PAID_EXTERNALLY'}
                onClick={() =>
                  runTransition('MARK_PAID_EXTERNALLY', {
                    external_transfer_reference: payoutRefInput.trim(),
                  })
                }
              >
                <Check size={14} /> {s.recordPaidExternallyBtn}
              </button>
            </div>
            {payouts.length > 0 && (
              <ul className="ai-list" style={{ marginTop: 8 }}>
                {payouts.map((p) => (
                  <li key={p.id}>
                    {p.amount} {p.currency} · {p.status} {p.external_transfer_reference ? `(${p.external_transfer_reference})` : ''}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {/* TAB 4: QA & REVISIONS */}
      {tab === 'qa' && (
        <section className="wa-flow">
          <h3><Sparkles size={16} /> {s.qaSection}</h3>
          <p className="hint">QA Status: <b>{a.qa_status ?? 'NOT_STARTED'}</b> · Lifecycle: <b>{a.lifecycle_state ?? 'INTAKE_IN_PROGRESS'}</b></p>
          {a.ai_qa_report && <Report r={a.ai_qa_report} />}
          <textarea
            rows={3}
            dir="auto"
            placeholder="QA feedback / revision notes…"
            value={qaNotesInput}
            onChange={(e) => setQaNotesInput(e.target.value)}
            style={{ width: '100%', marginBottom: 10 }}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={deliver}
            >
              <Check size={15} /> {s.approveQaDeliverBtn}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => runTransition('REQUEST_REVISION', { reason: qaNotesInput.trim() || 'Adjustments needed per rubric' })}
            >
              {s.requestTutorRevisionBtn}
            </button>
            {a.exception_state === 'REVISION_REQUESTED' && (
              <>
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={busy}
                  onClick={() => runTransition('REQUEST_REVISION', { reason: qaNotesInput.trim() || 'Student revision accepted' })}
                >
                  {s.acceptStudentRevisionBtn}
                </button>
                <button
                  type="button"
                  className="btn sm danger"
                  disabled={busy}
                  onClick={() => runTransition('APPROVE_QA_AND_DELIVER', { reason: qaNotesInput.trim() })}
                >
                  {s.rejectStudentRevisionBtn}
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {/* TAB 5: MESSAGES & HUMAN MODE */}
      {tab === 'messages' && (
        <section className="wa-flow">
          <h3>{s.thread}</h3>
          {thread.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <div className="admin-thread">
              {thread.map((m) => {
                const review = data.reviews.find((r) => r.message_id === m.id)
                return (
                  <div key={m.id} className={`amsg from-${m.sender}`}>
                    <small>
                      {m.sender === 'team' ? 'Team' : m.sender === 'tutor' ? nameOf(a.tutor_id) : nameOf(a.student_id)} → {m.to_party === 'tutor' ? s.tutor : s.student}
                      {' · '}{new Date(m.created_at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      {' '}<Pill value={m.moderation} label={s[`m_${m.moderation}`]} />
                      {!m.delivered && !['held', 'blocked'].includes(m.moderation) && <em className="muted"> · {s.notDelivered}</em>}
                      {m.auto_answered && <span className="tag"><Sparkles size={11} /> {s.aiAnswered}</span>}
                      {m.reminded_at && <em className="muted"> · {s.reminded}</em>}
                    </small>
                    {m.body && <p dir="auto">{m.body}</p>}
                    {m.file_name && <p>📎 <span dir="auto">{m.file_name}</span></p>}
                    {review?.original && review.original !== m.body && <p className="orig" dir="auto"><b>{s.original}:</b> {review.original}{review.reason && <em> — {review.reason}</em>}</p>}
                    {review?.ai_report && <Report r={review.ai_report} />}
                  </div>
                )
              })}
            </div>
          )}
          <form onSubmit={post} className="composer-admin">
            <div className="seg" style={{ marginInlineStart: 0 }}>
              <button type="button" className={to === 'tutor' ? 'on' : ''} onClick={() => setTo('tutor')}>{s.toTutor}</button>
              <button type="button" className={to === 'student' ? 'on' : ''} onClick={() => setTo('student')}>{s.toStudent}</button>
            </div>
            <textarea rows={2} dir="auto" placeholder={s.writeAs} value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn primary" disabled={busy || !text.trim() || (to === 'tutor' && !a.tutor_id)}><Send size={15} /> {s.post}</button>
          </form>
        </section>
      )}

      {/* TAB 6: IMMUTABLE AUDIT LOG */}
      {tab === 'audit' && (
        <section className="wa-flow">
          <h3>{s.immutableAuditTitle}</h3>
          {auditLogs.length === 0 && finEvents.length === 0 ? (
            <Empty>{s.noAuditLogs}</Empty>
          ) : (
            <ul className="ai-list">
              {auditLogs.map((log) => (
                <li key={log.id} style={{ marginBottom: 8 }}>
                  <b>{log.event}</b> ({log.actor_role ?? 'SYSTEM'}) · {fmtDate(log.created_at)}
                  <div className="muted" style={{ fontSize: 12 }}>
                    {log.from_state ?? '—'} → <b>{log.to_state ?? '—'}</b> (v{log.version ?? 1})
                  </div>
                </li>
              ))}
              {finEvents.map((fe) => (
                <li key={fe.id} style={{ marginBottom: 8 }}>
                  <b>[FINANCE] {fe.event_type}</b> · {fe.amount != null ? `${fe.amount} ${fe.currency}` : ''} · {fmtDate(fe.created_at)}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="form-grid" style={{ marginTop: 16 }}>
        <div className="form-actions full">
          <button
            type="button"
            className="btn danger"
            onClick={async () => {
              if (await run(() => supabase.from('assignments').delete().eq('id', a.id))) onClose()
            }}
          >
            {s.delete}
          </button>
          <span className="grow" />
          {a.status !== 'delivered' && (
            <button type="button" className="btn primary" disabled={busy} onClick={deliver}>
              <Check size={15} /> {s.deliver}
            </button>
          )}
        </div>
      </div>
    </Drawer>
  )
}

function NewTask({ onClose }: { onClose: () => void }) {
  const { s } = useS()
  const { data, reload } = useCrm()
  const students = data.profiles.filter((p) => p.role === 'student')
  const [f, setF] = useState({ student_id: '', kind: 'assignment' as AssignmentKind, title: '', details: '', due: '', buffer_hours: '24', subject_id: '' })
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const dueIso = f.due ? new Date(f.due).toISOString() : null
    const buf = Number(f.buffer_hours) || 24
    const tutorDueIso = dueIso ? new Date(new Date(dueIso).getTime() - buf * 3600_000).toISOString() : null
    const { data: row, error } = await supabase.from('assignments').insert({
      student_id: f.student_id,
      kind: f.kind,
      service_type: f.kind === 'capstone' ? 'CAPSTONE_MENTORSHIP' : 'TUTORING_GUIDANCE',
      title: f.title.trim(),
      details: f.details.trim() || null,
      due_at: dueIso,
      student_deadline: dueIso,
      tutor_deadline: tutorDueIso,
      buffer_hours_snapshot: buf,
      subject_id: f.subject_id || null,
    }).select('id').single()
    if (error || !row) return
    call({ action: 'analyze', assignment_id: row.id }).then(() => reload())
    await reload()
    onClose()
  }
  return (
    <Drawer open title={s.newTask} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label={s.student} full>
          <select required value={f.student_id} onChange={(e) => setF({ ...f, student_id: e.target.value, subject_id: '' })}>
            <option value="">—</option>{students.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}
          </select>
        </Field>
        <Field label={s.kind}>
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AssignmentKind })}>
            <option value="assignment">{s.kAssignment}</option><option value="capstone">{s.kCapstone}</option>
          </select>
        </Field>
        <Field label={s.studentDeadline}><input type="datetime-local" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
        <Field label={s.bufferHours}><input type="number" min={1} max={168} value={f.buffer_hours} onChange={(e) => setF({ ...f, buffer_hours: e.target.value })} /></Field>
        <Field label={s.title} full><input required dir="auto" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={s.subject} full>
          <select value={f.subject_id} onChange={(e) => setF({ ...f, subject_id: e.target.value })} disabled={!f.student_id}>
            <option value="">—</option>{data.subjects.filter((x) => x.student_id === f.student_id).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select>
        </Field>
        <Field label={s.details} full><textarea rows={4} dir="auto" value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
        <div className="form-actions full"><button type="button" className="btn" onClick={onClose}>{s.cancel}</button><button className="btn primary">{s.save}</button></div>
      </form>
    </Drawer>
  )
}

/** AI check of a tutor's file against the brief. */
function Report({ r }: { r: DeliveryReport }) {
  const { s } = useS()
  return (
    <div className={`ai-report meets-${r.meets_brief}`}>
      <b><Sparkles size={13} /> {s.aiReport}</b>
      <p>{s.aiMeets}: <b>{s[`meets_${r.meets_brief}`]}</b>{r.word_count_estimate && <> · {s.aiWords}: ~{r.word_count_estimate}</>}{r.referencing_ok !== null && <> · {s.aiRef}: {r.referencing_ok ? '✓' : '✗'}</>}</p>
      {r.contact_details && <p className="red"><b>⚠ {s.aiContact}</b></p>}
      <p dir="auto">{r.summary}</p>
      {r.issues.length > 0 && <ul className="ai-list warn">{r.issues.map((x, i) => <li key={i} dir="auto">{x}</li>)}</ul>}
    </div>
  )
}
