import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Clock, Video } from 'lucide-react'
import { Link } from '../../lib/router'
import { useAuth } from '../../lib/auth'
import { supabase } from '../../lib/supabase'
import type { LeadStatus } from '../../lib/database.types'
import { DAY, useCrm, useS } from './data'
import { Avatar, Empty, Kpi, PageHeader, Panel, Pill } from './ui'

/** Every alert, including those that stay out of WhatsApp. */
function ActivityLog() {
  const { s, fmtDate } = useS()
  const [rows, setRows] = useState<{ id: string; body: string; created_at: string }[]>([])
  useEffect(() => {
    supabase.from('assistant_log').select('id, body, created_at').eq('role', 'assistant').eq('conversation_key', 'whatsapp')
      .order('created_at', { ascending: false }).limit(50)
      .then(({ data }) => setRows(data ?? []))
  }, [])
  return (
    <Panel title={s.activityLog}>
      {rows.length === 0 ? <Empty>{s.nothing}</Empty> : (
        <ul className="rows" style={{ maxHeight: 360, overflowY: 'auto' }}>
          {rows.map((r) => (
            <li key={r.id}>
              <div className="grow">
                <span dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{r.body.slice(0, 300)}</span>
                <small>{fmtDate(r.created_at)}</small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

const FUNNEL: LeadStatus[] = ['new', 'contacted', 'trial', 'paid', 'lost']

export default function Overview() {
  const { s, status, fmtDate, fmtMoney, lang } = useS()
  const { profile } = useAuth()
  const { data, nameOf } = useCrm()
  const [now] = useState(() => Date.now())
  const locale = lang === 'ar' ? 'ar' : 'en-GB'

  const m = useMemo(() => {
    const in30 = data.leads.filter((l) => now - new Date(l.created_at).getTime() < 30 * DAY).length
    const prev30 = data.leads.filter((l) => { const a = now - new Date(l.created_at).getTime(); return a >= 30 * DAY && a < 60 * DAY }).length
    const trend = prev30 ? Math.round(((in30 - prev30) / prev30) * 100) : null
    const closed = data.leads.filter((l) => l.status === 'paid' || l.status === 'lost').length
    const conv = closed ? Math.round((data.leads.filter((l) => l.status === 'paid').length / closed) * 100) : 0
    const weekSessions = data.sessions.filter((x) => { const t = new Date(x.starts_at).getTime(); return x.status !== 'cancelled' && t >= now && t < now + 7 * DAY }).length
    const monthStart = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime()
    const revenue = data.payments
      .filter((p) => p.status === 'paid' && p.paid_at && new Date(p.paid_at).getTime() >= monthStart)
      .reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.currency]: (acc[p.currency] ?? 0) + Number(p.amount) }), {})
    const students = data.profiles.filter((p) => p.role === 'student').length
    const funnel = FUNNEL.map((st) => [st, data.leads.filter((l) => l.status === st).length] as const)
    const upcoming = data.sessions.filter((x) => x.status === 'scheduled' && new Date(x.starts_at).getTime() >= now).slice(0, 6)
    const attention = data.followUps.filter((f) => !f.done && new Date(f.due_at).getTime() < now + DAY).slice(0, 6)
    return { in30, trend, conv, weekSessions, revenue, students, funnel, upcoming, attention, recent: data.leads.slice(0, 6) }
  }, [data, now])

  const maxFunnel = Math.max(1, ...m.funnel.map(([, n]) => n))
  const revenueText = Object.entries(m.revenue).map(([c, n]) => fmtMoney(n, c)).join(' · ') || '—'
  const first = profile?.full_name?.split(' ')[0]

  return (
    <>
      <PageHeader
        title={`${s.hello}${first ? `${lang === 'ar' ? '، ' : ', '}${first}` : ''}`}
        subtitle={new Date(now).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
      />

      <div className="kpis">
        <Kpi label={s.kLeads} value={m.in30} trend={m.trend} hint={m.trend != null ? s.vsPrev : undefined} />
        <Kpi label={s.kConv} value={`${m.conv}%`} />
        <Kpi label={s.kSessions} value={m.weekSessions} />
        <Kpi label={s.kRevenue} value={<span style={{ fontSize: Object.keys(m.revenue).length > 1 ? 20 : undefined }}>{revenueText}</span>} />
        <Kpi label={s.kStudents} value={m.students} />
      </div>

      <div className="grid-2">
        <Panel title={s.funnel} action={<Link href="/admin/leads" className="more">{s.viewAll} <ArrowRight size={14} className="flip" /></Link>}>
          <div className="funnel">
            {m.funnel.map(([st, n]) => (
              <Link key={st} href={`/admin/leads?status=${st}`} className="funnel-row">
                <span>{status(st)}</span>
                <div className="bar"><div className={`fill fill-${st}`} style={{ inlineSize: `${(n / maxFunnel) * 100}%` }} /></div>
                <b>{n}</b>
              </Link>
            ))}
          </div>
        </Panel>

        <Panel title={s.overdue} action={<Link href="/admin/follow-ups" className="more">{s.viewAll} <ArrowRight size={14} className="flip" /></Link>}>
          {m.attention.length === 0 ? <Empty>{s.allClear}</Empty> : (
            <ul className="rows">
              {m.attention.map((f) => {
                const late = new Date(f.due_at).getTime() < now
                return (
                  <li key={f.id}>
                    <Clock size={16} className={late ? 'red' : 'amber'} aria-hidden />
                    <div className="grow">
                      <b dir="auto">{f.note}</b>
                      <small><bdi>{f.lead_id ? data.leads.find((l) => l.id === f.lead_id)?.name : nameOf(f.student_id)}</bdi> · {fmtDate(f.due_at)}</small>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>

        <Panel title={s.upcoming} action={<Link href="/admin/sessions" className="more">{s.viewAll} <ArrowRight size={14} className="flip" /></Link>}>
          {m.upcoming.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <ul className="rows">
              {m.upcoming.map((x) => (
                <li key={x.id}>
                  <div className="date-chip">
                    <b>{new Date(x.starts_at).toLocaleDateString(locale, { day: 'numeric' })}</b>
                    <small>{new Date(x.starts_at).toLocaleDateString(locale, { month: 'short' })}</small>
                  </div>
                  <div className="grow">
                    <b><bdi>{nameOf(x.student_id)}</bdi></b>
                    <small>
                      {new Date(x.starts_at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })} · <bdi>{data.subjects.find((sub) => sub.id === x.subject_id)?.title ?? '—'}</bdi> · <bdi>{nameOf(x.tutor_id)}</bdi>
                    </small>
                  </div>
                  {x.zoom_link && <a className="btn sm" href={x.zoom_link} target="_blank" rel="noreferrer"><Video size={14} /> {s.join}</a>}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={s.recentLeads} action={<Link href="/admin/leads" className="more">{s.viewAll} <ArrowRight size={14} className="flip" /></Link>}>
          {m.recent.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <ul className="rows">
              {m.recent.map((l) => (
                <li key={l.id}>
                  <Avatar name={l.name} />
                  <div className="grow">
                    <b dir="auto">{l.name}</b>
                    <small dir="auto">{[l.subject, l.country].filter(Boolean).join(' · ') || l.source}</small>
                  </div>
                  <Pill value={l.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <ActivityLog />
    </>
  )
}
