import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bot, LoaderCircle, Mic, Sparkles, Square, Trash2, UserRound, Wrench } from 'lucide-react'
import { useVoiceNote } from './useVoiceNote'
import { supabase } from '../../lib/supabase'
import type { AssistantRule } from '../../lib/database.types'
import { navigate } from '../../lib/router'
import { phoneKey, useCrm, useS } from './data'
import { Empty, Kpi, PageHeader, Pill } from './ui'

// Numbers on top open the view behind them (chat modes filtered, or the learned rules); a chat whose number belongs to
// a student, tutor or lead opens that record from its name.
const MODE_SEGS = ['all', 'bot', 'human', 'waiting'] as const
type ModeSeg = (typeof MODE_SEGS)[number]
const CT = {
  en: { hint: 'Click any number to see what is behind it', label: { all: 'Chats', bot: 'AI answering', human: 'A person answering', waiting: 'Waiting for a reply' } as Record<ModeSeg, string>, rules: 'Learned rules', rulesHint: 'active, the AI follows them', kind: { student: 'Student', tutor: 'Tutor', lead: 'Lead' } },
  ar: { hint: 'دوس على أي رقم تشوف اللي وراه', label: { all: 'المحادثات', bot: 'الـ AI بيرد', human: 'حد مننا بيرد', waiting: 'مستنيين رد' } as Record<ModeSeg, string>, rules: 'القواعد اللي اتعلّمها', rulesHint: 'شغّالة، والـ AI ماشي عليها', kind: { student: 'طالب', tutor: 'مدرّس', lead: 'ليد' } },
}

type Line = 'academy' | 'tutoring'
type Row = { line: Line; number: string; name: string | null; human_until: string | null; waiting_since: string | null; last: string | null }
type ContactItem = { number: string; name: string | null; role: string; line: Line; last_at: string; last_text: string }
type ChatEntry = { at: string; line: Line; who: string; text: string }
type BrainDetail = {
  number: string
  role: string
  chat: ChatEntry[]
  sessions: Array<{ code: string; subject: string | null; starts: string | null; status: string; schedule_state: string }>
  assignments: Array<{ code: string; title: string; stage: string; price: string | null }>
  brain_logs: Array<{ created_at: string; body: string }>
}
type SimResult = { actions: Array<{ tool: string; input: Record<string, unknown>; result: string }>; replies: string[]; error?: string }

/** Mic button: speak, get the transcript appended to the field (editable, never auto-saved). */
function VoiceFill({ onText, onError }: { onText: (t: string) => void; onError: (m: string) => void }) {
  const { s } = useS()
  const v = useVoiceNote(onText, onError)
  const busy = v.processing || v.starting
  return (
    <button type="button" className={`btn sm voice-fill${v.recording ? ' rec' : ''}`} disabled={busy}
      onClick={() => v.recording ? v.stop() : void v.start()}
      title={v.recording ? s.agentStopRecording : s.agentRecord} aria-label={v.recording ? s.agentStopRecording : s.agentRecord}>
      {v.recording ? <><Square size={14} aria-hidden /><span className="num">{Math.floor(v.seconds / 60)}:{String(v.seconds % 60).padStart(2, '0')}</span></>
        : busy ? <><LoaderCircle size={14} className="assistant-spin" aria-hidden />{s.agentTranscribing}</>
        : <><Mic size={14} aria-hidden />{s.agentRecord}</>}
    </button>
  )
}
const join = (a: string, b: string) => (a.trim() ? a.trimEnd() + ' ' : '') + b

function BrainTrainer({ onRuleSaved }: { onRuleSaved: () => void }) {
  const { s, fmtDate } = useS()
  const [contacts, setContacts] = useState<ContactItem[]>([])
  const [selected, setSelected] = useState<string>('')
  const [detail, setDetail] = useState<BrainDetail | null>(null)
  const [loading, setLoading] = useState(false)

  // Rule form state
  const [scope, setScope] = useState<'global' | 'student' | 'tutor' | 'contact'>('student')
  const [rule, setRule] = useState('')
  const [wrongEx, setWrongEx] = useState('')
  const [rightEx, setRightEx] = useState('')
  const [savingRule, setSavingRule] = useState(false)
  const [voiceErr, setVoiceErr] = useState('')

  // Dry-run simulator state
  const [simText, setSimText] = useState('')
  const [simLine, setSimLine] = useState<Line>('tutoring')
  const [simRunning, setSimRunning] = useState(false)
  const [simOut, setSimOut] = useState<SimResult | null>(null)

  const loadContacts = useCallback(async () => {
    const { data } = await supabase.functions.invoke('admin-assistant', { body: { action: 'chat_feed' } })
    const list: ContactItem[] = data?.contacts ?? []
    setContacts(list)
    if (list.length && !selected) {
      setSelected(list[0].number)
      setSimLine(list[0].line)
    }
  }, [selected])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadContacts() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadContacts])

  useEffect(() => {
    if (!selected) return
    let cancelled = false
    const run = async () => {
      setLoading(true)
      const { data } = await supabase.functions.invoke('admin-assistant', { body: { action: 'chat_feed', number: selected } })
      if (!cancelled && data?.chat) {
        setDetail(data as BrainDetail)
        setScope(data.role === 'tutor' ? 'tutor' : 'student')
      }
      if (!cancelled) setLoading(false)
    }
    void run()
    return () => { cancelled = true }
  }, [selected])

  const saveRule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rule.trim()) return
    setSavingRule(true)
    await supabase.from('assistant_rules').insert({
      scope,
      contact_number: scope === 'contact' ? selected : null,
      rule: rule.trim(),
      wrong_example: wrongEx.trim() || null,
      right_example: rightEx.trim() || null,
      source: 'crm',
      active: true,
    })
    setRule('')
    setWrongEx('')
    setRightEx('')
    setSavingRule(false)
    onRuleSaved()
  }

  const runSim = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selected || !simText.trim()) return
    setSimRunning(true)
    setSimOut(null)
    const { data } = await supabase.functions.invoke('admin-assistant', {
      body: { action: 'brain_test', number: selected, line: simLine, text: simText.trim() },
    })
    setSimOut(data as SimResult)
    setSimRunning(false)
  }

  return (
    <div className="chats-trainer" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
      <div>
        <label className="field" style={{ display: 'block', marginBottom: 12 }}>
          <span>{s.brainPickContact}</span>
          <select
            value={selected}
            onChange={(e) => {
              const n = e.target.value
              setSelected(n)
              const c = contacts.find((x) => x.number === n)
              if (c) setSimLine(c.line)
              setSimOut(null)
            }}
            style={{ width: '100%' }}
          >
            {contacts.map((c) => (
              <option key={c.number} value={c.number}>
                {`${c.name ?? `+${c.number}`} (${c.role}) · +${c.number} · ${c.last_text.slice(0, 45)}`}
              </option>
            ))}
          </select>
        </label>

        {detail && detail.sessions.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {detail.sessions.map((ss) => (
              <Pill key={ss.code} value="scheduled" label={`${ss.code} · ${ss.subject ?? 'Session'} (${ss.schedule_state})`} />
            ))}
          </div>
        )}

        <div className="card" style={{ maxHeight: 460, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {loading && <small>{s.chatLoading}</small>}
          {!loading && detail?.chat.length === 0 && <Empty>{s.chatEmpty}</Empty>}
          {!loading && detail?.chat.map((m, idx) => {
            const isThem = m.who === 'them'
            const isBot = m.who === 'us'
            return (
              <div
                key={`${m.at}-${idx}`}
                style={{
                  alignSelf: isThem ? 'flex-start' : 'flex-end',
                  maxWidth: '88%',
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: isThem ? 'var(--bg-soft, #2A2A28)' : isBot ? 'rgba(147, 181, 30,0.12)' : 'rgba(198,244,50,0.12)',
                  border: '1px solid rgba(0,0,0,0.06)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 11, opacity: 0.72, marginBottom: 4 }}>
                  <span>{isThem ? (contacts.find((c) => c.number === selected)?.name ?? `+${selected}`) : isBot ? s.treeAuthorBot : s.treeAuthorStaff} · {m.line}</span>
                  <span>{fmtDate(m.at)}</span>
                </div>
                <div dir="auto" style={{ whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{m.text}</div>
                {isBot && (
                  <button
                    type="button"
                    className="btn sm"
                    style={{ marginTop: 6, fontSize: 11, padding: '2px 8px' }}
                    onClick={() => setWrongEx(m.text.slice(0, 300))}
                  >
                    <Wrench size={12} aria-hidden /> {s.brainCorrectBtn}
                  </button>
                )}
              </div>
            )
          })}
        </div>

        {detail && detail.brain_logs.length > 0 && (
          <div className="card" style={{ marginTop: 12, padding: 10, fontSize: 12 }}>
            <b style={{ display: 'block', marginBottom: 6 }}>{s.brainActionsTitle}</b>
            {detail.brain_logs.slice(-5).map((l, i) => (
              <div key={i} style={{ opacity: 0.85, marginBottom: 4 }} dir="ltr">
                <small>{fmtDate(l.created_at)}:</small> {l.body}
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <form className="card" onSubmit={(e) => void saveRule(e)} style={{ padding: 14 }}>
          <h3 style={{ marginTop: 0, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={16} aria-hidden /> {s.brainTeachTitle}
          </h3>
          <label className="field" style={{ display: 'block', marginBottom: 10 }}>
            <span>{s.brainScope}</span>
            <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)} style={{ width: '100%' }}>
              <option value="student">{s.brainScopeStudent}</option>
              <option value="tutor">{s.brainScopeTutor}</option>
              <option value="global">{s.brainScopeGlobal}</option>
              <option value="contact">{s.brainScopeContact} (+{selected})</option>
            </select>
          </label>
          <label className="field" style={{ display: 'block', marginBottom: 10 }}>
            <span className="voice-row">{s.brainRuleLabel}<VoiceFill onText={(t) => { setVoiceErr(''); setRule((x) => join(x, t)) }} onError={setVoiceErr} /></span>
            <textarea rows={3} value={rule} onChange={(e) => setRule(e.target.value)} placeholder={s.brainRulePh} dir="auto" style={{ width: '100%' }} required />
          </label>
          <label className="field" style={{ display: 'block', marginBottom: 10 }}>
            <span className="voice-row">{s.brainWrongLabel}<VoiceFill onText={(t) => { setVoiceErr(''); setWrongEx((x) => join(x, t)) }} onError={setVoiceErr} /></span>
            <textarea rows={2} value={wrongEx} onChange={(e) => setWrongEx(e.target.value)} dir="auto" style={{ width: '100%' }} />
          </label>
          <label className="field" style={{ display: 'block', marginBottom: 12 }}>
            <span className="voice-row">{s.brainRightLabel}<VoiceFill onText={(t) => { setVoiceErr(''); setRightEx((x) => join(x, t)) }} onError={setVoiceErr} /></span>
            <textarea rows={2} value={rightEx} onChange={(e) => setRightEx(e.target.value)} dir="auto" style={{ width: '100%' }} />
          </label>
          {voiceErr && <p className="muted" role="alert" style={{ color: 'var(--danger, #e5484d)', margin: '0 0 8px' }}>{voiceErr}</p>}
          <button type="submit" className="btn primary" disabled={savingRule || !rule.trim()}>
            {s.brainSaveRule}
          </button>
        </form>

        <form className="card" onSubmit={(e) => void runSim(e)} style={{ padding: 14 }}>
          <h3 style={{ marginTop: 0, marginBottom: 8 }}>{s.brainSimLabel}</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
            <select value={simLine} onChange={(e) => setSimLine(e.target.value as Line)}>
              <option value="tutoring">{s.tutoringLine}</option>
              <option value="academy">{s.academyLine}</option>
            </select>
            <input
              type="text"
              value={simText}
              onChange={(e) => setSimText(e.target.value)}
              placeholder={s.brainSimPh}
              dir="auto"
              style={{ flex: 1 }}
            />
            <VoiceFill onText={(t) => { setVoiceErr(''); setSimText((x) => join(x, t)) }} onError={setVoiceErr} />
            <button type="submit" className="btn primary" disabled={simRunning || !simText.trim()}>
              {simRunning ? '…' : s.brainSimRun}
            </button>
          </div>
          {simOut && (
            <div style={{ marginTop: 10, fontSize: 13 }}>
              <div style={{ marginBottom: 6 }}>
                <b>{s.brainActionsTitle}:</b>{' '}
                {simOut.actions.length === 0 ? '—' : simOut.actions.map((a, i) => (
                  <code key={i} style={{ display: 'block', fontSize: 11.5, marginTop: 3 }}>
                    {a.tool}({JSON.stringify(a.input)}) → {a.result}
                  </code>
                ))}
              </div>
              {simOut.replies.map((rep, i) => (
                <div key={i} style={{ padding: 10, borderRadius: 8, background: 'rgba(147, 181, 30,0.12)', whiteSpace: 'pre-wrap' }} dir="auto">
                  <b>{s.brainRepliesTitle}:</b> {rep}
                </div>
              ))}
              {simOut.error && <small className="red">{simOut.error}</small>}
            </div>
          )}
        </form>
      </div>
    </div>
  )
}

function LearnedRulesList({ refreshKey }: { refreshKey: number }) {
  const { s, fmtDate } = useS()
  const [rules, setRules] = useState<AssistantRule[]>([])
  const loadRules = useCallback(async () => {
    const { data } = await supabase.from('assistant_rules').select('*').order('created_at', { ascending: false }).limit(100)
    setRules(data ?? [])
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadRules() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadRules, refreshKey])

  const toggleRule = async (r: AssistantRule) => {
    await supabase.from('assistant_rules').update({ active: !r.active }).eq('id', r.id)
    void loadRules()
  }
  const deleteRule = async (id: string) => {
    await supabase.from('assistant_rules').delete().eq('id', id)
    void loadRules()
  }

  if (!rules.length) return <Empty>—</Empty>
  return (
    <div className="table-wrap">
      <table className="tbl">
        <thead>
          <tr>
            <th>{s.brainScope}</th>
            <th>{s.brainRuleLabel}</th>
            <th className="hide-sm">{s.status}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id} style={{ cursor: 'default', opacity: r.active ? 1 : 0.55 }}>
              <td>
                <Pill value={r.active ? 'completed' : 'cancelled'} label={r.scope === 'contact' ? `+${r.contact_number}` : r.scope} />
                <small style={{ display: 'block', marginTop: 4 }}>{fmtDate(r.created_at)}</small>
              </td>
              <td dir="auto" style={{ whiteSpace: 'pre-wrap', maxWidth: 540 }}>
                <b>{r.rule}</b>
                {r.wrong_example && <small className="red" style={{ display: 'block', marginTop: 4 }}>✗ {r.wrong_example}</small>}
                {r.right_example && <small style={{ display: 'block', marginTop: 2, color: '#3A3A38' }}>✓ {r.right_example}</small>}
              </td>
              <td className="hide-sm">
                <button type="button" className="btn sm" onClick={() => void toggleRule(r)}>
                  {r.active ? 'Active ✓' : 'Paused'}
                </button>
              </td>
              <td>
                <button type="button" className="btn sm" onClick={() => void deleteRule(r.id)} title={s.delete}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const isoIn = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString()

/** BOT or HUMAN per WhatsApp chat, plus Live Assistant Trainer & Learned Rules. */
export default function Chats() {
  const { s, fmtDate } = useS()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [pauseMin, setPauseMin] = useState(120)
  const [view, setView] = useState<'brain' | 'rules' | 'modes'>('brain')
  const [ruleRefresh, setRuleRefresh] = useState(0)
  const { lang } = useS()
  const ct = CT[lang === 'ar' ? 'ar' : 'en']
  const { data } = useCrm()
  const [modeSeg, setModeSeg] = useState<ModeSeg>('all')
  const [activeRules, setActiveRules] = useState<number | null>(null)
  useEffect(() => { void supabase.from('assistant_rules').select('id', { count: 'exact', head: true }).eq('active', true).then(({ count }) => setActiveRules(count ?? 0)) }, [ruleRefresh])
  const people = useMemo(() => {
    const m = new Map<string, { kind: 'student' | 'tutor' | 'lead'; href: string }>()
    for (const l of data.leads) { const k = phoneKey(l.phone); if (k && !m.has(k)) m.set(k, { kind: 'lead', href: `/admin/leads?open=${l.id}` }) }
    for (const p of data.profiles) { const k = phoneKey(p.phone); if (k && (p.role === 'student' || p.role === 'tutor')) m.set(k, { kind: p.role, href: p.role === 'student' ? `/admin/students?open=${p.id}` : '/admin/team' }) }
    return m
  }, [data.leads, data.profiles])
  const isHuman = (r: Row) => Boolean(r.human_until && Date.parse(r.human_until) > now)
  const modeOf = (r: Row, k: ModeSeg) => k === 'all' || (k === 'bot' ? !isHuman(r) : k === 'human' ? isHuman(r) : isHuman(r) && Boolean(r.waiting_since))

  const load = useCallback(async () => {
    const [{ data: threads }, { data: modes }, { data: cfg }] = await Promise.all([
      supabase.from('academy_threads').select('number, name, last_in_at').order('updated_at', { ascending: false }).limit(40),
      supabase.from('chat_modes').select('line, number, human_until, waiting_since, updated_at').order('updated_at', { ascending: false }).limit(100),
      supabase.from('assistant_state').select('value').eq('key', 'chat_human_config').maybeSingle(),
    ])
    try { setPauseMin(JSON.parse(cfg?.value ?? '{}').pause_min ?? 120) } catch { /* keep default */ }
    const byKey = new Map<string, Row>()
    for (const t of threads ?? []) byKey.set(`academy|${t.number}`, { line: 'academy', number: t.number, name: t.name, human_until: null, waiting_since: null, last: t.last_in_at })
    for (const m of modes ?? []) {
      const key = `${m.line}|${m.number}`
      const row = byKey.get(key) ?? { line: m.line as Line, number: m.number, name: null, human_until: null, waiting_since: null, last: m.updated_at }
      byKey.set(key, { ...row, human_until: m.human_until, waiting_since: m.waiting_since })
    }
    setRows([...byKey.values()])
    setNow(Date.now())
  }, [])
  useEffect(() => {
    const first = window.setTimeout(() => { void load() }, 0)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30000)
    return () => { window.clearTimeout(first); window.clearInterval(timer) }
  }, [load])

  const toggle = async (r: Row, human: boolean) => {
    const until = human ? isoIn(pauseMin) : null
    setRows((list) => list?.map((x) => x === r ? { ...x, human_until: until, waiting_since: null } : x) ?? null)
    await supabase.from('chat_modes').upsert({ line: r.line, number: r.number, human_until: until, waiting_since: null, reminded_at: null, updated_at: isoIn(0) })
    void load()
  }

  return (
    <>
      <PageHeader title={s.chats} subtitle={s.chatsHint} />
      <div className="kpis">
        {MODE_SEGS.map((k) => { const n = (rows ?? []).filter((r) => modeOf(r, k)).length; return (
          <Kpi key={k} label={ct.label[k]} value={<span className={k === 'waiting' && n ? 'red' : ''}>{n}</span>}
            onClick={() => { setView('modes'); setModeSeg(k) }} active={view === 'modes' && modeSeg === k} />) })}
        <Kpi label={ct.rules} value={activeRules ?? '—'} hint={ct.rulesHint} onClick={() => setView('rules')} active={view === 'rules'} />
      </div>
      <p className="ax-clickhint muted">{ct.hint}</p>
      <div className="seg" style={{ marginBottom: 14 }}>
        <button type="button" className={view === 'brain' ? 'on' : ''} onClick={() => setView('brain')}>{s.tabBrain}</button>
        <button type="button" className={view === 'rules' ? 'on' : ''} onClick={() => setView('rules')}>{s.tabRules}</button>
        <button type="button" className={view === 'modes' ? 'on' : ''} onClick={() => { setView('modes'); setModeSeg('all') }}>{s.chatsModes}</button>
      </div>
      {view === 'brain' && <BrainTrainer onRuleSaved={() => { setRuleRefresh((k) => k + 1); setView('rules') }} />}
      {view === 'rules' && <LearnedRulesList refreshKey={ruleRefresh} />}
      {view === 'modes' && rows && !rows.some((r) => modeOf(r, modeSeg)) && <Empty>—</Empty>}
      {view === 'modes' && rows && rows.some((r) => modeOf(r, modeSeg)) && (
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>{s.name}</th><th className="hide-sm">WhatsApp</th><th>{s.status}</th><th /></tr></thead>
            <tbody>
              {rows.filter((r) => modeOf(r, modeSeg)).map((r) => {
                const who = people.get(phoneKey(r.number))
                const left = r.human_until ? Math.round((Date.parse(r.human_until) - now) / 60000) : 0
                const human = left > 0
                return (
                  <tr key={`${r.line}|${r.number}`} style={{ cursor: 'default' }}>
                    <td><div className="cell-person"><div><b dir="auto">{who ? <button type="button" className="ax-lnk" onClick={() => navigate(who.href)}>{r.name ?? `+${r.number}`}</button> : r.name ?? `+${r.number}`}{who && <span className={`ib-who ib-who-${who.kind}`}>{ct.kind[who.kind]}</span>}</b><small>{r.line === 'academy' ? s.academyLine : s.tutoringLine}{r.last ? ` · ${fmtDate(r.last)}` : ''}</small></div></div></td>
                    <td className="hide-sm" dir="ltr">+{r.number}</td>
                    <td>
                      <Pill value={human ? 'pending' : 'completed'} label={human ? `${s.humanMode} · ${left} ${s.minLeft}` : s.botMode} />
                      {human && r.waiting_since && <small className="red" style={{ display: 'block' }}>{s.waitingReply}</small>}
                    </td>
                    <td>
                      <button type="button" className="btn sm" onClick={() => void toggle(r, !human)}>
                        {human ? <Bot size={15} aria-hidden /> : <UserRound size={15} aria-hidden />} {human ? s.giveBack : s.takeOver}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
