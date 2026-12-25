import { useEffect, useState } from 'react'
import { AlertTriangle, BarChart3, Download, Flame, MessageCircle, Sparkles, Users } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import { navigate } from '../../lib/router'
import { useS } from './data'
import { Empty, Kpi, PageHeader, Panel, Pill } from './ui'

// Numbers on top open the tab and filter behind them; a student row opens that student.
const GT = {
  en: { hint: 'Click any number to see what is behind it', students: 'Students', loyal: 'Loyal', active: 'Active', fresh: 'New', churn: 'At risk', exams: 'Exams in 2 weeks', courses: 'Courses in demand', topics: 'Topics asked for',
    hintStudents: 'all tracked students', hintChurn: 'paid before, quiet now', hintExams: 'students to reach now', hintCourses: 'with students or classes', hintTopics: 'requests by topic' },
  ar: { hint: 'دوس على أي رقم تشوف اللي وراه', students: 'الطلبة', loyal: 'دايمين', active: 'نشطين', fresh: 'جداد', churn: 'ممكن نخسرهم', exams: 'امتحانات خلال أسبوعين', courses: 'مواد عليها طلب', topics: 'مواضيع اتطلبت',
    hintStudents: 'كل الطلبة', hintChurn: 'دفعوا قبل كده وساكتين دلوقتي', hintExams: 'طلبة لازم نوصلهم دلوقتي', hintCourses: 'فيها طلبة أو حصص', hintTopics: 'طلبات حسب الموضوع' },
}

type CourseRow = {
  course_code: string
  subject_title: string
  university: string
  student_count: number
  session_count: number
  upcoming_exams: number
}

type UniRow = {
  country: string
  university: string
  student_count: number
  paid_sessions: number
}

type ExamWeekRow = {
  week_start: string
  total_exams: number
  midterms: number
  finals: number
  quizzes: number
  students_affected: number
}

type StudentMetricRow = {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  university: string | null
  country: string | null
  signup_source: string | null
  analytics_opt_out: boolean
  free_session_credits: number
  referral_code: string | null
  last_active_at: string
  paid_sessions: number
  total_value_aed: number
  next_exam_date: string | null
  value_tier: 'new' | 'active' | 'loyal'
  churn_risk: boolean
}

type InsightRow = {
  course_tag: string
  topic_title: string
  university: string
  request_count: number
  sessions_count: number
  assignments_count: number
}

type GrowthData = {
  courses: CourseRow[]
  universities: UniRow[]
  exam_weeks: ExamWeekRow[]
  students: StudentMetricRow[]
  content_insights: InsightRow[]
}

function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export default function Growth() {
  const { s, fmtDate, lang } = useS()
  const [tab, setTab] = useState<'demand' | 'tiers' | 'insights'>('demand')
  const [tierFilter, setTierFilter] = useState<'all' | 'loyal' | 'active' | 'new' | 'churn'>('all')
  const [data, setData] = useState<GrowthData | null>(null)
  const [loading, setLoading] = useState(true)
  const [now] = useState(() => Date.now())

  useEffect(() => {
    let live = true
    supabase.rpc('admin_growth_intelligence').then(({ data: raw }) => {
      if (!live) return
      if (raw && typeof raw === 'object') {
        const d = raw as unknown as GrowthData
        setData({
          courses: d.courses ?? [],
          universities: d.universities ?? [],
          exam_weeks: d.exam_weeks ?? [],
          students: d.students ?? [],
          content_insights: d.content_insights ?? [],
        })
      }
      setLoading(false)
    })
    return () => { live = false }
  }, [])

  const students = data?.students ?? []
  const loyalCount = students.filter((x) => x.value_tier === 'loyal').length
  const activeCount = students.filter((x) => x.value_tier === 'active').length
  const newCount = students.filter((x) => x.value_tier === 'new').length
  const churnCount = students.filter((x) => x.churn_risk).length

  const filteredStudents = students.filter((st) => {
    if (tierFilter === 'all') return true
    if (tierFilter === 'churn') return st.churn_risk
    return st.value_tier === tierFilter
  })

  return (
    <>
      <PageHeader title={s.growthNav} subtitle={s.growthSub} />

      {data && (() => {
        const g = GT[lang === 'ar' ? 'ar' : 'en']
        const soon = now + 14 * 864e5
        const exams = data.exam_weeks.filter((w) => new Date(w.week_start).getTime() <= soon && new Date(w.week_start).getTime() + 7 * 864e5 >= now - 864e5).reduce((n, w) => n + w.total_exams, 0)
        const go = (to: typeof tab, tier?: typeof tierFilter) => { setTab(to); if (tier) setTierFilter(tier) }
        const on = (to: typeof tab, tier?: typeof tierFilter) => tab === to && (!tier || tierFilter === tier)
        return (
          <>
            <div className="kpis">
              <Kpi label={g.students} value={students.length} hint={g.hintStudents} onClick={() => go('tiers', 'all')} active={on('tiers', 'all')} />
              <Kpi label={g.loyal} value={loyalCount} onClick={() => go('tiers', 'loyal')} active={on('tiers', 'loyal')} />
              <Kpi label={g.active} value={activeCount} onClick={() => go('tiers', 'active')} active={on('tiers', 'active')} />
              <Kpi label={g.fresh} value={newCount} onClick={() => go('tiers', 'new')} active={on('tiers', 'new')} />
              <Kpi label={g.churn} value={<span className={churnCount ? 'red' : ''}>{churnCount}</span>} hint={g.hintChurn} onClick={() => go('tiers', 'churn')} active={on('tiers', 'churn')} />
              <Kpi label={g.exams} value={exams} hint={g.hintExams} onClick={() => go('demand')} active={on('demand')} />
              <Kpi label={g.courses} value={data.courses.length} hint={g.hintCourses} onClick={() => go('demand')} active={false} />
              <Kpi label={g.topics} value={data.content_insights.reduce((n, x) => n + x.request_count, 0)} hint={g.hintTopics} onClick={() => go('insights')} active={on('insights')} />
            </div>
            <p className="ax-clickhint muted">{g.hint}</p>
          </>
        )
      })()}

      <div className="seg" style={{ marginInlineStart: 0, width: 'fit-content', marginBottom: 16 }}>
        <button type="button" className={tab === 'demand' ? 'on' : ''} onClick={() => setTab('demand')}>
          <BarChart3 size={15} /> {s.tabDemandMap}
        </button>
        <button type="button" className={tab === 'tiers' ? 'on' : ''} onClick={() => setTab('tiers')}>
          <Users size={15} /> {s.tabValueTiers} {churnCount > 0 && <em>{churnCount}</em>}
        </button>
        <button type="button" className={tab === 'insights' ? 'on' : ''} onClick={() => setTab('insights')}>
          <Sparkles size={15} /> {s.tabContentInsights}
        </button>
      </div>

      {loading && <Panel><Empty>Loading…</Empty></Panel>}

      {!loading && tab === 'demand' && data && (
        <div style={{ display: 'grid', gap: 18 }}>
          <Panel
            title={s.topCoursesTitle}
            action={
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  downloadCsv(
                    'demand_top_courses.csv',
                    ['Course Code', 'Subject', 'University', 'Students', 'Sessions', 'Upcoming Exams'],
                    data.courses.map((c) => [c.course_code, c.subject_title, c.university, c.student_count, c.session_count, c.upcoming_exams]),
                  )
                }>
                <Download size={14} /> {s.exportCsv}
              </button>
            }>
            {data.courses.length === 0 ? <Empty>{s.nothing}</Empty> : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{s.courseCodeCol}</th>
                      <th>{s.subject}</th>
                      <th>{s.university}</th>
                      <th className="num">{s.studentsCol}</th>
                      <th className="num">{s.sessions}</th>
                      <th className="num">{s.upcomingExamsCol}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.courses.map((c, i) => (
                      <tr key={i}>
                        <td><b dir="ltr">{c.course_code}</b></td>
                        <td dir="auto">{c.subject_title}</td>
                        <td dir="auto">{c.university}</td>
                        <td className="num"><b>{c.student_count}</b></td>
                        <td className="num">{c.session_count}</td>
                        <td className="num">{c.upcoming_exams}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title={s.byUniCountryTitle}
            action={
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  downloadCsv(
                    'demand_universities.csv',
                    ['Country', 'University', 'Students', 'Paid Sessions'],
                    data.universities.map((u) => [u.country, u.university, u.student_count, u.paid_sessions]),
                  )
                }>
                <Download size={14} /> {s.exportCsv}
              </button>
            }>
            {data.universities.length === 0 ? <Empty>{s.nothing}</Empty> : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{s.country}</th>
                      <th>{s.university}</th>
                      <th className="num">{s.studentsCol}</th>
                      <th className="num">{s.paidSessionsCol}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.universities.map((u, i) => (
                      <tr key={i}>
                        <td dir="auto">{u.country}</td>
                        <td dir="auto"><b>{u.university}</b></td>
                        <td className="num"><b>{u.student_count}</b></td>
                        <td className="num">{u.paid_sessions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title={s.examLoadTitle}
            action={
              <button
                type="button"
                className="btn sm"
                onClick={() =>
                  downloadCsv(
                    'upcoming_exam_load.csv',
                    ['Week Start', 'Total Exams', 'Midterms', 'Finals', 'Quizzes', 'Students Affected'],
                    data.exam_weeks.map((w) => [w.week_start, w.total_exams, w.midterms, w.finals, w.quizzes, w.students_affected]),
                  )
                }>
                <Download size={14} /> {s.exportCsv}
              </button>
            }>
            {data.exam_weeks.length === 0 ? <Empty>{s.nothing}</Empty> : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>{s.weekOfCol}</th>
                      <th className="num">{s.upcomingExamsCol}</th>
                      <th className="num">{s.midtermsCol}</th>
                      <th className="num">{s.finalsCol}</th>
                      <th className="num">{s.quizzesCol}</th>
                      <th className="num">{s.studentsCol}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.exam_weeks.map((w) => (
                      <tr key={w.week_start}>
                        <td dir="ltr"><b>{w.week_start}</b></td>
                        <td className="num"><b>{w.total_exams}</b></td>
                        <td className="num">{w.midterms}</td>
                        <td className="num">{w.finals}</td>
                        <td className="num">{w.quizzes}</td>
                        <td className="num">{w.students_affected}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {!loading && tab === 'tiers' && data && (
        <>
          <div className="toolbar" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div className="seg" style={{ marginInlineStart: 0 }}>
              <button type="button" className={tierFilter === 'all' ? 'on' : ''} onClick={() => setTierFilter('all')}>{s.all} ({students.length})</button>
              <button type="button" className={tierFilter === 'loyal' ? 'on' : ''} onClick={() => setTierFilter('loyal')}>{s.tierLoyal} ({loyalCount})</button>
              <button type="button" className={tierFilter === 'active' ? 'on' : ''} onClick={() => setTierFilter('active')}>{s.tierActive} ({activeCount})</button>
              <button type="button" className={tierFilter === 'new' ? 'on' : ''} onClick={() => setTierFilter('new')}>{s.tierNew} ({newCount})</button>
              <button type="button" className={tierFilter === 'churn' ? 'on' : ''} onClick={() => setTierFilter('churn')}>
                <AlertTriangle size={14} /> {s.churnRiskBadge} ({churnCount})
              </button>
            </div>
            <button
              type="button"
              className="btn sm"
              onClick={() =>
                downloadCsv(
                  `audience_${tierFilter}.csv`,
                  ['Name', 'Email', 'Phone', 'University', 'Country', 'Tier', 'Paid Sessions', 'Total Value EGP', 'Next Exam', 'Churn Risk'],
                  filteredStudents
                    .filter((st) => !st.analytics_opt_out)
                    .map((st) => [
                      st.full_name,
                      st.email,
                      st.phone,
                      st.university,
                      st.country,
                      st.value_tier,
                      st.paid_sessions,
                      st.total_value_aed,
                      st.next_exam_date,
                      st.churn_risk ? 'YES' : 'NO',
                    ]),
                )
              }>
              <Download size={14} /> {s.exportCsv}
            </button>
          </div>

          <div className="table-wrap">
            {filteredStudents.length === 0 ? <Empty>{s.nothing}</Empty> : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{s.name}</th>
                    <th>{s.status}</th>
                    <th className="num">{s.paidSessionsCol}</th>
                    <th className="num">{s.totalValueCol}</th>
                    <th>{s.lastActiveCol}</th>
                    <th>{s.nextExamCol}</th>
                    <th className="num">{s.freeCreditsCol}</th>
                    <th>{s.contact}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStudents.map((st) => {
                    const wa = st.phone?.replace(/\D/g, '').replace(/^00/, '')
                    const tierText = st.value_tier === 'loyal' ? s.tierLoyal : st.value_tier === 'active' ? s.tierActive : s.tierNew
                    return (
                      <tr key={st.id} onClick={() => navigate(`/admin/students?open=${st.id}`)} style={{ cursor: 'pointer' }}>
                        <td>
                          <b dir="auto">{st.full_name || '—'}</b>
                          <div><small className="muted">{[st.university, st.country].filter(Boolean).join(' · ') || st.email}</small></div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <Pill value={st.value_tier === 'loyal' ? 'paid' : st.value_tier === 'active' ? 'scheduled' : 'new'} label={tierText} />
                            {st.churn_risk && <Pill value="needs_review" label={`⚠️ ${s.churnRiskBadge}`} />}
                          </div>
                        </td>
                        <td className="num"><b>{st.paid_sessions}</b></td>
                        <td className="num"><b>{st.total_value_aed} AED</b></td>
                        <td className="muted">{fmtDate(st.last_active_at)}</td>
                        <td dir="ltr">{st.next_exam_date ?? '—'}</td>
                        <td className="num">{st.free_session_credits ?? 0}</td>
                        <td>
                          {wa ? (
                            <ExternalLink className="btn sm" href={`https://wa.me/${wa}`} onClick={(e) => e.stopPropagation()}>
                              <MessageCircle size={14} /> WhatsApp
                            </ExternalLink>
                          ) : '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {!loading && tab === 'insights' && data && (
        <Panel title={s.tabContentInsights}>
          {data.content_insights.length === 0 ? <Empty>{s.nothing}</Empty> : (
            <ul className="rows">
              {data.content_insights.map((ci, idx) => {
                const hook = lang === 'ar'
                  ? `«أكتر خطأ بيقع فيه طلاب ${ci.university} في ${ci.course_tag} (${ci.topic_title}) وإزاي تضمن الـ A في 60 ثانية»`
                  : `“The #1 mistake ${ci.university} students make in ${ci.course_tag} (${ci.topic_title}) — and how to ace it in 60 seconds”`
                return (
                  <li key={idx} style={{ alignItems: 'flex-start' }}>
                    <Flame size={18} className="blue" style={{ marginTop: 4 }} />
                    <div className="grow">
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <b>#{idx + 1} · {ci.course_tag} — {ci.topic_title}</b>
                        <Pill value="scheduled" label={ci.university} />
                        <Pill value="paid" label={`${ci.request_count} ${s.requests30dCol}`} />
                      </div>
                      <p style={{ marginTop: 6 }} dir="auto">
                        <small className="muted">{s.reelHookLabel}: </small>
                        <b>{hook}</b>
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
      )}
    </>
  )
}
