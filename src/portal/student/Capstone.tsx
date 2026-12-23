// Capstone Lab, student side (migration 139). The student sends their design; the workshop quotes, fabricates and guides.
import { useCallback, useEffect, useState } from 'react'
import { Check, Plus, Upload, X } from 'lucide-react'
import { useStudent, useT } from './data'
import { L, MAX_FILE, TRACKS, cap, capNotify, capRpc, daysLeft, money, sizeOf, uploadCapFile, type CapProject, type CapStep, type CapUpdate, type Track } from '../capstone/shared'
import { StageRail, StepList, Thread } from '../capstone/parts'

const T = {
  en: {
    kick: 'Capstone Lab', title: 'Your design, built in our workshop.',
    lead: 'Send your capstone design. Our engineers review it, fabricate it in the Axiom workshop and guide you until the defense.',
    rule: <><b>Your project stays yours.</b> We build from your design, point out what is wrong and help you fix it. We do not do the project for you.</>,
    start: 'Start a project', newOne: 'New project', cancel: 'Cancel',
    fTitle: 'Project title', fTitlePh: 'e.g. Line follower robot with PID control', fTracks: 'What do you need?', fIdea: 'Describe the project and where you are now',
    fIdeaPh: 'What it does, what is designed already, what you are stuck on.', fDeadline: 'Delivery deadline', fFiles: 'Design files (optional)',
    drop: 'Drop Gerber, STEP, STL, code or PDF files here', dropHint: 'or click to choose. Up to 50 MB each.', send: 'Send request', sending: 'Sending…',
    needTitle: 'Add a project title.', needTrack: 'Choose at least one service.', tooBig: 'Each file must be under 50 MB.',
    quote: 'Quote', deposit: 'Deposit', accept: 'Accept the quote', accepted: 'Accepted', paid: 'Paid', of: 'of',
    payHow: 'Pay the deposit, then send the receipt in the messages below.', instapay: 'InstaPay', vodafone: 'Vodafone Cash',
    steps: 'Workshop steps', messages: 'Messages and files', daysLeft: (n: number) => (n < 0 ? `${-n} days past the deadline` : n === 0 ? 'Deadline today' : `${n} days to the deadline`),
    waitQuote: 'An engineer is reviewing your files. The quote will appear here and on WhatsApp.',
  },
  ar: {
    kick: 'معمل الكابستون', title: 'تصميمك، بيتصنع في ورشتنا.',
    lead: 'ابعت تصميم مشروع التخرج بتاعك. مهندسينا يراجعوه ويصنّعوه في ورشة أكسيوم ويرشدوك لحد المناقشة.',
    rule: <><b>المشروع مشروعك.</b> إحنا بنصنّع من تصميمك، ونقولك فين الغلط ونساعدك تصلّحه. مش بنعمل المشروع بدالك.</>,
    start: 'ابدأ مشروع', newOne: 'مشروع جديد', cancel: 'إلغاء',
    fTitle: 'اسم المشروع', fTitlePh: 'مثلاً: روبوت Line follower بتحكم PID', fTracks: 'محتاج إيه؟', fIdea: 'اوصف المشروع ووصلت لفين',
    fIdeaPh: 'المشروع بيعمل إيه، إيه اللي اتصمم خلاص، وإيه اللي واقف قدامك.', fDeadline: 'ميعاد التسليم', fFiles: 'ملفات التصميم (اختياري)',
    drop: 'حط هنا ملفات Gerber أو STEP أو STL أو الكود أو PDF', dropHint: 'أو دوس واختار. لحد 50 ميجا للملف.', send: 'ابعت الطلب', sending: 'بيتبعت…',
    needTitle: 'اكتب اسم المشروع.', needTrack: 'اختار خدمة واحدة على الأقل.', tooBig: 'كل ملف لازم يكون أقل من 50 ميجا.',
    quote: 'عرض السعر', deposit: 'المقدم', accept: 'موافق على عرض السعر', accepted: 'تمت الموافقة', paid: 'المدفوع', of: 'من',
    payHow: 'ادفع المقدم، وبعدها ابعت صورة الإيصال في الرسايل تحت.', instapay: 'إنستاباي', vodafone: 'فودافون كاش',
    steps: 'مراحل الشغل في الورشة', messages: 'الرسايل والملفات', daysLeft: (n: number) => (n < 0 ? `عدّى ميعاد التسليم بـ ${-n} يوم` : n === 0 ? 'التسليم النهارده' : `فاضل ${n} يوم على التسليم`),
    waitQuote: 'المهندس بيراجع ملفاتك. عرض السعر هيظهر هنا وعلى الواتساب.',
  },
}

export default function Capstone() {
  const { lang, fmtDate } = useT()
  const { me } = useStudent()
  const lx = L[lang], t = T[lang]
  const [projects, setProjects] = useState<CapProject[] | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [steps, setSteps] = useState<CapStep[]>([])
  const [updates, setUpdates] = useState<CapUpdate[]>([])
  const [pay, setPay] = useState<{ instapay?: string; vodafone_cash?: string }>({})
  const [creating, setCreating] = useState(false)

  const fetchProjects = useCallback(async () => {
    await capRpc('capstone_claim')
    const { data } = await cap('capstone_projects').select('*').eq('student_id', me.id).order('created_at', { ascending: false })
    return (data ?? []) as CapProject[]
  }, [me.id])
  const apply = useCallback((rows: CapProject[], focus?: string) => {
    setProjects(rows)
    setSel((cur) => focus ?? (cur && rows.some((r) => r.id === cur) ? cur : rows[0]?.id ?? null))
  }, [])
  const load = useCallback(async (focus?: string) => apply(await fetchProjects(), focus), [apply, fetchProjects])
  useEffect(() => {
    let live = true
    void fetchProjects().then((rows) => { if (live) apply(rows) })
    return () => { live = false }
  }, [fetchProjects, apply])

  const fetchDetail = useCallback(async (id: string) => {
    const [s, u, p] = await Promise.all([
      cap('capstone_steps').select('*').eq('project_id', id).order('position'),
      cap('capstone_updates').select('*').eq('project_id', id).order('created_at'),
      capRpc('capstone_pay_info', { p_id: id }),
    ])
    return { steps: (s.data ?? []) as CapStep[], updates: (u.data ?? []) as CapUpdate[], pay: (p.data ?? {}) as { instapay?: string; vodafone_cash?: string } }
  }, [])
  const showDetail = useCallback((d: Awaited<ReturnType<typeof fetchDetail>>) => { setSteps(d.steps); setUpdates(d.updates); setPay(d.pay) }, [])
  const loadDetail = useCallback(async (id: string) => showDetail(await fetchDetail(id)), [fetchDetail, showDetail])
  useEffect(() => {
    if (!sel) return
    let live = true
    void fetchDetail(sel).then((d) => { if (live) showDetail(d) })
    return () => { live = false }
  }, [sel, fetchDetail, showDetail])

  const p = projects?.find((x) => x.id === sel) ?? null
  if (projects === null) return null
  const showForm = creating || projects.length === 0

  async function accept(id: string) {
    const { data } = await capRpc('capstone_accept', { p_id: id })
    if (data) { capNotify(id, 'accepted'); await load(id); await loadDetail(id) }
  }

  const left = p ? daysLeft(p.deadline) : null
  return (
    <div className="cap-page">
      <header className="cap-hero">
        <span className="kick">{t.kick}</span>
        <h1>{t.title}</h1>
        <p>{t.lead}</p>
      </header>

      {projects.length === 0 && (
        <ol className="cap-tracks">
          {TRACKS.map((k, i) => <li key={k} style={{ ['--i' as string]: i }}><span className="n">{String(i + 1).padStart(2, '0')}</span><b>{lx.track[k]}</b><span>{lx.trackHint[k]}</span></li>)}
        </ol>
      )}
      <p className="cap-rule">{t.rule}</p>

      {projects.length > 0 && (
        <div className="cap-inline">
          <div className="cap-list" role="tablist">
            {projects.map((x) => (
              <button key={x.id} type="button" aria-current={x.id === sel && !creating} onClick={() => { setSel(x.id); setCreating(false) }}>
                <small>{x.ref}</small><b dir="auto">{x.title}</b><small>{lx.status[x.status]}</small>
              </button>
            ))}
          </div>
          {!creating && <button type="button" className="btn" onClick={() => setCreating(true)}><Plus size={15} aria-hidden /> {t.newOne}</button>}
        </div>
      )}

      {showForm ? (
        <NewProject lang={lang} onCancel={projects.length ? () => setCreating(false) : undefined}
          onDone={async (id) => { setCreating(false); await load(id) }} meId={me.id} university={me.university ?? null} faculty={me.major ?? null} />
      ) : p && (
        <section className="panel" style={{ display: 'grid', gap: 22 }}>
          <div className="cap-head">
            <div>
              <span className="ref">{p.ref}</span>
              <h2 dir="auto">{p.title}</h2>
            </div>
            <div className="meta">
              {p.tracks.map((k) => <span key={k} className="cap-tag">{lx.track[k]}</span>)}
              {left !== null && <div className={left < 0 ? 'late' : ''}>{t.daysLeft(left)}</div>}
            </div>
          </div>
          <StageRail status={p.status} lx={lx} />

          {p.quote_egp == null && ['new', 'reviewing'].includes(p.status) && <p className="muted" style={{ margin: 0 }}>{t.waitQuote}</p>}
          {p.quote_egp != null && p.status !== 'declined' && (
            <div className="cap-quote">
              <div>
                <div className="lbl">{t.quote}</div>
                <div className="price">{p.quote_egp.toLocaleString('en-US')} <small>{lx.egp}</small></div>
                {p.deposit_egp ? <p>{t.deposit}: {money(p.deposit_egp, lx)}</p> : null}
                {p.quote_note && <p dir="auto">{p.quote_note}</p>}
              </div>
              {p.status === 'quoted'
                ? <button type="button" className="btn primary" onClick={() => void accept(p.id)}><Check size={16} aria-hidden /> {t.accept}</button>
                : <span className="cap-tag" style={{ color: 'var(--ax-lime)' }}><Check size={12} aria-hidden /> {t.accepted}</span>}
              {p.status !== 'quoted' && (
                <div className="paid">
                  <span>{t.paid}: {money(p.paid_egp, lx)} {t.of} {money(p.quote_egp, lx)}</span>
                  <div className="bar"><i style={{ transform: `scaleX(${Math.min(1, p.paid_egp / Math.max(1, p.quote_egp))})` }} /></div>
                </div>
              )}
              {(pay.instapay || pay.vodafone_cash) && (
                <div className="pay">
                  <span>{t.payHow}</span>
                  {pay.instapay && <span>{t.instapay}: <code dir="ltr">{pay.instapay}</code></span>}
                  {pay.vodafone_cash && <span>{t.vodafone}: <code dir="ltr">{pay.vodafone_cash}</code></span>}
                </div>
              )}
            </div>
          )}

          {steps.length > 0 && <div><h3 className="cap-sec-h">{t.steps}</h3><StepList steps={steps} lx={lx} /></div>}

          <div>
            <h3 className="cap-sec-h">{t.messages}</h3>
            <Thread projectId={p.id} updates={updates} meId={me.id} staff={false} lang={lang} fmtDate={fmtDate}
              onSent={(rows, text) => { setUpdates((u) => [...u, ...rows]); capNotify(p.id, 'student_message', text) }} />
          </div>
        </section>
      )}
    </div>
  )
}

function NewProject({ lang, meId, university, faculty, onDone, onCancel }: {
  lang: 'en' | 'ar'; meId: string; university: string | null; faculty: string | null; onDone: (id: string) => void; onCancel?: () => void
}) {
  const lx = L[lang], t = T[lang]
  const [title, setTitle] = useState('')
  const [tracks, setTracks] = useState<Track[]>([])
  const [idea, setIdea] = useState('')
  const [deadline, setDeadline] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const toggle = (k: Track) => setTracks((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]))
  const add = (list: FileList | null) => setFiles((f) => [...f, ...[...list ?? []]].slice(0, 12))

  async function submit() {
    if (!title.trim()) return setErr(t.needTitle)
    if (!tracks.length) return setErr(t.needTrack)
    if (files.some((f) => f.size > MAX_FILE)) return setErr(t.tooBig)
    setBusy(true); setErr(null)
    try {
      const { data, error } = await cap('capstone_projects').insert({ student_id: meId, title: title.trim(), tracks, idea: idea.trim() || null, deadline: deadline || null, university, faculty }).select('id').single()
      if (error) throw error
      const id = (data as { id: string }).id
      const rows = []
      for (const f of files) rows.push({ ...(await uploadCapFile(id, f)), project_id: id, author_id: meId })
      if (rows.length) await cap('capstone_updates').insert(rows)
      capNotify(id, 'new_portal')
      onDone(id)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <section className="panel">
      <div className="cap-form">
        <label className="f full"><span>{t.fTitle}</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.fTitlePh} maxLength={200} dir="auto" /></label>
        <div className="f full"><span>{t.fTracks}</span>
          <div className="cap-pick">{TRACKS.map((k) => <button key={k} type="button" aria-pressed={tracks.includes(k)} onClick={() => toggle(k)}>{lx.track[k]}</button>)}</div>
        </div>
        <label className="f full"><span>{t.fIdea}</span><textarea value={idea} onChange={(e) => setIdea(e.target.value)} placeholder={t.fIdeaPh} rows={4} maxLength={3000} dir="auto" /></label>
        <label className="f"><span>{t.fDeadline}</span><input type="date" value={deadline} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setDeadline(e.target.value)} /></label>
        <div className="f full"><span>{t.fFiles}</span>
          <label className={`cap-drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files) }}>
            <Upload size={20} aria-hidden /><b>{t.drop}</b><small>{t.dropHint}</small>
            <input type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} />
          </label>
          {files.length > 0 && (
            <div className="cap-pick" style={{ marginTop: 8 }}>
              {files.map((f, i) => <span key={f.name + i} className="cap-tag" dir="auto">{f.name} · {sizeOf(f.size)} <button type="button" className="icon" aria-label="Remove" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><X size={12} /></button></span>)}
            </div>
          )}
        </div>
        {err && <p className="full" role="alert" style={{ color: '#ff8a7a', margin: 0 }}>{err}</p>}
        <div className="full cap-inline">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void submit()}>{busy ? t.sending : t.send}</button>
          {onCancel && <button type="button" className="btn" onClick={onCancel}>{t.cancel}</button>}
        </div>
      </div>
    </section>
  )
}
