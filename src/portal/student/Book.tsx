/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, FileText, Folder, Plus, Search, Trash2, UploadCloud, UserRound, Users, X } from 'lucide-react'
import { supabase, ALLOWED_TYPES, MAX_FILE_BYTES } from '../../lib/supabase'
import { ExternalLink } from '../../lib/native'
import { Link, navigate } from '../../lib/router'
import { trackGrowthEvent } from '../../lib/analytics'
import { LogoMark } from '../Shell'
import { sizeLabel, useStudent, useT } from './data'
import { addFriendsToSession, listFriends, type FriendRowData } from './friendsApi'
import { deviceTimeZone, zoneCity } from '../../lib/time'
import { useAuth } from '../../lib/auth'
import PhoneField from '../admin/PhoneField'
import LateNote from '../LateNote'

const ACCEPT = Object.keys(ALLOWED_TYPES).map((e) => `.${e}`).join(',')
const extOk = (f: File) => Boolean(ALLOWED_TYPES[f.name.split('.').pop()?.toLowerCase() ?? ''])

type Step = 1 | 2 | 3 | 4 | 'done'

// The phone field's starting country, from the device's timezone (else the field's own default).
const COUNTRY_BY_ZONE: Record<string, string> = {
  'Asia/Kuwait': 'KW', 'Asia/Qatar': 'QA', 'Asia/Riyadh': 'SA', 'Asia/Dubai': 'AE', 'Asia/Bahrain': 'BH', 'Asia/Muscat': 'OM',
  'Africa/Cairo': 'EG', 'Europe/London': 'GB', 'America/New_York': 'US', 'America/Chicago': 'US', 'America/Los_Angeles': 'US',
}

type Busy = { capacity: number; buffer: number; list: { s: number; e: number }[] }
/** Most classes running at once inside a slot (same rule as _shared/zoom-capacity.ts peakDuring). */
function peakDuring(s: number, e: number, b: Busy) {
  const buf = b.buffer * 60000
  const ev = b.list.filter((x) => s < x.e + buf && x.s < e + buf).flatMap((x) => [[Math.max(x.s, s), 1], [Math.min(x.e + buf, e + buf), -1]] as [number, number][]).sort((p, q) => p[0] - q[0] || p[1] - q[1])
  let cur = 0, peak = 0
  for (const [, d] of ev) { cur += d; peak = Math.max(peak, cur) }
  return peak
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const TIME_GROUPS = [
  ['morning', [7, 8, 9, 10, 11]],
  ['afternoon', [12, 13, 14, 15, 16]],
  ['evening', [17, 18, 19, 20, 21]],
  ['night', [22, 23]],
] as const

export default function Book() {
  const { s, lang, fmtDate } = useT()
  const { me, data, reload, uploadAll, deleteSubject } = useStudent()
  const [removing, setRemoving] = useState<string | null>(null)
  const locale = lang === 'ar' ? 'ar' : 'en-GB'

  const [step, setStep] = useState<Step>(() => {
    const qSub = new URLSearchParams(window.location.search).get('subject')
    return qSub ? 2 : 1
  })
  // Every step starts at the top of the page (so the step bar and heading show), like a fresh load.
  const firstStep = useRef(true)
  useEffect(() => {
    if (firstStep.current) { firstStep.current = false; return }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [step])
  const [subjectId, setSubjectId] = useState<string>(() => new URLSearchParams(window.location.search).get('subject') ?? '')
  // Scenario 46: "book again with the same tutor" from a past class (?again=<session id>).
  const againId = useMemo(() => new URLSearchParams(window.location.search).get('again'), [])
  const againTutor = data.sessions.find((x) => x.id === againId && x.student_id === me?.id && x.tutor_id)?.tutor_id ?? null
  const [sameTutor, setSameTutor] = useState(true)
  const [newTitle, setNewTitle] = useState(() => new URLSearchParams(window.location.search).get('topic') ?? '')
  const [newCode, setNewCode] = useState('')
  // Any date, any time, any length — in the student's own (device) timezone.
  const [date, setDate] = useState(() => isoDay(new Date(Date.now() + 86400000)))
  const [time, setTime] = useState('')
  const [minutes, setMinutes] = useState(60)
  const [note, setNote] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [reuse, setReuse] = useState<string[]>([])          // ids of files already in My materials
  const [fileError, setFileError] = useState<string | null>(null)
  const [group, setGroup] = useState(false)
  const [groupSize, setGroupSize] = useState(3)
  const [inviteCode, setInviteCode] = useState<string | null>(null)
  const [friendList, setFriendList] = useState<FriendRowData[] | null>(null)
  const [pickedFriends, setPickedFriends] = useState<string[]>([])
  const [invitedCount, setInvitedCount] = useState(0)
  const [skippedCount, setSkippedCount] = useState(0)
  const [copied, setCopied] = useState(false)
  const [libraryFolder, setLibraryFolder] = useState<string | null>(null)
  const [librarySearch, setLibrarySearch] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [failedUploads, setFailedUploads] = useState<string[]>([])
  const [merged, setMerged] = useState(false)
  // New students (often straight from Google sign-in) have no name or WhatsApp yet: ask on the last step, not in a separate form.
  const { refreshProfile } = useAuth()
  const askName = !me.full_name?.trim()
  const askPhone = !me.phone?.trim()
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [now] = useState(() => new Date())
  const input = useRef<HTMLInputElement>(null)

  const slot = useMemo(() => {
    if (!date || !time) return null
    const start = new Date(`${date}T${time}`)          // parsed as local device time
    return Number.isNaN(start.getTime()) ? null : { start, minutes }
  }, [date, time, minutes])
  const inPast = Boolean(slot && slot.start.getTime() <= now.getTime())
  // Zoom capacity for the chosen day: busy hours are marked and a busy pick gets nearby free times (scenario 59).
  const [busy, setBusy] = useState<Busy | null>(null)
  useEffect(() => {
    if (!date) return
    let live = true
    const from = new Date(`${date}T00:00`), to = new Date(from.getTime() + 86400000)
    void supabase.rpc('zoom_busy_times' as never, { p_from: from.toISOString(), p_to: to.toISOString() } as never).then(({ data: d }) => {
      const r = d as unknown as { capacity: number; buffer_min: number; busy: { s: string; e: string }[] } | null
      if (live && r) setBusy({ capacity: r.capacity, buffer: r.buffer_min, list: r.busy.map((x) => ({ s: Date.parse(x.s), e: Date.parse(x.e) })) })
    })
    return () => { live = false }
  }, [date])
  const isBusy = (start: Date, mins: number) => Boolean(busy && peakDuring(start.getTime(), start.getTime() + mins * 60000, busy) >= busy.capacity)
  const slotBusy = Boolean(slot && !inPast && isBusy(slot.start, slot.minutes))
  const freeNear = useMemo(() => {
    if (!slot || !slotBusy) return []
    const out: string[] = []
    for (let k = 1; k <= 30 && out.length < 3; k++) for (const dir of [-1, 1]) {
      const d = new Date(slot.start.getTime() + dir * k * 30 * 60000)
      if (isoDay(d) !== date || d.getHours() < 7 || d.getTime() < Date.now() + 2 * 3600e3 || out.length >= 3) continue
      if (!isBusy(d, slot.minutes)) out.push(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot, slotBusy, busy, date])
  const quickDays = useMemo(() => Array.from({ length: 14 }, (_, i) => new Date(now.getTime() + i * 86400000)), [now])

  const subject = data.subjects.find((x) => x.id === subjectId)

  const addSubject = async (): Promise<string | null> => {
    if (!newTitle.trim()) return null
    const cleanTitle = newTitle.trim()
    const cleanCode = newCode.trim() || null
    const { data: row } = await supabase.from('subjects').insert({ student_id: me.id, title: cleanTitle, course_code: cleanCode, university: me.university }).select().single()
    await reload()
    if (!row) return null
    trackGrowthEvent({ name: 'AddSubject', params: { subject_name: cleanTitle, course_code: cleanCode, university: me.university } })
    setSubjectId(row.id); setNewTitle(''); setNewCode('')
    return row.id
  }

  // Continue on step 1 saves a typed-in subject automatically — no separate "Add" click needed.
  const goNext = async () => {
    if (step === 1 && newTitle.trim()) {
      if (!(await addSubject())) return
    }
    setStep((step as number) + 1 as Step)
  }

  const addFiles = (list: FileList | null) => {
    if (!list) return
    const incoming = Array.from(list)
    const bad = incoming.find((f) => !extOk(f) || f.size > MAX_FILE_BYTES)
    setFileError(bad ? (!extOk(bad) ? s.errType : s.errSize) : null)
    setFiles((cur) => [...cur, ...incoming.filter((f) => extOk(f) && f.size <= MAX_FILE_BYTES && !cur.some((c) => c.name === f.name && c.size === f.size))])
    if (input.current) input.current.value = ''
  }

  useEffect(() => {
    if (!group || friendList) return
    void listFriends().then(setFriendList).catch(() => setFriendList([]))
  }, [group, friendList])

  const toggleFriend = (id: string) => {
    if (pickedFriends.includes(id)) return setPickedFriends(pickedFriends.filter((x) => x !== id))
    if (pickedFriends.length >= 4) return
    setPickedFriends([...pickedFriends, id])
    setGroupSize(Math.max(groupSize, pickedFriends.length + 2))
  }

  const submit = async () => {
    if (!slot || !subjectId) return
    if ((askName && !fullName.trim()) || (askPhone && phone.replace(/\D/g, '').length < 8)) return setError(s.errDetails)
    setSending(true); setError(null)
    if (askName || askPhone) {
      await supabase.from('profiles').update({ ...(askName ? { full_name: fullName.trim() } : {}), ...(askPhone ? { phone } : {}) }).eq('id', me.id)
      refreshProfile()
    }
    const { data: session, error: err } = await supabase.from('sessions').insert({
      student_id: me.id, subject_id: subjectId, starts_at: slot.start.toISOString(), duration: slot.minutes,
      status: 'requested', request_note: note.trim() || null, student_timezone: deviceTimeZone(),
      ...(group ? { is_group: true, group_size: groupSize } : {}),
      ...(againTutor && sameTutor ? { preferred_tutor_id: againTutor } : {}),
    }).select().single()

    // Scenario 3: the same request is already open, so this one joins it (files and note) instead of a second request.
    const dupId = /duplicate_request:([0-9a-f-]{36})/.exec(err?.message ?? '')?.[1]
    if ((err && !dupId) || (!session && !dupId)) {
      const m = err?.message ?? ''
      setError(m.includes('in_past') ? s.errSoon : s.errGeneric)
      setSending(false)
      if (m.includes('in_past')) setStep(2)
      return
    }
    const target = dupId ? { id: dupId, invite_code: null as string | null } : session!
    setMerged(Boolean(dupId))
    if (dupId && note.trim()) await supabase.rpc('merge_request_note', { p_session: dupId, p_note: note.trim() })
    setInviteCode(group ? target.invite_code ?? null : null)
    if (group && pickedFriends.length) { const r = await addFriendsToSession(target.id, pickedFriends); setInvitedCount(r.added); setSkippedCount(r.skipped) }
    if (reuse.length) await supabase.from('session_files').upsert(reuse.map((file_id) => ({ session_id: target.id, file_id })), { ignoreDuplicates: true })
    const failed = files.length ? await uploadAll(files, subjectId, target.id) : []
    if (!files.length) await reload()
    trackGrowthEvent({ name: 'Schedule', params: { subject_name: subject?.title ?? 'Tutoring' } })
    setFailedUploads(failed.map((f) => f.name))
    setSending(false)
    setStep('done')
  }

  const reset = () => { setGroup(false); setPickedFriends([]); setInvitedCount(0); setSkippedCount(0); setInviteCode(null); setStep(1); setTime(''); setNote(''); setFiles([]); setReuse([]); setFailedUploads([]); setMerged(false); setError(null) }

  if (step === 'done' && slot) {
    const ref = `AX-${slot.start.getTime().toString(36).slice(-5).toUpperCase()}`
    return (
      <div className="slip-stage">
        <article className="slip" aria-live="polite">
          <header className="slip-head">
            <LogoMark size={30} />
            <div><b>Axiom Academy</b><small>{s.slipTitle}</small></div>
            <span className="slip-ref" dir="ltr">{ref}</span>
          </header>

          <div className="slip-body">
            <span className="stamp" aria-hidden>{s.stamp}</span>
            <p className="slip-kicker">{merged ? s.dupMerged : s.done}</p>
            <div className="slip-date">
              <b>{slot.start.toLocaleDateString(locale, { day: 'numeric' })}</b>
              <div>
                <span>{slot.start.toLocaleDateString(locale, { weekday: 'long' })}</span>
                <span>{slot.start.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}</span>
              </div>
            </div>
            <dl className="slip-facts">
              <div><dt>{s.when}</dt><dd>{slot.start.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })} · {minutes} {s.minutesShort}</dd></div>
              <div><dt>{s.subject}</dt><dd dir="auto">{subject?.title ?? '—'}</dd></div>
              <div><dt>{s.files}</dt><dd>{files.length - failedUploads.length + reuse.length}</dd></div>
              <div><dt>🌍</dt><dd>{zoneCity(deviceTimeZone())}</dd></div>
            </dl>
          </div>

          <div className="slip-tear" aria-hidden />

          <ol className="slip-steps">
            <li className="done"><i /> <span>{s.next1}</span></li>
            <li><i /> <span>{s.next2}</span></li>
            <li><i /> <span>{s.next3}</span></li>
          </ol>
          {failedUploads.length > 0 && <p className="hint red" style={{ padding: '0 24px' }}>{s.errFile}: {failedUploads.join(', ')}</p>}
          {inviteCode && (() => {
            const link = `https://axiomacademyeg.com/dashboard/join/${inviteCode}`
            const when = `${slot.start.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}, ${slot.start.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
            const msg = s.inviteMsg.replace('{subject}', subject?.title ?? '').replace('{when}', when).replace('{link}', link)
            return (
              <div className="invite-box" style={{ padding: '16px 24px 24px' }}>
                <p className="slip-kicker">{s.inviteTitle}</p>
                {invitedCount > 0 && <p className="hint">{s.invitedFriends.replace('{n}', String(invitedCount))}</p>}
                {skippedCount > 0 && <p className="hint red" role="alert">{s.friendsNotAdded.replace('{n}', String(skippedCount))}</p>}
                <p className="hint">{s.inviteHint}</p>
                <input readOnly dir="ltr" value={link} onFocus={(e) => e.currentTarget.select()} />
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <button className="btn" onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true) }}>{copied ? s.copied : s.copyLink}</button>
                  <ExternalLink className="btn primary" href={`https://wa.me/?text=${encodeURIComponent(msg)}`}>{s.shareWa}</ExternalLink>
                </div>
              </div>
            )
          })()}
        </article>

        <div className="slip-actions">
          <button className="btn primary lg" onClick={() => navigate('/dashboard/sessions')}>{s.viewSessions}</button>
          <button className="btn lg" onClick={reset}>{s.bookAnother}</button>
        </div>
      </div>
    )
  }

  const stepNames = [s.step1, s.step2, s.step3, s.step4]
  const canNext = step === 1 ? Boolean(subjectId || newTitle.trim()) : step === 2 ? Boolean(slot) && !inPast : true

  return (
    <>
      <div className="page-head"><div><h1>{s.book}</h1></div></div>

      <ol className="stepper" aria-label="Progress">
        {stepNames.map((n, i) => {
          const k = (i + 1) as 1 | 2 | 3 | 4
          const state = step === k ? 'on' : (typeof step === 'number' && step > k) ? 'past' : ''
          return (
            <li key={n} className={state}>
              <button disabled={!(typeof step === 'number' && step > k)} onClick={() => setStep(k)}>
                <span className="dot">{state === 'past' ? <Check size={13} /> : k}</span><span className="lbl">{n}</span>
              </button>
            </li>
          )
        })}
      </ol>

      <section className="panel book-panel">
        {step === 1 && (
          <>
            <h2 className="q">{s.whichSubject}</h2>
            {data.subjects.length > 0 && (
              <div className="choice-grid">
                {data.subjects.map((x) => (
                  <div key={x.id} className="choice-wrap">
                  <button className={`choice ${subjectId === x.id ? 'on' : ''}`} onClick={() => { setSubjectId(x.id); setNewTitle(''); setNewCode('') }} aria-pressed={subjectId === x.id}>
                    <b dir="auto">{x.title}</b>
                    <small dir="auto">{[x.course_code, x.university].filter(Boolean).join(' · ') || ' '}</small>
                    {subjectId === x.id && <Check size={16} className="tick" />}
                  </button>
                  {removing === x.id ? (
                    <div className="choice-confirm">
                      <span>{s.deleteSubjectConfirm}</span>
                      <button className="btn danger sm" onClick={async () => { await deleteSubject(x.id); if (subjectId === x.id) setSubjectId(''); setRemoving(null) }}>{s.yesDelete}</button>
                      <button className="btn sm" onClick={() => setRemoving(null)}>{s.cancel}</button>
                    </div>
                  ) : (
                    <button className="choice-del" aria-label={`${s.deleteSubject}: ${x.title}`} title={s.deleteSubject} onClick={() => setRemoving(x.id)}><Trash2 size={14} /></button>
                  )}
                  </div>
                ))}
              </div>
            )}
            <div className="new-subject">
              <span className="lbl"><Plus size={15} /> {s.newSubject}</span>
              <input dir="auto" placeholder={s.subjectTitle} value={newTitle} maxLength={200} onChange={(e) => { setNewTitle(e.target.value); if (e.target.value) setSubjectId('') }} onKeyDown={(e) => e.key === 'Enter' && goNext()} />
              <input dir="auto" placeholder={s.courseCode} value={newCode} maxLength={40} onChange={(e) => setNewCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && goNext()} />
              <button className="btn" disabled={!newTitle.trim()} onClick={addSubject}>{s.add}</button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="q">{s.pickDay}</h2>
            <div className="day-strip" role="listbox" aria-label={s.pickDay}>
              {quickDays.map((d) => {
                const key = isoDay(d)
                return (
                  <button key={key} role="option" aria-selected={date === key} className={`day-pill ${date === key ? 'on' : ''}`} onClick={() => setDate(key)}>
                    <small>{d.toLocaleDateString(locale, { weekday: 'short' })}</small>
                    <b>{d.toLocaleDateString(locale, { day: 'numeric' })}</b>
                    <small>{d.toLocaleDateString(locale, { month: 'short' })}</small>
                  </button>
                )
              })}
              <label className={`day-pill other ${quickDays.some((d) => isoDay(d) === date) ? '' : 'on'}`}>
                <small>{s.otherDate}</small>
                <input type="date" min={isoDay(now)} value={date} onChange={(e) => setDate(e.target.value)} aria-label={s.otherDate} />
              </label>
            </div>

            <h2 className="q" style={{ marginTop: 22 }}>{s.pickTime}</h2>
            <div className="time-groups">
              {TIME_GROUPS.map(([label, hours]) => (
                <div key={label} className="time-group">
                  <small>{s[label]}</small>
                  <div className="time-grid">
                    {hours.map((h) => {
                      const t = `${String(h).padStart(2, '0')}:00`
                      const past = new Date(`${date}T${t}`).getTime() <= now.getTime()
                      const full = !past && isBusy(new Date(`${date}T${t}`), minutes)
                      return (
                        <button key={t} disabled={past} className={`time ${time === t ? 'on' : ''}${full ? ' busy' : ''}`} onClick={() => setTime(t)} aria-pressed={time === t} title={full ? s.busyHour : undefined}>
                          <b>{new Date(`2000-01-01T${t}`).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}</b>
                          {full && <span className="sr-only">{s.busyHour}</span>}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
            <label className="exact-time">
              <span>{s.exactTime}</span>
              <input type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} />
            </label>

            <h2 className="q" style={{ marginTop: 22 }}>{s.duration}</h2>
            <div className="seg" style={{ marginInlineStart: 0, width: 'fit-content' }}>
              {[30, 45, 60, 90, 120, 180].map((m) => (
                <button key={m} className={minutes === m ? 'on' : ''} onClick={() => setMinutes(m)} aria-pressed={minutes === m}>{m < 60 ? `${m} ${s.minutesShort}` : `${m / 60} ${s.hoursShort}`}</button>
              ))}
            </div>

            {slot && (
              <p className={`chosen ${inPast ? 'bad' : ''}`}>
                {inPast ? s.errSoon : <>✓ {fmtDate(slot.start.toISOString())} · {minutes} {s.minutesShort}</>}
              </p>
            )}
            {slotBusy && (
              <div className="busy-note" role="status">
                <p>{s.busyNote}</p>
                {freeNear.length > 0 && <div className="busy-picks">{freeNear.map((t) => <button key={t} type="button" className="btn sm" onClick={() => setTime(t)}>{new Date(`2000-01-01T${t}`).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}</button>)}</div>}
                <small>{s.busyKeep}</small>
              </div>
            )}
            {slot && !inPast && <LateNote at={slot.start} minutes={minutes} />}
            {slot && !inPast && slot.start.getTime() - Date.now() < 3 * 3600e3 && <p className="late-note" role="status"><span>{s.soonNote}</span></p>}
            <p className="tz-note">🌍 {s.timesIn}: <b>{zoneCity(deviceTimeZone())}</b> <span dir="ltr">({deviceTimeZone()})</span></p>
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="q">{s.groupWho}</h2>
            <div className="attendance-choices" role="group" aria-label={s.groupWho}>
              <button type="button" className={`attendance-choice${!group ? ' selected' : ''}`} aria-pressed={!group} onClick={() => setGroup(false)}><UserRound size={24} /><strong>{s.soloOpt}</strong><span>{s.soloDesc}</span></button>
              <button type="button" className={`attendance-choice${group ? ' selected' : ''}`} aria-pressed={group} onClick={() => setGroup(true)}><Users size={24} /><strong>{s.groupOpt}</strong><span>{s.groupDesc}</span></button>
            </div>
            {group && (
              <>
                <p className="hint" style={{ marginTop: 10 }}>{s.groupHint}</p>
                <p className="slip-kicker" style={{ marginTop: 14 }}>{s.pickFriends}</p>
                {friendList === null ? <p className="hint">…</p> : friendList.length === 0 ? (
                  <p className="hint">{s.noFriends} <Link href="/dashboard/friends">{s.addFriendsLink}</Link></p>
                ) : (
                  <div className="friend-picks" role="group" aria-label={s.pickFriends}>
                    {friendList.map((f) => {
                      const on = pickedFriends.includes(f.student_id)
                      return (
                        <button key={f.student_id} type="button" className={`friend-pick${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleFriend(f.student_id)}>
                          <span className="fr-avatar" aria-hidden>{on ? <Check size={14} /> : f.first_name.charAt(0).toUpperCase()}</span>
                          <span dir="auto">{f.first_name}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
                {friendList && friendList.length > 0 && <small className="muted">{s.pickedCount.replace('{n}', String(pickedFriends.length))}</small>}
                <p className="slip-kicker" style={{ marginTop: 14 }}>{s.groupCount}</p>
                <div className="chips" style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  {[2, 3, 4, 5].map((n) => <button key={n} type="button" disabled={n < pickedFriends.length + 1} className={`btn${groupSize === n ? ' primary' : ''}`} aria-pressed={groupSize === n} onClick={() => setGroupSize(n)}>{n}</button>)}
                </div>
              </>
            )}
            <LibraryBrowser subjectId={subjectId} data={data} reuse={reuse} setReuse={setReuse} folderId={libraryFolder} setFolderId={setLibraryFolder} search={librarySearch} setSearch={setLibrarySearch} labels={s} />
            <h2 className="q" style={{ marginTop: 22 }}>{s.attach}</h2>
            <div className="drop" role="button" tabIndex={0}
              onClick={() => input.current?.click()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
              onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('over') }}
              onDragLeave={(e) => e.currentTarget.classList.remove('over')}
              onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); addFiles(e.dataTransfer.files) }}>
              <UploadCloud size={30} aria-hidden />
              <b>{s.dropHere}</b>
              <small>{s.attachHint}</small>
            </div>
            <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => addFiles(e.target.files)} />
            {fileError && <p className="hint red" role="alert">{fileError}</p>}
            {files.length > 0 && (
              <ul className="rows compact file-list">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`}>
                    <FileText size={17} className="blue" aria-hidden />
                    <div className="grow"><b className="truncate" dir="auto">{f.name}</b><small>{sizeLabel(f.size)}</small></div>
                    <button className="icon" aria-label={s.remove} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={16} /></button>
                  </li>
                ))}
              </ul>
            )}

            <h2 className="q" style={{ marginTop: 22 }}>{s.helpWith}</h2>
            <textarea rows={4} dir="auto" maxLength={2000} placeholder={s.helpPlaceholder} value={note} onChange={(e) => setNote(e.target.value)} />
          </>
        )}

        {step === 4 && slot && (
          <>
            <h2 className="q">{s.review}</h2>
            <dl className="facts">
              <dt>{s.subject}</dt><dd dir="auto">{subject?.title}</dd>
              <dt>{s.when}</dt><dd>{fmtDate(slot.start.toISOString())} · {slot.minutes} {s.minutesShort}</dd>
              <dt>{s.files}</dt><dd>{files.length + reuse.length ? [...files.map((f) => f.name), ...data.files.filter((f) => reuse.includes(f.id)).map((f) => f.original_name)].join(', ') : '—'}</dd>
              <dt>{s.reviewWho}</dt><dd dir="auto">{!group ? s.reviewSolo : pickedFriends.length ? s.reviewFriends.replace('{names}', (friendList ?? []).filter((f) => pickedFriends.includes(f.student_id)).map((f) => f.first_name).join(', ')) : s.reviewNoFriends}</dd>
              <dt>{s.note}</dt><dd dir="auto" style={{ whiteSpace: 'pre-line' }}>{note.trim() || '—'}</dd>
              {againTutor && <><dt>{s.tutorPref}</dt><dd><label style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={sameTutor} onChange={(e) => setSameTutor(e.target.checked)} /> {s.sameTutor}</label></dd></>}
            </dl>
            {(askName || askPhone) && (
              <div className="new-subject" style={{ display: 'grid', gap: 10, marginTop: 18 }}>
                <span className="lbl">{s.yourDetails}</span>
                {askName && <input dir="auto" autoComplete="name" maxLength={120} placeholder={s.yourName} aria-label={s.yourName} value={fullName} onChange={(e) => setFullName(e.target.value)} />}
                {askPhone && <PhoneField label={s.whatsapp} value={phone} onChange={setPhone} defaultCountry={COUNTRY_BY_ZONE[deviceTimeZone()]} />}
                {askPhone && <small className="muted">{s.whatsappHint}</small>}
              </div>
            )}
            {error && <p className="hint red" role="alert">{error}</p>}
          </>
        )}

        <div className="book-actions">
          {step !== 1 && <button className="btn" onClick={() => setStep(((step as number) - 1) as Step)} disabled={sending}>{s.back}</button>}
          <span className="grow" />
          {step === 4
            ? <button className="btn primary lg" onClick={submit} disabled={sending}>{sending ? s.sending : s.confirm}</button>
            : <button className="btn primary lg" onClick={goNext} disabled={!canNext}>{s.next}</button>}
        </div>
      </section>

      {step === 1 && data.sessions.some((x) => x.status === 'requested') && (
        <p className="hint"><Link href="/dashboard/sessions">{s.waiting} →</Link></p>
      )}
    </>
  )
}

function LibraryBrowser({ subjectId, data, reuse, setReuse, folderId, setFolderId, search, setSearch, labels }: any) {
  const subjectFolders = data.folders.filter((f: any) => f.subject_id === subjectId)
  const visibleFolders = subjectFolders.filter((f: any) => f.parent_id === folderId)
  const visibleFiles = data.files.filter((f: any) => f.subject_id === subjectId && f.folder_id === folderId && (!search || f.original_name.toLowerCase().includes(search.toLowerCase())))
  const current = subjectFolders.find((f: any) => f.id === folderId)
  const crumbs = []; let cursor = current
  while (cursor) { crumbs.unshift(cursor); cursor = subjectFolders.find((f: any) => f.id === cursor.parent_id) }
  return <section className="library-browser" aria-label={labels.fromMaterials}>
    <div className="library-head"><h3>{labels.fromMaterials}</h3><span className="chip">{reuse.length} {labels.selected}</span></div>
    <div className="library-tools"><select aria-label={labels.subject} value={subjectId} onChange={() => setFolderId(null)}><option value={subjectId}>{data.subjects.find((s: any) => s.id === subjectId)?.title ?? labels.subject}</option>{data.subjects.filter((s: any) => s.id !== subjectId).map((s: any) => <option key={s.id} value={s.id}>{s.title}</option>)}</select><label><Search size={15} /><input aria-label={labels.search} placeholder={labels.search} value={search} onChange={(e) => setSearch(e.target.value)} /></label></div>
    <div className="library-crumb"><button type="button" onClick={() => setFolderId(null)}>{data.subjects.find((s: any) => s.id === subjectId)?.title ?? labels.subject}</button>{crumbs.map((f: any) => <span key={f.id}> / <button type="button" onClick={() => setFolderId(f.id)}>{f.name}</button></span>)}</div>
    <ul className="rows compact pick-list">{visibleFolders.map((f: any) => <li key={f.id}><button type="button" className="library-row" onClick={() => setFolderId(f.id)}><Folder size={17} /><b>{f.name}</b></button></li>)}{visibleFiles.map((f: any) => { const on = reuse.includes(f.id); return <li key={f.id} className={on ? 'on' : ''}><label><input type="checkbox" checked={on} onChange={() => setReuse(on ? reuse.filter((x: string) => x !== f.id) : [...reuse, f.id])} /><FileText size={17} /><span className="grow"><b className="truncate" dir="auto">{f.original_name}</b><small>{sizeLabel(f.size)}</small></span></label></li> })}</ul>
    {!visibleFolders.length && !visibleFiles.length && <p className="hint">{labels.libraryNoFiles}</p>}
  </section>
}
