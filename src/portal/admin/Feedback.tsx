// Class and tutor feedback from students (migration 140), admin only: response rate, averages, a per-tutor table,
// what students praise or flag per aspect, and every answer with its comments. An admin marks an answer handled with
// a note; any later change by the student re-opens it. Test classes are left out.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Download, RotateCcw, Star, ThumbsDown, ThumbsUp } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { FeedbackAspect, SessionFeedbackLink, SessionRating } from '../../lib/database.types'
import { DAY, useCrm, useS } from './data'
import { Chips, Empty, Kpi, PageHeader, Panel } from './ui'
import { ASPECTS, FB } from '../feedback/shared'

type Link = Pick<SessionFeedbackLink, 'session_id' | 'student_id' | 'created_at' | 'opened_at'>
const PERIODS = ['30', '90', 'all'] as const
type Period = (typeof PERIODS)[number]
const VIEWS = ['attention', 'comments', 'handled'] as const
type View = (typeof VIEWS)[number]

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
  const [period, setPeriod] = useState<Period>('90')
  const [view, setView] = useState<View | 'all'>('all')
  const [tutor, setTutor] = useState('')
  const [limit, setLimit] = useState(40)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [r, l] = await Promise.all([
      supabase.from('session_ratings').select('*').order('updated_at', { ascending: false }).limit(3000),
      supabase.from('session_feedback_links').select('session_id, student_id, created_at, opened_at').order('created_at', { ascending: false }).limit(5000),
    ])
    setRows(r.data ?? []); setLinks(l.data ?? [])
  }, [])
  useEffect(() => {
    let live = true
    const tick = () => { if (live) void load() }
    tick(); const id = setInterval(tick, 60000)
    return () => { live = false; clearInterval(id) }
  }, [load])

  const sessions = useMemo(() => new Map(data.sessions.map((x) => [x.id, x])), [data.sessions])
  const names = useMemo(() => new Map(data.profiles.map((p) => [p.id, p.full_name || p.email || '—'])), [data.profiles])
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

  const tutorRows = useMemo(() => {
    type Acc = { cls: number[]; tut: number[]; yes: number; againN: number; low: number; good: Map<FeedbackAspect, number>; bad: Map<FeedbackAspect, number> }
    const acc = new Map<string, Acc>()
    for (const r of inPeriod) {
      const id = tutorOf(r.session_id)
      if (!id) continue
      const a: Acc = acc.get(id) ?? { cls: [], tut: [], yes: 0, againN: 0, low: 0, good: new Map(), bad: new Map() }
      a.cls.push(r.stars); if (r.tutor_stars != null) a.tut.push(r.tutor_stars)
      if (r.again) { a.againN += 1; if (r.again === 'yes') a.yes += 1 }
      if (needsAttention(r)) a.low += 1
      for (const k of r.good) a.good.set(k, (a.good.get(k) ?? 0) + 1)
      for (const k of r.improve) a.bad.set(k, (a.bad.get(k) ?? 0) + 1)
      acc.set(id, a)
    }
    return [...acc.entries()].map(([id, a]) => ({ id, name: names.get(id) ?? '—', ...a, clsAvg: avg(a.cls), tutAvg: avg(a.tut) }))
      .sort((x, y) => (x.tutAvg ?? x.clsAvg ?? 0) - (y.tutAvg ?? y.clsAvg ?? 0))   // weakest first: that is where the work is
  }, [inPeriod, names, tutorOf])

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

  const tutorsWithFeedback = tutorRows.map((x) => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name))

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
        <Kpi label={t.answers} value={scoped.length} />
        <Kpi label={t.response} value={asked.length ? `${Math.round((answered / asked.length) * 100)}%` : '—'} hint={asked.length ? t.responseHint(answered, asked.length) : undefined} />
        <Kpi label={t.classAvg} value={<span className="fbx-kv"><Star size={18} fill="currentColor" aria-hidden />{one(avg(scoped.map((r) => r.stars)))}</span>} />
        <Kpi label={t.tutorAvg} value={<span className="fbx-kv"><Star size={18} fill="currentColor" aria-hidden />{one(avg(scoped.flatMap((r) => (r.tutor_stars != null ? [r.tutor_stars] : []))))}</span>} />
        <Kpi label={t.again} value={againAnswers.length ? `${Math.round((againYes / againAnswers.length) * 100)}%` : '—'} hint={againAnswers.length ? t.againHint(againAnswers.length) : undefined} />
        <Kpi label={t.open} value={<span className={openCount ? 'fbx-warn' : ''}>{openCount}</span>} hint={t.openHint} />
      </div>

      {tutorRows.length > 0 && !tutor && (
        <Panel title={t.tutors} flush>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>{t.tutor}</th><th>{t.tutorShort} ★</th><th>{t.classShort} ★</th><th>{t.n}</th><th className="hide-sm">{t.again}</th><th className="hide-md">{t.strong}</th><th className="hide-md">{t.weak}</th><th>{t.low}</th></tr></thead>
              <tbody>
                {tutorRows.map((x) => (
                  <tr key={x.id} onClick={() => setTutor(x.id)} style={{ cursor: 'pointer' }}>
                    <td><b dir="auto">{x.name}</b></td>
                    <td dir="ltr">{one(x.tutAvg)}</td>
                    <td dir="ltr">{one(x.clsAvg)}</td>
                    <td dir="ltr">{x.cls.length}</td>
                    <td className="hide-sm" dir="ltr">{x.againN ? `${Math.round((x.yes / x.againN) * 100)}%` : '—'}</td>
                    <td className="hide-md fbx-good-t">{topAspects(x.good, f.aspect)}</td>
                    <td className="hide-md fbx-bad-t">{topAspects(x.bad, f.aspect)}</td>
                    <td>{x.low ? <span className="fbx-warn" dir="ltr">{x.low}</span> : <span className="muted">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
    </>
  )
}
