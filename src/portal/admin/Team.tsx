import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Brain, Link2, Pencil, Star, Trash2, UserPlus, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import { useAuth } from '../../lib/auth'
import { Link as A, navigate } from '../../lib/router'
import type { AppRole, Profile, Session } from '../../lib/database.types'
import { DAY, useCrm, useS } from './data'
import { Avatar, Drawer, Empty, Field, Kpi, PageHeader, Panel, Pill } from './ui'
import { LATE_MIN } from '../feedback/ranking'
import PhoneField from './PhoneField'
import TutorMemory from './TutorMemory'

const ROLES: AppRole[] = ['student', 'tutor', 'admin']
// Where tutors usually are; the browser's own zone is offered first.
// Tutor numbers (last 30 days, test classes left out). Every number opens the classes / students behind it, and the
// small counts beside each tutor open the same lists for that tutor only. Late / missed / dropped follow feedback/ranking.ts.
type DrillKind = 'tutors' | 'held' | 'upcoming' | 'students' | 'issues' | 'waiting'
type Drill = { kind: DrillKind; tutor?: string } | null
type Sx = Session & { cancel_reason?: string | null; sub_old_tutor?: string | null }
type IssueKind = 'late' | 'missed' | 'dropped'
type Issue = { x: Sx; tutor: string; kind: IssueKind; mins: number }
type Taught = { id: string; tutors: Set<string>; n: number; last: string }
const ms = (iso: string) => new Date(iso).getTime()

const TT = {
  en: {
    period: 'Last 30 days', clickHint: 'Last 30 days · click any number to see who is behind it', close: 'Close', allTutors: 'All tutors', noRows: 'Nothing here.', feedback: 'Feedback',
    tutors: 'Tutors', held: 'Classes held', upcoming: 'Upcoming classes', students: 'Students taught', issues: 'Late or missed', issuesHint: 'late, missed or handed off', waiting: 'Waiting for a tutor', waitingHint: 'no tutor assigned yet',
    tutor: 'Tutor', student: 'Student', subject: 'Subject', when: 'Date', classes: 'Classes', last: 'Last class', what: 'What happened', rating: 'Rating',
    issue: { late: (m: number) => `Joined ${m} min late`, missed: () => 'Did not show up', dropped: () => 'Handed to a substitute' },
    nClasses: (n: number) => `${n} classes`, nUpcoming: (n: number) => `${n} upcoming`, nStudents: (n: number) => `${n} students`, nIssues: (n: number) => `${n} late/missed`,
  },
  ar: {
    period: 'آخر 30 يوم', clickHint: 'آخر 30 يوم · دوس على أي رقم تشوف مين وراه', close: 'اقفل', allTutors: 'كل المدرّسين', noRows: 'مفيش حاجة هنا.', feedback: 'التقييمات',
    tutors: 'المدرّسين', held: 'الحصص اللي اتعملت', upcoming: 'الحصص الجاية', students: 'الطلبة اللي درسوا', issues: 'تأخير أو غياب', issuesHint: 'تأخير أو غياب أو سابها لبديل', waiting: 'مستنية مدرّس', waitingHint: 'لسه مفيش مدرّس متعيّن',
    tutor: 'المدرّس', student: 'الطالب', subject: 'المادة', when: 'التاريخ', classes: 'الحصص', last: 'آخر حصة', what: 'حصل إيه', rating: 'التقييم',
    issue: { late: (m: number) => `دخل متأخر ${m} دقيقة`, missed: () => 'ما حضرش', dropped: () => 'سابها لبديل' },
    nClasses: (n: number) => `${n} حصة`, nUpcoming: (n: number) => `${n} جاية`, nStudents: (n: number) => `${n} طالب`, nIssues: (n: number) => `${n} تأخير/غياب`,
  },
}

const ZONES = ['Africa/Cairo', 'Asia/Qatar', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Kuwait', 'Asia/Bahrain', 'Asia/Muscat', 'Asia/Amman', 'Asia/Beirut', 'Europe/London', 'Europe/Istanbul', 'Asia/Karachi', 'Asia/Kolkata', 'America/New_York']

export default function Team() {
  const { s, t, lang, status, fmtDate } = useS()
  const { profile } = useAuth()
  const { data, run } = useCrm()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<AppRole>('tutor')
  const [error, setError] = useState(false)
  // Average rating per tutor: the tutor stars when given, else the class stars (scenario 45, migration 140).
  const [ratings, setRatings] = useState<{ session_id: string; stars: number; tutor_stars: number | null }[]>([])
  useEffect(() => { void supabase.from('session_ratings').select('session_id, stars, tutor_stars').then(({ data: r }) => setRatings(r ?? [])) }, [])
  const ratingOf = useMemo(() => {
    const tutorOf = new Map(data.sessions.map((x) => [x.id, x.tutor_id]))
    const acc = new Map<string, { sum: number; n: number; low: number }>()
    for (const r of ratings) {
      const tid = tutorOf.get(r.session_id)
      if (!tid) continue
      const a = acc.get(tid) ?? { sum: 0, n: 0, low: 0 }
      const v = r.tutor_stars ?? r.stars
      a.sum += v; a.n += 1; if (v <= 2) a.low += 1
      acc.set(tid, a)
    }
    return acc
  }, [ratings, data.sessions])

  // ── Numbers and drill-down ──
  const T = TT[lang === 'ar' ? 'ar' : 'en']
  const [now] = useState(() => Date.now())
  const [drill, setDrill] = useState<Drill>(null)
  const pick = (d: NonNullable<Drill>, scroll = false) => {
    setDrill((x) => (x && x.kind === d.kind && x.tutor === d.tutor ? null : d))
    if (scroll) setTimeout(() => document.getElementById('tm-drill')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
  }
  const nm = useMemo(() => new Map(data.profiles.map((p) => [p.id, p.full_name || p.email || '—'])), [data.profiles])
  const contact = useMemo(() => new Map(data.profiles.map((p) => [p.id, p.phone ?? p.email ?? ''])), [data.profiles])
  const subj = useMemo(() => new Map(data.subjects.map((x) => [x.id, x.title])), [data.subjects])
  const tutorList = useMemo(() => data.profiles.filter((p) => p.role === 'tutor'), [data.profiles])
  const stats = useMemo(() => {
    const since = now - 30 * DAY
    const real = (data.sessions as Sx[]).filter((x) => !x.is_test)
    const held = real.filter((x) => x.status === 'completed' && x.tutor_id && ms(x.starts_at) >= since && ms(x.starts_at) <= now).sort((a, b) => ms(b.starts_at) - ms(a.starts_at))
    const upcoming = real.filter((x) => x.status === 'scheduled' && x.tutor_id && ms(x.starts_at) >= now).sort((a, b) => ms(a.starts_at) - ms(b.starts_at))
    const waiting = real.filter((x) => !x.tutor_id && ['requested', 'scheduled', 'needs_review'].includes(x.status) && ms(x.starts_at) >= now - 3600e3).sort((a, b) => ms(a.starts_at) - ms(b.starts_at))
    const issues: Issue[] = []
    for (const x of real) {
      if (ms(x.starts_at) < since || ms(x.starts_at) > now) continue
      if (x.status === 'completed' && x.tutor_id && x.tutor_joined_at) {
        const mins = Math.round((ms(x.tutor_joined_at) - ms(x.starts_at)) / 60000)
        if (mins > LATE_MIN) issues.push({ x, tutor: x.tutor_id, kind: 'late', mins })
      }
      if (x.status === 'cancelled' && x.cancel_reason === 'tutor_absent' && x.tutor_id) issues.push({ x, tutor: x.tutor_id, kind: 'missed', mins: 0 })
      if (x.sub_old_tutor) issues.push({ x, tutor: x.sub_old_tutor, kind: 'dropped', mins: 0 })
      else if (x.status === 'cancelled' && x.cancel_reason === 'tutor' && x.tutor_id) issues.push({ x, tutor: x.tutor_id, kind: 'dropped', mins: 0 })
    }
    issues.sort((a, b) => ms(b.x.starts_at) - ms(a.x.starts_at))
    const taught = new Map<string, Taught>()
    for (const x of held) {
      const a = taught.get(x.student_id) ?? { id: x.student_id, tutors: new Set<string>(), n: 0, last: x.starts_at }
      a.n += 1; if (x.tutor_id) a.tutors.add(x.tutor_id); if (ms(x.starts_at) > ms(a.last)) a.last = x.starts_at
      taught.set(x.student_id, a)
    }
    const per = (id: string) => ({
      held: held.filter((x) => x.tutor_id === id).length, upcoming: upcoming.filter((x) => x.tutor_id === id).length,
      students: [...taught.values()].filter((a) => a.tutors.has(id)).length, issues: issues.filter((i) => i.tutor === id).length,
    })
    return { held, upcoming, waiting, issues, taught: [...taught.values()].sort((a, b) => ms(b.last) - ms(a.last)), per }
  }, [data.sessions, now])

  const [tut, setTut] = useState({ full_name: '', email: '', phone: '', timezone: 'Africa/Cairo' })
  const [tutMsg, setTutMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [tutBusy, setTutBusy] = useState(false)
  const [tutKey, setTutKey] = useState(0)          // remount the phone picker after a successful add
  const addTutor = async (e: FormEvent) => {
    e.preventDefault()
    if (!tut.email.trim() && !tut.phone.trim()) { setTutMsg({ ok: false, text: s.tutorContactRequired }); return }
    setTutBusy(true); setTutMsg(null)
    let failed = ''
    const ok = await run(async () => {
      const { data: res, error } = await supabase.functions.invoke<{ promoted: boolean; error?: string }>('add-tutor', { body: tut })
      failed = error ? ((await (error as { context?: Response }).context?.json?.().catch(() => null))?.error ?? 'error') : ''
      return { error, res }
    })
    setTutBusy(false)
    if (ok) { setTutMsg({ ok: true, text: s.tutorAdded }); setTut({ full_name: '', email: '', phone: '', timezone: tut.timezone }); setTutKey((k) => k + 1) }
    else setTutMsg({ ok: false, text: failed === 'already_admin' ? s.tutorIsAdmin : failed === 'invalid_email' ? s.tutorBadEmail : failed === 'contact_required' ? s.tutorContactRequired : failed === 'invalid_phone' ? s.tutorBadPhone : t.errGeneric })
  }

  const [memoryFor, setMemoryFor] = useState<Profile | null>(null)
  const [editing, setEditing] = useState<{ id: string; full_name: string; phone: string; timezone: string; trial_unpaid: boolean; courses: string; accepts_substitutes: boolean; is_test: boolean; loaded: boolean } | null>(null)
  const [editError, setEditError] = useState(false)
  const saveTutor = async (e: FormEvent) => {
    e.preventDefault()
    if (!editing) return
    const { id, full_name, phone, timezone, trial_unpaid, accepts_substitutes, is_test, loaded } = editing
    const seen = new Set<string>()
    const courses = editing.courses.split(/[\n,،]+/).map((c) => c.replace(/\s+/g, ' ').trim().slice(0, 60))
      .filter((c) => { const k = c.toLowerCase(); if (!c || seen.has(k)) return false; seen.add(k); return true }).slice(0, 40)
    const ok = await run(() => supabase.from('profiles').update({ full_name: full_name.trim(), phone: phone || null, timezone }).eq('id', id))
    const settingsOk = ok && await run(() => supabase.from('tutors').upsert({ tutor_id: id, trial_unpaid }))
      && (!loaded || await run(() => supabase.from('tutor_profile').upsert({ tutor_id: id, courses, accepts_substitutes, is_test, updated_at: new Date().toISOString() })))
    setEditError(!settingsOk)
    if (settingsOk) setEditing(null)
  }
  const openEdit = (p: Profile) => {
    setEditError(false)
    setEditing({ id: p.id, full_name: p.full_name ?? '', phone: p.phone ?? '', timezone: p.timezone ?? 'Africa/Cairo', trial_unpaid: data.tutorSettings.find((x) => x.tutor_id === p.id)?.trial_unpaid ?? true, courses: '', accepts_substitutes: true, is_test: false, loaded: false })
    void supabase.from('tutor_profile').select('courses, accepts_substitutes, is_test').eq('tutor_id', p.id).maybeSingle().then(({ data: tp, error }) => {
      if (error) return
      setEditing((e) => e && e.id === p.id ? { ...e, courses: (tp?.courses ?? []).join('\n'), accepts_substitutes: tp?.accepts_substitutes ?? true, is_test: tp?.is_test ?? false, loaded: true } : e)
    })
  }
  // A one-time sign-in link the owner can hand to a tutor who can't find theirs.
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null)
  const copyLink = async (id: string) => {
    const { data: res } = await supabase.functions.invoke<{ url?: string }>('tutor', { body: { action: 'link', tutor_id: id } })
    const ok = Boolean(res?.url) && await navigator.clipboard.writeText(res!.url!).then(() => true, () => false)
    setCopied({ id, ok })
  }
  const [removing, setRemoving] = useState<string | null>(null)
  const removeTutor = async (id: string) => {
    await run(() => supabase.functions.invoke('remove-tutor', { body: { id } }))
    setRemoving(null)
  }

  const staff = data.profiles.filter((p) => p.role !== 'student')
  const pending = data.invites.filter((i) => !i.accepted_at)

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await run(() => supabase.from('staff_invites').insert({ email: email.trim().toLowerCase(), role }))
    setError(!ok)
    if (ok) setEmail('')
  }

  return (
    <>
      <PageHeader title={s.team} />

      <div className="kpis">
        <Kpi label={T.tutors} value={tutorList.length} onClick={() => pick({ kind: 'tutors' })} active={drill?.kind === 'tutors' && !drill.tutor} />
        <Kpi label={T.held} value={stats.held.length} hint={T.period} onClick={() => pick({ kind: 'held' })} active={drill?.kind === 'held' && !drill.tutor} />
        <Kpi label={T.upcoming} value={stats.upcoming.length} onClick={() => pick({ kind: 'upcoming' })} active={drill?.kind === 'upcoming' && !drill.tutor} />
        <Kpi label={T.students} value={stats.taught.length} hint={T.period} onClick={() => pick({ kind: 'students' })} active={drill?.kind === 'students' && !drill.tutor} />
        <Kpi label={T.issues} value={<span className={stats.issues.length ? 'red' : ''}>{stats.issues.length}</span>} hint={T.issuesHint} onClick={() => pick({ kind: 'issues' })} active={drill?.kind === 'issues' && !drill.tutor} />
        <Kpi label={T.waiting} value={<span className={stats.waiting.length ? 'red' : ''}>{stats.waiting.length}</span>} hint={T.waitingHint} onClick={() => pick({ kind: 'waiting' })} active={drill?.kind === 'waiting'} />
      </div>
      <p className="ax-clickhint muted">{T.clickHint}</p>

      <div id="tm-drill" className="tm-anchor">
        {drill && <TeamDrill drill={drill} stats={stats} T={T} nm={nm} contact={contact} subj={subj} tutors={tutorList} ratingOf={ratingOf}
          onPick={(d) => setDrill(d)} onClose={() => setDrill(null)} />}
      </div>

      <Panel title={s.members} flush>
        {staff.length === 0 ? <Empty>{s.nothing}</Empty> : [
          { key: 'admin', title: status('admin'), list: staff.filter((p) => p.role === 'admin') },
          { key: 'tutor', title: status('tutor'), list: staff.filter((p) => p.role === 'tutor') },
        ].filter((g) => g.list.length > 0).map(({ key, title, list }) => (
          <section key={key} className="tm-group">
            <h3 className="tm-group-head"><span>{title}</span><b dir="ltr">{list.length}</b></h3>
            <ul className="tm-list">
            {list.map((p) => (
              <li key={p.id} className="tm">
                <Avatar name={p.full_name || p.email || '?'} />
                <div className="tm-id"><b dir="auto">{p.full_name || '—'}</b><small dir="ltr">{p.email || s.tutorNoEmail}</small>
                  {p.role === 'tutor' && ratingOf.get(p.id) && (() => { const r = ratingOf.get(p.id)!; return (
                    <A href={`/admin/feedback?tutor=${p.id}`} className="tm-rating" title={lang === 'ar' ? `${r.n} تقييم، منهم ${r.low} ضعيف` : `${r.n} ratings, ${r.low} low`}>
                      <Star size={12} fill="currentColor" aria-hidden /> <span dir="ltr">{(r.sum / r.n).toFixed(1)} · {r.n}</span>{r.low > 0 && <span className="red" dir="ltr"> · {r.low}↓</span>}
                    </A>) })()}
                  {p.role === 'tutor' && (() => { const c = stats.per(p.id); return (
                    <span className="tm-stats">
                      <button type="button" className={drill?.kind === 'held' && drill.tutor === p.id ? 'on' : ''} onClick={() => pick({ kind: 'held', tutor: p.id }, true)}>{T.nClasses(c.held)}</button>
                      <button type="button" className={drill?.kind === 'upcoming' && drill.tutor === p.id ? 'on' : ''} onClick={() => pick({ kind: 'upcoming', tutor: p.id }, true)}>{T.nUpcoming(c.upcoming)}</button>
                      <button type="button" className={drill?.kind === 'students' && drill.tutor === p.id ? 'on' : ''} onClick={() => pick({ kind: 'students', tutor: p.id }, true)}>{T.nStudents(c.students)}</button>
                      {c.issues > 0 && <button type="button" className={`warn ${drill?.kind === 'issues' && drill.tutor === p.id ? 'on' : ''}`} onClick={() => pick({ kind: 'issues', tutor: p.id }, true)}>{T.nIssues(c.issues)}</button>}
                    </span>) })()}
                </div>
                <div className="tm-contact">
                <PhoneField label={s.whatsapp} value={p.phone ?? ''}
                  onBlur={(v) => v !== (p.phone ?? '') && run(() => supabase.from('profiles').update({ phone: v || null }).eq('id', p.id))} />
                <WaLink p={p} />
                </div>
                <div className="tm-actions">
                {p.role === 'tutor' && <button className="icon" aria-label={s.editTutor} title={s.editTutor} onClick={() => openEdit(p)}><Pencil size={15} /></button>}
                {p.role === 'tutor' && <button className="icon" aria-label={s.tutorLink} title={s.tutorLink} onClick={() => copyLink(p.id)}><Link2 size={15} /></button>}
                {copied?.id === p.id && <small role="status" className={copied.ok ? 'saved' : 'red'}>{copied.ok ? s.tutorLinkCopied : t.errGeneric}</small>}
                {p.role === 'tutor' && <button className="icon" aria-label={s.memory} title={s.memory} onClick={() => setMemoryFor(p)}><Brain size={15} /></button>}
                {p.role === 'tutor' && (removing === p.id
                  ? <span className="confirm-inline">
                      <button className="btn sm danger" onClick={() => removeTutor(p.id)}>{s.removeConfirm}</button>
                      <button className="btn sm" onClick={() => setRemoving(null)}>{s.cancel}</button>
                    </span>
                  : <button className="icon" aria-label={s.removeTutor} title={s.removeTutor} onClick={() => setRemoving(p.id)}><Trash2 size={15} /></button>)}
                </div>
                <select className="role-select" value={p.role} disabled={p.id === profile?.id} aria-label={s.role}
                  onChange={(e) => run(() => supabase.from('profiles').update({ role: e.target.value as AppRole }).eq('id', p.id))}>
                  {ROLES.map((r) => <option key={r} value={r}>{status(r)}</option>)}
                </select>
              </li>
            ))}
            </ul>
          </section>
        ))}
      </Panel>

      <details className="tm-fold"><summary>{s.addTutor}</summary>
        <form onSubmit={addTutor} className="form-grid">
          <Field label={s.fullName}><input required dir="auto" maxLength={120} value={tut.full_name} onChange={(e) => setTut({ ...tut, full_name: e.target.value })} /></Field>
          <Field label={s.whatsapp}><PhoneField key={tutKey} label={s.whatsapp} value={tut.phone} onChange={(v) => setTut({ ...tut, phone: v })} /></Field>
          <Field label={s.tutorEmailOptional}><input type="email" dir="ltr" value={tut.email} onChange={(e) => setTut({ ...tut, email: e.target.value })} placeholder="name@example.com" /></Field>
          <Field label={s.timezone}>
            <select value={tut.timezone} onChange={(e) => setTut({ ...tut, timezone: e.target.value })}>
              {ZONES.map((z) => <option key={z} value={z}>{z.split('/')[1].replace('_', ' ')}</option>)}
            </select>
          </Field>
          <div className="form-actions full">
            {tutMsg && <span className={tutMsg.ok ? 'saved' : 'red'} role="status">{tutMsg.text}</span>}
            <button className="btn primary" disabled={tutBusy}><UserPlus size={15} /> {s.addTutorBtn}</button>
          </div>
        </form>
        <p className="hint">{s.addTutorHint}</p>
      </details>

      <details className="tm-fold"><summary>{s.inviteTitle}</summary>
        <form onSubmit={invite} className="inline-form">
          <Field label={s.email}><input type="email" required dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></Field>
          <Field label={s.role}>
            <select value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
              <option value="tutor">{status('tutor')}</option><option value="admin">{status('admin')}</option>
            </select>
          </Field>
          <button className="btn primary">{s.invite}</button>
        </form>
        <p className="hint">{s.inviteHint}</p>
        {error && <p className="hint red" role="alert">{t.errGeneric}</p>}
        {pending.length > 0 && (
          <ul className="rows compact" style={{ marginTop: 12 }}>
            {pending.map((i) => (
              <li key={i.id}>
                <div className="grow"><b dir="ltr">{i.email}</b><small>{status(i.role)} · {fmtDate(i.created_at)}</small></div>
                <Pill value="pending" label={s.pending} />
                <button className="icon" aria-label={s.delete} onClick={() => run(() => supabase.from('staff_invites').delete().eq('id', i.id))}><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        )}
      </details>

      <Drawer open={Boolean(editing)} title={s.editTutor} subtitle={editing?.full_name} onClose={() => setEditing(null)}>
        {editing && (
          <form onSubmit={saveTutor} className="form-grid">
            <Field label={s.fullName}><input required dir="auto" maxLength={120} value={editing.full_name} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} /></Field>
            <Field label={s.whatsapp}><PhoneField key={editing.id} label={s.whatsapp} value={editing.phone} onChange={(v) => setEditing({ ...editing, phone: v })} /></Field>
            <Field label={s.timezone}>
              <select value={editing.timezone} onChange={(e) => setEditing({ ...editing, timezone: e.target.value })}>
                {[...new Set([editing.timezone, ...ZONES])].map((z) => <option key={z} value={z}>{(z.split('/')[1] ?? z).replace('_', ' ')}</option>)}
              </select>
            </Field>
            <Field label={lang === 'ar' ? 'المواد اللي بيدرّسها (سطر لكل مادة)' : 'Courses taught (one per line)'}>
              <textarea rows={4} dir="auto" disabled={!editing.loaded} value={editing.courses} onChange={(e) => setEditing({ ...editing, courses: e.target.value })}
                placeholder={lang === 'ar' ? 'MATH 101\nCalculus I' : 'MATH 101\nCalculus I'} />
            </Field>
            <div className="form-actions full">
              <label className="agree-check"><input type="checkbox" disabled={!editing.loaded} checked={editing.accepts_substitutes} onChange={(e) => setEditing({ ...editing, accepts_substitutes: e.target.checked })} />{lang === 'ar' ? 'يتعرض عليه حصص بديلة لما مدرّس يعتذر' : 'Offer replacement classes when a tutor drops out'}</label>
              <label className="agree-check"><input type="checkbox" disabled={!editing.loaded} checked={editing.is_test} onChange={(e) => setEditing({ ...editing, is_test: e.target.checked })} />{lang === 'ar' ? 'حساب تجريبي (مايتعرضش على طلاب حقيقيين أبدًا)' : 'Test account (never offered to real students)'}</label>
              <label className="agree-check"><input type="checkbox" checked={editing.trial_unpaid} onChange={(e) => setEditing({ ...editing, trial_unpaid: e.target.checked })} />{lang === 'ar' ? 'أول 20 دقيقة في التجربة بدون أجر للمدرّس (إعداد داخلي)' : 'Trial first 20 minutes unpaid to tutor (internal setting)'}</label>
              {editError && <span className="red" role="alert">{t.errGeneric}</span>}
              <button className="btn primary">{s.save}</button>
            </div>
          </form>
        )}
      </Drawer>

      <Drawer open={Boolean(memoryFor)}title={s.memory} subtitle={memoryFor?.full_name} onClose={() => setMemoryFor(null)}>
        {memoryFor && <TutorMemory key={memoryFor.id} tutorId={memoryFor.id} />}
      </Drawer>
    </>
  )
}

type Stats = { held: Sx[]; upcoming: Sx[]; waiting: Sx[]; issues: Issue[]; taught: Taught[]; per: (id: string) => { held: number; upcoming: number; students: number; issues: number } }

/** The classes / students behind a Team number, each row opening its record. */
function TeamDrill({ drill, stats, T, nm, contact, subj, tutors, ratingOf, onPick, onClose }: {
  drill: NonNullable<Drill>; stats: Stats; T: typeof TT.en; nm: Map<string, string>; contact: Map<string, string>; subj: Map<string, string>
  tutors: Profile[]; ratingOf: Map<string, { sum: number; n: number; low: number }>; onPick: (d: Drill) => void; onClose: () => void
}) {
  const { fmtDate } = useS()
  const who = drill.tutor
  const mine = (x: Sx) => !who || x.tutor_id === who
  const title = { tutors: T.tutors, held: T.held, upcoming: T.upcoming, students: T.students, issues: T.issues, waiting: T.waiting }[drill.kind]
  const sessionsOf = drill.kind === 'held' ? stats.held.filter(mine) : drill.kind === 'upcoming' ? stats.upcoming.filter(mine) : drill.kind === 'waiting' ? stats.waiting : []
  const issues = drill.kind === 'issues' ? stats.issues.filter((i) => !who || i.tutor === who) : []
  const taught = drill.kind === 'students' ? stats.taught.filter((a) => !who || a.tutors.has(who)) : []
  const count = drill.kind === 'tutors' ? tutors.length : drill.kind === 'issues' ? issues.length : drill.kind === 'students' ? taught.length : sessionsOf.length
  const ref = (x: Sx) => (x.ref ? `S-${x.ref}` : '—')
  const sub = (x: Sx) => (x.subject_id ? subj.get(x.subject_id) ?? '—' : '—')
  const go = (href: string) => () => navigate(href)
  const person = (id: string) => <div className="cell-person"><Avatar name={nm.get(id) ?? '?'} /><div><b dir="auto">{nm.get(id) ?? '—'}</b><small dir="ltr">{contact.get(id) ?? ''}</small></div></div>
  return (
    <Panel title={<>{title}{who ? ` · ${nm.get(who) ?? ''}` : ''} <span className="ax-drill-n" dir="ltr">{count}</span></>} action={
      <span className="ax-drill-act">
        {who && <A href={`/admin/feedback?tutor=${who}`} className="more">{T.feedback}</A>}
        {who && <button type="button" className="btn ghost sm" onClick={() => onPick({ kind: drill.kind })}>{T.allTutors}</button>}
        <button type="button" className="icon" onClick={onClose} aria-label={T.close} title={T.close}><X size={16} /></button>
      </span>} flush>
      <div className="ax-drill">
        {count === 0 ? <Empty>{T.noRows}</Empty> : (
          <div className="table-wrap">
            <table className="tbl">
              {drill.kind === 'tutors' && <>
                <thead><tr><th>{T.tutor}</th><th>{T.held}</th><th className="hide-sm">{T.upcoming}</th><th className="hide-sm">{T.students}</th><th>{T.issues}</th><th className="hide-sm">{T.rating}</th></tr></thead>
                <tbody>{tutors.map((p) => { const c = stats.per(p.id), r = ratingOf.get(p.id); return (
                  <tr key={p.id} onClick={() => onPick({ kind: 'held', tutor: p.id })} style={{ cursor: 'pointer' }}>
                    <td>{person(p.id)}</td>
                    <td dir="ltr">{c.held}</td>
                    <td className="hide-sm" dir="ltr">{c.upcoming}</td>
                    <td className="hide-sm" dir="ltr">{c.students}</td>
                    <td dir="ltr">{c.issues ? <span className="red">{c.issues}</span> : 0}</td>
                    <td className="hide-sm" dir="ltr">{r ? `${(r.sum / r.n).toFixed(1)} ★ (${r.n})` : '—'}</td>
                  </tr>) })}</tbody>
              </>}
              {(drill.kind === 'held' || drill.kind === 'upcoming' || drill.kind === 'waiting') && <>
                <thead><tr><th>#</th><th>{T.student}</th>{drill.kind !== 'waiting' && !who && <th className="hide-sm">{T.tutor}</th>}<th className="hide-sm">{T.subject}</th><th>{T.when}</th></tr></thead>
                <tbody>{sessionsOf.map((x) => (
                  <tr key={x.id} onClick={go(`/admin/sessions?open=${x.id}`)} style={{ cursor: 'pointer' }}>
                    <td dir="ltr">{ref(x)}</td>
                    <td><b dir="auto">{nm.get(x.student_id) ?? '—'}</b></td>
                    {drill.kind !== 'waiting' && !who && <td className="hide-sm" dir="auto">{x.tutor_id ? nm.get(x.tutor_id) ?? '—' : '—'}</td>}
                    <td className="hide-sm" dir="auto">{sub(x)}</td>
                    <td>{fmtDate(x.starts_at)}</td>
                  </tr>))}</tbody>
              </>}
              {drill.kind === 'issues' && <>
                <thead><tr><th>#</th>{!who && <th>{T.tutor}</th>}<th className="hide-sm">{T.student}</th><th className="hide-sm">{T.when}</th><th>{T.what}</th></tr></thead>
                <tbody>{issues.map((i) => (
                  <tr key={`${i.x.id}-${i.kind}`} onClick={go(`/admin/sessions?open=${i.x.id}`)} style={{ cursor: 'pointer' }}>
                    <td dir="ltr">{ref(i.x)}</td>
                    {!who && <td><b dir="auto">{nm.get(i.tutor) ?? '—'}</b></td>}
                    <td className="hide-sm" dir="auto">{nm.get(i.x.student_id) ?? '—'}</td>
                    <td className="hide-sm">{fmtDate(i.x.starts_at)}</td>
                    <td><span className={`pill pill-${i.kind === 'late' ? 'amber' : i.kind === 'missed' ? 'red' : 'grey'}`}><i />{T.issue[i.kind](i.mins)}</span></td>
                  </tr>))}</tbody>
              </>}
              {drill.kind === 'students' && <>
                <thead><tr><th>{T.student}</th>{!who && <th className="hide-sm">{T.tutor}</th>}<th>{T.classes}</th><th className="hide-sm">{T.last}</th></tr></thead>
                <tbody>{taught.map((a) => (
                  <tr key={a.id} onClick={go(`/admin/students?open=${a.id}`)} style={{ cursor: 'pointer' }}>
                    <td>{person(a.id)}</td>
                    {!who && <td className="hide-sm" dir="auto">{[...a.tutors].map((id) => nm.get(id) ?? '—').join('، ')}</td>}
                    <td dir="ltr">{who ? stats.held.filter((x) => x.student_id === a.id && x.tutor_id === who).length : a.n}</td>
                    <td className="hide-sm">{fmtDate(a.last)}</td>
                  </tr>))}</tbody>
              </>}
            </table>
          </div>
        )}
      </div>
    </Panel>
  )
}

/** WhatsApp usernames hide the phone number: the person sends a one-time code so their messages are recognised. */
function WaLink({ p }: { p: Profile }) {
  const { s } = useS()
  const { run } = useCrm()
  const [now] = useState(() => Date.now())
  const fresh = p.wa_link_code && p.wa_link_code_at && Date.parse(p.wa_link_code_at) > now - 24 * 3600e3
  const make = () => run(() => supabase.from('profiles').update({
    wa_link_code: String(Math.floor(100000 + Math.random() * 900000)), wa_link_code_at: new Date().toISOString(),
  }).eq('id', p.id))
  if (p.wa_user_id && !fresh) return <span className="tag" title={s.waLinkedHint}>✓ {s.waLinked}</span>
  return fresh
    ? <ExternalLink className="wa-code" dir="ltr" href={`https://wa.me/201100359496?text=${encodeURIComponent('LINK ' + p.wa_link_code)}`}>{s.waSend} <b>LINK {p.wa_link_code}</b> → +20 110 035 9496</ExternalLink>
    : <button className="btn sm" disabled={!p.phone} title={p.phone ? s.waLinkHint : s.noPhone} onClick={make}>{s.waLink}</button>
}
