import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Brain, Link2, Pencil, Star, Trash2, UserPlus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import type { AppRole, Profile } from '../../lib/database.types'
import { useCrm, useS } from './data'
import { Avatar, Drawer, Empty, Field, PageHeader, Panel, Pill } from './ui'
import PhoneField from './PhoneField'
import TutorMemory from './TutorMemory'

const ROLES: AppRole[] = ['student', 'tutor', 'admin']
// Where tutors usually are; the browser's own zone is offered first.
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
                    <small className="tm-rating" title={lang === 'ar' ? `${r.n} تقييم، منهم ${r.low} ضعيف` : `${r.n} ratings, ${r.low} low`}>
                      <Star size={12} fill="currentColor" aria-hidden /> <span dir="ltr">{(r.sum / r.n).toFixed(1)} · {r.n}</span>{r.low > 0 && <span className="red" dir="ltr"> · {r.low}↓</span>}
                    </small>) })()}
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
    ? <a className="wa-code" dir="ltr" href={`https://wa.me/201100359496?text=${encodeURIComponent('LINK ' + p.wa_link_code)}`} target="_blank" rel="noreferrer">{s.waSend} <b>LINK {p.wa_link_code}</b> → +20 110 035 9496</a>
    : <button className="btn sm" disabled={!p.phone} title={p.phone ? s.waLinkHint : s.noPhone} onClick={make}>{s.waLink}</button>
}
