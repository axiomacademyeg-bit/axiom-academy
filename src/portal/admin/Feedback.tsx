// Class and tutor feedback from students (migration 140), admin only: response rate, averages, the tutor ranking
// (feedback/ranking.ts: student rating + book-again + reliability → 0–100 and a tier), a breakdown per tutor,
// what students praise or flag per aspect, and every answer with its comments. Every number at the top opens the
// students behind it (lowest scores first); a row opens the student, the class ref opens the class. An admin marks an answer handled with
// a note; any later change by the student re-opens it. Test classes are left out.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Download, RotateCcw, Star, ThumbsDown, ThumbsUp, X } from 'lucide-react'
import { Link as A, navigate } from '../../lib/router'
import { supabase } from '../../lib/supabase'
import type { FeedbackAspect, SessionFeedbackLink, SessionRating } from '../../lib/database.types'
import { DAY, useCrm, useS } from './data'
import { Avatar, Chips, Empty, Kpi, PageHeader, Panel } from './ui'
import { ASPECTS, FB } from '../feedback/shared'
import { MIN_CLASSES, rankTutors, type RankSession, type Tier, type TutorRank } from '../feedback/ranking'

type Link = Pick<SessionFeedbackLink, 'session_id' | 'student_id' | 'created_at' | 'opened_at'>
const PERIODS = ['30', '90', 'all'] as const
type Period = (typeof PERIODS)[number]
const VIEWS = ['attention', 'comments', 'handled'] as const
type View = (typeof VIEWS)[number]
// Drill-down: click a number to see the answers / students behind it (same idea as the Overview page).
type DrillKind = 'answers' | 'response' | 'class' | 'tutor' | 'again'
type Drill = { kind: DrillKind; sub: string } | null
const STARS = ['1', '2', '3', '4', '5'] as const
const ASK = ['notOpened', 'opened', 'answered'] as const
type Ask = (typeof ASK)[number]
const AGAIN = ['no', 'maybe', 'yes'] as const

const T = {
  en: {
    title: 'Feedback', sub: 'What students say about each class and tutor', export: 'Export CSV',
    period: { '30': 'Last 30 days', '90': 'Last 90 days', all: 'All time' } as Record<Period, string>,
    view: { attention: 'Needs attention', comments: 'With comments', handled: 'Handled' } as Record<View, string>,
    allTutors: 'All tutors', answers: 'Answers', response: 'Response rate', responseHint: (a: number, b: number) => `${a} of ${b} asked`,
    classAvg: 'Class rating', tutorAvg: 'Tutor rating', again: 'Would book again', againHint: (n: number) => `of ${n} who answered`,
    open: 'Needs attention', openHint: 'not handled yet',
    tutors: 'Tutors', tutor: 'Tutor', n: 'Answers', strong: 'Strong at', weak: 'To improve', low: 'Weak',
    aspects: 'What students noticed', aspectsHint: 'Times each point was marked good or needs work',
    feed: 'Answers', none: 'No feedback in this period yet.', more: 'Show more',
    aboutClass: 'About the class', aboutTutor: 'About the tutor', againQ: 'Book again',
    note: 'Note (what you did about it)', handle: 'Mark handled', reopen: 'Re-open', handledBy: (who: string, when: string) => `Handled by ${who} · ${when}`,
    via: { portal: 'Portal', whatsapp: 'WhatsApp', link: 'Survey link' }, classShort: 'Class', tutorShort: 'Tutor',
    ranking: 'Tutor ranking', how: 'Score out of 100: student rating 50%, would book again 15%, reliability 35%',
    score: 'Score', classes: 'Classes', late: 'Late', missed: 'Missed / dropped', rankOf: (r: number, n: number) => `#${r} of ${n}`,
    tier: { top: 'Excellent', good: 'Good', watch: 'Watch', weak: 'Weak', new: 'New' } as Record<Tier, string>,
    newHint: `Fewer than ${MIN_CLASSES} classes in this period, not ranked yet`,
    partRating: 'Student rating', partRebook: 'Would book again', partRel: 'Reliability',
    facts: (x: TutorRank) => `${x.taught} classes · ${x.late} late (over 5 min) · ${x.missed} missed · ${x.dropped} handed to a substitute · ${x.left} left mid-class`,
    ratingFacts: (x: TutorRank) => (x.ratings ? `${one(x.rating)} ★ from ${x.ratings} answers` : 'No answers yet'),
    rebookFacts: (x: TutorRank) => (x.rebook == null ? 'Not answered yet' : `${Math.round(x.rebook * 100)}% said yes`),
    clickHint: 'Click any number to see the students behind it', close: 'Close', noRows: 'Nobody here.',
    drill: { answers: 'All answers', response: 'Who was asked', class: 'Class ratings', tutor: 'Tutor ratings', again: 'Would book again' } as Record<DrillKind, string>,
    student: 'Student', klass: 'Class', when: 'Date', sent: 'Asked on', status: 'Status',
    ask: { notOpened: 'Did not open', opened: 'Opened, no answer', answered: 'Answered' } as Record<Ask, string>,
    filterTutor: 'Show only this tutor',
  },
  ar: {
    title: 'التقييمات', sub: 'رأي الطلبة في كل حصة وكل مدرّس', export: 'تحميل CSV',
    period: { '30': 'آخر 30 يوم', '90': 'آخر 90 يوم', all: 'كل الوقت' } as Record<Period, string>,
    view: { attention: 'محتاج متابعة', comments: 'فيه تعليق', handled: 'اتعامل معاه' } as Record<View, string>,
    allTutors: 'كل المدرّسين', answers: 'التقييمات', response: 'نسبة الرد', responseHint: (a: number, b: number) => `${a} من ${b} اتسألوا`,
    classAvg: 'تقييم الحصص', tutorAvg: 'تقييم المدرّسين', again: 'هيحجزوا تاني', againHint: (n: number) => `من ${n} جاوبوا`,
    open: 'محتاج متابعة', openHint: 'لسه ما اتعاملش معاه',
    tutors: 'المدرّسين', tutor: 'المدرّس', n: 'تقييم', strong: 'شاطر في', weak: 'محتاج يتحسن في', low: 'ضعيف',
    aspects: 'الطلبة لاحظوا إيه', aspectsHint: 'عدد المرات اللي كل نقطة اتعلّم عليها كويس أو محتاجة تتحسن',
    feed: 'كل التقييمات', none: 'مفيش تقييمات في الفترة دي لسه.', more: 'اعرض أكتر',
    aboutClass: 'عن الحصة', aboutTutor: 'عن المدرّس', againQ: 'يحجز تاني',
    note: 'ملاحظة (عملت إيه في الموضوع)', handle: 'اتعامل معاه', reopen: 'افتحه تاني', handledBy: (who: string, when: string) => `اتعامل معاه ${who} · ${when}`,
    via: { portal: 'المنصة', whatsapp: 'واتساب', link: 'لينك التقييم' }, classShort: 'الحصة', tutorShort: 'المدرّس',
    ranking: 'ترتيب المدرّسين', how: 'الدرجة من 100: تقييم الطلبة 50%، هيحجزوا تاني 15%، الالتزام 35%',
    score: 'الدرجة', classes: 'الحصص', late: 'تأخير', missed: 'غياب / سابها', rankOf: (r: number, n: number) => `رقم ${r} من ${n}`,
    tier: { top: 'ممتاز', good: 'كويس', watch: 'محتاج متابعة', weak: 'ضعيف', new: 'جديد' } as Record<Tier, string>,
    newHint: `أقل من ${MIN_CLASSES} حصص في الفترة دي، لسه ما اترتّبش`,
    partRating: 'تقييم الطلبة', partRebook: 'هيحجزوا معاه تاني', partRel: 'الالتزام',
    facts: (x: TutorRank) => `${x.taught} حصة · ${x.late} تأخير (أكتر من 5 دقايق) · ${x.missed} غياب · ${x.dropped} سابها لبديل · ${x.left} خرج في نص الحصة`,
    ratingFacts: (x: TutorRank) => (x.ratings ? `${one(x.rating)} ★ من ${x.ratings} تقييم` : 'لسه مفيش تقييمات'),
    rebookFacts: (x: TutorRank) => (x.rebook == null ? 'لسه محدش جاوب' : `${Math.round(x.rebook * 100)}% قالوا أيوه`),
    clickHint: 'دوس على أي رقم تشوف الطلبة اللي وراه', close: 'اقفل', noRows: 'مفيش حد هنا.',
    drill: { answers: 'كل التقييمات', response: 'مين اتسأل', class: 'تقييمات الحصص', tutor: 'تقييمات المدرّسين', again: 'هيحجزوا تاني' } as Record<DrillKind, string>,
    student: 'الطالب', klass: 'الحصة', when: 'التاريخ', sent: 'اتسأل يوم', status: 'الحالة',
    ask: { notOpened: 'ما فتحش اللينك', opened: 'فتح وما جاوبش', answered: 'جاوب' } as Record<Ask, string>,
    filterTutor: 'اعرض المدرّس ده بس',
  },
}

const needsAttention = (r: SessionRating) => r.stars <= 2 || (r.tutor_stars ?? 5) <= 2 || r.again === 'no'
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const one = (v: number | null) => (v == null ? '—' : v.toFixed(1))
const key = (x: { session_id: string; student_id: string }) => `${x.session_id}|${x.student_id}`

function topAspects(counts: Map<FeedbackAspect, number>, label: Record<FeedbackAspect, string>) {
  return [...counts.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => `${label[k]} (${n})`).join('، ') || '—'
}

export default function Feedback() {
  const { lang, fmtDate } = useS()
  const L = lang === 'ar' ? 'ar' : 'en'
  const t = T[L], f = FB[L]
  const { data } = useCrm()
  const [rows, setRows] = useState<SessionRating[]>([])
  const [links, setLinks] = useState<Link[]>([])
  const [incidents, setIncidents] = useState<{ session_id: string; kind: string }[]>([])
  const [period, setPeriod] = useState<Period>('90')
  const [view, setView] = useState<View | 'all'>('all')
  const [tutor, setTutor] = useState(() => new URLSearchParams(window.location.search).get('tutor') ?? '')  // deep link from the Team page
  const [limit, setLimit] = useState(40)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [drill, setDrill] = useState<Drill>(null)
  const [drillLimit, setDrillLimit] = useState(60)
  const feedRef = useRef<HTMLDivElement>(null)
  const pick = (kind: DrillKind) => { setDrillLimit(60); setDrill((d) => (d?.kind === kind ? null : { kind, sub: 'all' })) }

  const load = useCallback(async () => {
    const [r, l, i] = await Promise.all([
      supabase.from('session_ratings').select('*').order('updated_at', { ascending: false }).limit(3000),
      supabase.from('session_feedback_links').select('session_id, student_id, created_at, opened_at').order('created_at', { ascending: false }).limit(5000),
      supabase.from('session_incidents').select('session_id, kind').eq('kind', 'tutor_gone').limit(5000),
    ])
    setRows(r.data ?? []); setLinks(l.data ?? []); setIncidents((i.data ?? []) as { session_id: string; kind: string }[])
  }, [])
  useEffect(() => {
    let live = true
    const tick = () => { if (live) void load() }
    tick(); const id = setInterval(tick, 60000)
    return () => { live = false; clearInterval(id) }
  }, [load])

  const sessions = useMemo(() => new Map(data.sessions.map((x) => [x.id, x])), [data.sessions])
  const names = useMemo(() => new Map(data.profiles.map((p) => [p.id, p.full_name || p.email || '—'])), [data.profiles])
  const contacts = useMemo(() => new Map(data.profiles.map((p) => [p.id, p.phone ?? p.email ?? ''])), [data.profiles])
  const subjects = useMemo(() => new Map(data.subjects.map((x) => [x.id, x.title])), [data.subjects])
  const tutorOf = useCallback((sessionId: string) => sessions.get(sessionId)?.tutor_id ?? '', [sessions])

  const [now] = useState(() => Date.now())
  const since = period === 'all' ? 0 : now - Number(period) * DAY
  const real = useCallback((sessionId: string) => !sessions.get(sessionId)?.is_test, [sessions])
  const inPeriod = useMemo(() => rows.filter((r) => real(r.session_id) && new Date(r.created_at).getTime() >= since), [rows, real, since])
  const scoped = useMemo(() => (tutor ? inPeriod.filter((r) => tutorOf(r.session_id) === tutor) : inPeriod), [inPeriod, tutor, tutorOf])

  const asked = useMemo(() => links.filter((l) => real(l.session_id) && new Date(l.created_at).getTime() >= since && (!tutor || tutorOf(l.session_id) === tutor)), [links, real, since, tutor, tutorOf])
  const answeredKeys = useMemo(() => new Set(rows.map(key)), [rows])
  const answered = asked.filter((l) => answeredKeys.has(key(l))).length
  const againAnswers = scoped.filter((r) => r.again)
  const againYes = againAnswers.filter((r) => r.again === 'yes').length
  const openCount = scoped.filter((r) => needsAttention(r) && !r.reviewed_at).length

  // Drill-down lists. Lowest scores first so problems sit at the top.
  const askStatus = useCallback((l: Link): Ask => (answeredKeys.has(key(l)) ? 'answered' : l.opened_at ? 'opened' : 'notOpened'), [answeredKeys])
  const drillCounts = useMemo(() => {
    const c: Record<string, number> = {}
    const inc = (k: string) => { c[k] = (c[k] ?? 0) + 1 }
    if (drill?.kind === 'class') for (const r of scoped) inc(String(r.stars))
    else if (drill?.kind === 'tutor') for (const r of scoped) { if (r.tutor_stars != null) inc(String(r.tutor_stars)) }
    else if (drill?.kind === 'again') for (const r of scoped) { if (r.again) inc(r.again) }
    else if (drill?.kind === 'response') for (const l of asked) inc(askStatus(l))
    return c
  }, [drill, scoped, asked, askStatus])
  const drillRows = useMemo(() => {
    if (!drill || drill.kind === 'response') return []
    const sub = drill.sub
    if (drill.kind === 'answers') return scoped
    if (drill.kind === 'class') return scoped.filter((r) => sub === 'all' || r.stars === Number(sub)).sort((a, b) => a.stars - b.stars)
    if (drill.kind === 'tutor') return scoped.filter((r) => r.tutor_stars != null && (sub === 'all' || r.tutor_stars === Number(sub))).sort((a, b) => (a.tutor_stars ?? 0) - (b.tutor_stars ?? 0))
    const order = { no: 0, maybe: 1, yes: 2 }
    return scoped.filter((r) => r.again && (sub === 'all' || r.again === sub)).sort((a, b) => order[a.again ?? 'yes'] - order[b.again ?? 'yes'])
  }, [drill, scoped])
  const askRows = useMemo(() => (drill?.kind !== 'response' ? [] : asked.map((l) => ({ ...l, st: askStatus(l) }))
    .filter((l) => drill.sub === 'all' || l.st === drill.sub).sort((a, b) => ASK.indexOf(a.st) - ASK.indexOf(b.st))), [drill, asked, askStatus])
  const setSub = (sub: string) => { setDrillLimit(60); setDrill((d) => (d ? { ...d, sub } : d)) }
  const classCell = (sessionId: string) => {
    const x = sessions.get(sessionId)
    const label = [x?.ref ? `S-${x.ref}` : '', x?.subject_id ? subjects.get(x.subject_id) ?? '' : ''].filter(Boolean).join(' · ') || '—'
    return <A href={`/admin/sessions?open=${sessionId}`} onClick={(e) => e.stopPropagation()} dir="auto">{label}</A>
  }
  const tutorCell = (sessionId: string) => {
    const id = tutorOf(sessionId)
    if (!id) return '—'
    return <button type="button" className="fbx-lnk" dir="auto" title={t.filterTutor} onClick={(e) => { e.stopPropagation(); setTutor(id) }}>{names.get(id) ?? '—'}</button>
  }
  const person = (id: string, note?: string | null) => (
    <div className="cell-person"><Avatar name={names.get(id) ?? '?'} /><div><b dir="auto">{names.get(id) ?? '—'}</b>{note ? <small className="fbx-dc" dir="auto">{note}</small> : <small dir="ltr">{contacts.get(id) ?? ''}</small>}</div></div>
  )

  // Ranking over the period: every tutor with a class (finished, missed or dropped) in it.
  const ranks = useMemo(() => rankTutors(data.sessions as unknown as RankSession[], rows, incidents, since), [data.sessions, rows, incidents, since])
  const rankedCount = ranks.filter((x) => x.rank != null).length
  const picked = ranks.find((x) => x.tutor_id === tutor) ?? null
  // What students praised / flagged per tutor (for the ranking table).
  const aspectsOf = useMemo(() => {
    const m = new Map<string, { good: Map<FeedbackAspect, number>; bad: Map<FeedbackAspect, number> }>()
    for (const r of inPeriod) {
      const id = tutorOf(r.session_id)
      if (!id) continue
      const a = m.get(id) ?? { good: new Map<FeedbackAspect, number>(), bad: new Map<FeedbackAspect, number>() }
      for (const k of r.good) a.good.set(k, (a.good.get(k) ?? 0) + 1)
      for (const k of r.improve) a.bad.set(k, (a.bad.get(k) ?? 0) + 1)
      m.set(id, a)
    }
    return m
  }, [inPeriod, tutorOf])

  const aspectCounts = useMemo(() => ASPECTS.map((k) => ({
    k, good: scoped.filter((r) => r.good.includes(k)).length, bad: scoped.filter((r) => r.improve.includes(k)).length,
  })), [scoped])
  const aspectMax = Math.max(1, ...aspectCounts.map((a) => a.good + a.bad))

  const viewCounts = useMemo(() => ({
    attention: scoped.filter((r) => needsAttention(r) && !r.reviewed_at).length,
    comments: scoped.filter((r) => r.comment || r.tutor_comment).length,
    handled: scoped.filter((r) => r.reviewed_at).length,
  }), [scoped])
  const feed = useMemo(() => scoped.filter((r) => view === 'all' ? true
    : view === 'attention' ? needsAttention(r) && !r.reviewed_at
      : view === 'comments' ? Boolean(r.comment || r.tutor_comment) : Boolean(r.reviewed_at)), [scoped, view])

  const review = async (r: SessionRating, done: boolean) => {
    const k = key(r)
    setBusy(k)
    const { error } = await supabase.rpc('feedback_review', { p_session: r.session_id, p_student: r.student_id, p_note: notes[k] ?? r.admin_note ?? null, p_done: done })
    setBusy(null)
    if (!error) await load()
  }

  const exportCsv = () => {
    const head = ['date', 'class_ref', 'subject', 'student', 'tutor', 'class_stars', 'tutor_stars', 'book_again', 'good', 'needs_work', 'about_class', 'about_tutor', 'source', 'handled', 'admin_note']
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = feed.map((r) => {
      const x = sessions.get(r.session_id)
      return [r.created_at.slice(0, 16).replace('T', ' '), x?.ref ?? '', x?.subject_id ? subjects.get(x.subject_id) ?? '' : '', names.get(r.student_id) ?? '', names.get(tutorOf(r.session_id)) ?? '',
        r.stars, r.tutor_stars ?? '', r.again ?? '', r.good.map((k) => FB.en.aspect[k]).join('; '), r.improve.map((k) => FB.en.aspect[k]).join('; '),
        r.comment ?? '', r.tutor_comment ?? '', r.source, r.reviewed_at ? 'yes' : 'no', r.admin_note ?? ''].map(cell).join(',')
    })
    const blob = new Blob(['\ufeff' + [head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `axiom-feedback-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const tutorsWithFeedback = ranks.map((x) => ({ id: x.tutor_id, name: names.get(x.tutor_id) ?? '—' })).sort((a, b) => a.name.localeCompare(b.name))

  return (
    <>
      <PageHeader title={t.title} subtitle={t.sub} actions={<button className="btn" onClick={exportCsv} disabled={feed.length === 0}><Download size={15} /> {t.export}</button>} />
      <div className="toolbar fbx-toolbar">
        <div className="chips" role="tablist">
          {PERIODS.map((p) => <button key={p} role="tab" aria-selected={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>{t.period[p]}</button>)}
        </div>
        <select value={tutor} onChange={(e) => setTutor(e.target.value)} aria-label={t.tutor}>
          <option value="">{t.allTutors}</option>
          {tutorsWithFeedback.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>

      <div className="kpis">
        <Kpi label={t.answers} value={scoped.length} onClick={() => pick('answers')} active={drill?.kind === 'answers'} />
        <Kpi label={t.response} value={asked.length ? `${Math.round((answered / asked.length) * 100)}%` : '—'} hint={asked.length ? t.responseHint(answered, asked.length) : undefined} onClick={() => pick('response')} active={drill?.kind === 'response'} />
        <Kpi label={t.classAvg} value={<span className="fbx-kv"><Star size={18} fill="currentColor" aria-hidden />{one(avg(scoped.map((r) => r.stars)))}</span>} onClick={() => pick('class')} active={drill?.kind === 'class'} />
        <Kpi label={t.tutorAvg} value={<span className="fbx-kv"><Star size={18} fill="currentColor" aria-hidden />{one(avg(scoped.flatMap((r) => (r.tutor_stars != null ? [r.tutor_stars] : []))))}</span>} onClick={() => pick('tutor')} active={drill?.kind === 'tutor'} />
        <Kpi label={t.again} value={againAnswers.length ? `${Math.round((againYes / againAnswers.length) * 100)}%` : '—'} hint={againAnswers.length ? t.againHint(againAnswers.length) : undefined} onClick={() => pick('again')} active={drill?.kind === 'again'} />
        <Kpi label={t.open} value={<span className={openCount ? 'fbx-warn' : ''}>{openCount}</span>} hint={t.openHint} active={view === 'attention'}
          onClick={() => { setDrill(null); setView('attention'); setLimit(40); feedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }} />
      </div>
      <p className="ax-clickhint muted">{t.clickHint}</p>

      {drill && (
        <Panel title={<>{t.drill[drill.kind]}{tutor ? ` · ${names.get(tutor) ?? ''}` : ''} <span className="ax-drill-n" dir="ltr">{drill.kind === 'response' ? askRows.length : drillRows.length}</span></>}
          action={<button type="button" className="icon" onClick={() => setDrill(null)} aria-label={t.close} title={t.close}><X size={16} /></button>} flush>
          <div className="ax-drill">
            {drill.kind !== 'answers' && (
              <div className="fbx-drill-sub">
                {drill.kind === 'response' && <Chips value={drill.sub as Ask} options={ASK} counts={drillCounts} label={(v) => t.ask[v]} onChange={setSub} />}
                {(drill.kind === 'class' || drill.kind === 'tutor') && <Chips value={drill.sub as (typeof STARS)[number]} options={STARS} counts={drillCounts} label={(v) => `${v} ★`} onChange={setSub} />}
                {drill.kind === 'again' && <Chips value={drill.sub as (typeof AGAIN)[number]} options={AGAIN} counts={drillCounts} label={(v) => f.again[v]} onChange={setSub} />}
              </div>
            )}
            {(drill.kind === 'response' ? askRows.length : drillRows.length) === 0 ? <Empty>{t.noRows}</Empty> : (
              <div className="table-wrap">
                <table className="tbl">
                  {drill.kind === 'response' ? <>
                    <thead><tr><th>{t.student}</th><th className="hide-sm">{t.tutor}</th><th className="hide-sm">{t.klass}</th><th className="hide-sm">{t.sent}</th><th>{t.status}</th></tr></thead>
                    <tbody>{askRows.slice(0, drillLimit).map((l) => (
                      <tr key={key(l)} onClick={() => navigate(`/admin/students?open=${l.student_id}`)} style={{ cursor: 'pointer' }}>
                        <td>{person(l.student_id)}</td>
                        <td className="hide-sm">{tutorCell(l.session_id)}</td>
                        <td className="hide-sm">{classCell(l.session_id)}</td>
                        <td className="hide-sm">{fmtDate(l.created_at)}</td>
                        <td><span className={`pill pill-${l.st === 'answered' ? 'green' : l.st === 'opened' ? 'amber' : 'grey'}`}><i />{t.ask[l.st]}</span></td>
                      </tr>))}</tbody>
                  </> : <>
                    <thead><tr><th>{t.student}</th><th className="hide-sm">{t.tutor}</th><th className="hide-md">{t.klass}</th><th>{t.classShort} ★</th><th>{t.tutorShort} ★</th><th className="hide-sm">{t.againQ}</th><th className="hide-md">{t.when}</th></tr></thead>
                    <tbody>{drillRows.slice(0, drillLimit).map((r) => (
                      <tr key={key(r)} onClick={() => navigate(`/admin/students?open=${r.student_id}`)} style={{ cursor: 'pointer' }}>
                        <td>{person(r.student_id, r.comment || r.tutor_comment)}</td>
                        <td className="hide-sm">{tutorCell(r.session_id)}</td>
                        <td className="hide-md">{classCell(r.session_id)}</td>
                        <td dir="ltr"><span className={r.stars <= 2 ? 'fbx-warn' : ''}>{r.stars}</span></td>
                        <td dir="ltr">{r.tutor_stars == null ? '—' : <span className={r.tutor_stars <= 2 ? 'fbx-warn' : ''}>{r.tutor_stars}</span>}</td>
                        <td className="hide-sm">{r.again ? <span className={`fbx-again ${r.again}`}>{f.again[r.again]}</span> : '—'}</td>
                        <td className="hide-md">{fmtDate(r.updated_at)}</td>
                      </tr>))}</tbody>
                  </>}
                </table>
              </div>
            )}
            {(drill.kind === 'response' ? askRows.length : drillRows.length) > drillLimit && <button className="btn ghost fbx-more" onClick={() => setDrillLimit((n) => n + 60)}>{t.more} ({(drill.kind === 'response' ? askRows.length : drillRows.length) - drillLimit})</button>}
          </div>
        </Panel>
      )}

      {ranks.length > 0 && !tutor && (
        <Panel title={t.ranking} action={<small className="muted">{t.how}</small>} flush>
          <div className="table-wrap">
            <table className="tbl fbx-rank">
              <thead><tr><th>#</th><th>{t.tutor}</th><th>{t.score}</th><th>★</th><th className="hide-sm">{t.again}</th><th className="hide-sm">{t.classes}</th><th className="hide-sm">{t.late}</th><th className="hide-sm">{t.missed}</th><th className="hide-md">{t.strong}</th><th className="hide-md">{t.weak}</th></tr></thead>
              <tbody>
                {ranks.map((x) => {
                  const asp = aspectsOf.get(x.tutor_id)
                  return (
                    <tr key={x.tutor_id} onClick={() => setTutor(x.tutor_id)} style={{ cursor: 'pointer' }} className={x.tier === 'new' ? 'fbx-new' : ''} title={x.tier === 'new' ? t.newHint : undefined}>
                      <td className="fbx-pos" dir="ltr">{x.rank ?? '—'}</td>
                      <td><b dir="auto">{names.get(x.tutor_id) ?? '—'}</b></td>
                      <td><span className="fbx-sc"><span className={`fbx-meter t-${x.tier}`} aria-hidden><i style={{ width: `${x.score}%` }} /></span><b dir="ltr">{x.score}</b><span className={`fbx-tier t-${x.tier}`}>{t.tier[x.tier]}</span></span></td>
                      <td dir="ltr">{x.ratings ? `${one(x.rating)} (${x.ratings})` : '—'}</td>
                      <td className="hide-sm" dir="ltr">{x.rebook == null ? '—' : `${Math.round(x.rebook * 100)}%`}</td>
                      <td className="hide-sm" dir="ltr">{x.taught}</td>
                      <td className="hide-sm" dir="ltr">{x.late ? <span className="fbx-warn">{x.late}</span> : 0}</td>
                      <td className="hide-sm" dir="ltr">{x.missed + x.dropped ? <span className="fbx-warn">{x.missed} / {x.dropped}</span> : '0 / 0'}</td>
                      <td className="hide-md fbx-good-t">{asp ? topAspects(asp.good, f.aspect) : '—'}</td>
                      <td className="hide-md fbx-bad-t">{asp ? topAspects(asp.bad, f.aspect) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {picked && (
        <Panel title={<>{names.get(picked.tutor_id) ?? '—'}{picked.rank != null ? ` · ${t.rankOf(picked.rank, rankedCount)}` : ''}</>} action={<button className="btn ghost" onClick={() => setTutor('')}>{t.allTutors}</button>}>
          <div className="fbx-profile">
            <div className="fbx-big">
              <b dir="ltr">{picked.score}</b><small>/ 100</small>
              <span className={`fbx-tier t-${picked.tier}`}>{t.tier[picked.tier]}</span>
              {picked.tier === 'new' && <small className="muted">{t.newHint}</small>}
            </div>
            <ul className="fbx-parts">
              {([[t.partRating, picked.parts.rating, '50%', t.ratingFacts(picked)], [t.partRebook, picked.parts.rebook, '15%', t.rebookFacts(picked)], [t.partRel, picked.parts.reliability, '35%', t.facts(picked)]] as const).map(([label, v, w, facts]) => (
                <li key={label}>
                  <span className="fbx-pl">{label} <small className="muted">{w}</small></span>
                  <span className="fbx-meter t-part" aria-hidden><i style={{ width: `${Math.round(v * 100)}%` }} /></span>
                  <b dir="ltr">{Math.round(v * 100)}</b>
                  <small className="muted fbx-pf">{facts}</small>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}

      {scoped.some((r) => r.good.length || r.improve.length) && (
        <Panel title={<>{t.aspects}{tutor ? ` · ${names.get(tutor) ?? ''}` : ''}</>} action={<small className="muted">{t.aspectsHint}</small>}>
          <ul className="fbx-aspects">
            {aspectCounts.map((a) => (
              <li key={a.k}>
                <span className="fbx-al">{f.aspect[a.k]}</span>
                <span className="fbx-bar" aria-hidden>
                  <i className="g" style={{ width: `${(a.good / aspectMax) * 100}%` }} />
                  <i className="b" style={{ width: `${(a.bad / aspectMax) * 100}%` }} />
                </span>
                <span className="fbx-nums" dir="ltr"><ThumbsUp size={13} aria-label={f.good} /> {a.good} <ThumbsDown size={13} aria-label={f.improve} /> {a.bad}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div ref={feedRef} className="fbx-anchor">
      <Panel title={t.feed} action={tutor ? <button className="btn ghost" onClick={() => setTutor('')}>{t.allTutors}</button> : undefined}>
        <div className="fbx-views">
          <Chips value={view} options={VIEWS} counts={viewCounts} label={(v) => t.view[v]} onChange={(v) => { setView(v); setLimit(40) }} />
        </div>
        {feed.length === 0 ? <Empty>{t.none}</Empty> : (
          <ul className="fbx-feed">
            {feed.slice(0, limit).map((r) => {
              const x = sessions.get(r.session_id), k = key(r), warn = needsAttention(r)
              return (
                <li key={k} className={`fbx-item ${warn && !r.reviewed_at ? 'warn' : ''} ${r.reviewed_at ? 'done' : ''}`}>
                  <div className="fbx-head">
                    <span className={`fbx-score ${r.stars <= 2 ? 'low' : ''}`} title={t.classShort}><Star size={13} fill="currentColor" aria-hidden /> {r.stars}<small>{t.classShort}</small></span>
                    {r.tutor_stars != null && <span className={`fbx-score ${r.tutor_stars <= 2 ? 'low' : ''}`} title={t.tutorShort}><Star size={13} fill="currentColor" aria-hidden /> {r.tutor_stars}<small>{t.tutorShort}</small></span>}
                    {r.again && <span className={`fbx-again ${r.again}`}>{t.againQ}: {f.again[r.again]}</span>}
                    <span className="fbx-who" dir="auto"><b>{names.get(r.student_id) ?? '—'}</b> · {names.get(tutorOf(r.session_id)) ?? '—'}{x?.subject_id && subjects.get(x.subject_id) ? ` · ${subjects.get(x.subject_id)}` : ''}</span>
                    <small className="muted fbx-when">{fmtDate(r.updated_at)} · {t.via[r.source]}{x?.ref ? ` · #${x.ref}` : ''}</small>
                  </div>
                  {(r.good.length > 0 || r.improve.length > 0) && (
                    <div className="fbx-tags">
                      {r.good.map((a) => <span key={a} className="fbx-tag g"><ThumbsUp size={12} aria-hidden /> {f.aspect[a]}</span>)}
                      {r.improve.map((a) => <span key={a} className="fbx-tag b"><ThumbsDown size={12} aria-hidden /> {f.aspect[a]}</span>)}
                    </div>
                  )}
                  {r.comment && <blockquote dir="auto"><small>{t.aboutClass}</small>{r.comment}</blockquote>}
                  {r.tutor_comment && <blockquote dir="auto"><small>{t.aboutTutor}</small>{r.tutor_comment}</blockquote>}
                  <div className="fbx-review">
                    {r.reviewed_at ? (
                      <>
                        <span className="fbx-handled"><CheckCircle2 size={15} aria-hidden /> {t.handledBy(names.get(r.reviewed_by ?? '') ?? '—', fmtDate(r.reviewed_at))}{r.admin_note ? <em dir="auto"> · {r.admin_note}</em> : null}</span>
                        <button className="btn ghost" disabled={busy === k} onClick={() => void review(r, false)}><RotateCcw size={14} /> {t.reopen}</button>
                      </>
                    ) : (
                      <>
                        <input dir="auto" maxLength={1000} placeholder={t.note} value={notes[k] ?? r.admin_note ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [k]: e.target.value }))} />
                        <button className="btn" disabled={busy === k} onClick={() => void review(r, true)}><CheckCircle2 size={14} /> {t.handle}</button>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        {feed.length > limit && <button className="btn ghost fbx-more" onClick={() => setLimit((n) => n + 40)}>{t.more} ({feed.length - limit})</button>}
      </Panel>
      </div>
    </>
  )
}
