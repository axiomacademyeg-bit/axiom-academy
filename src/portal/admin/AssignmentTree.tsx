import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useS } from './data'
import { Empty } from './ui'
import { buildTree, type Lane, type TreeSource } from './treeBuilder'

const LIMIT = 300
const BEFORE_MS = 12 * 3600e3 // a request often starts in chat before it is created
const AFTER_MS = 24 * 3600e3
const digits = (p: string | null | undefined) => (p ?? '').replace(/\D/g, '').replace(/^00/, '')
const humanStep = (event: string) => event.toLowerCase().replace(/_/g, ' ')

type Props = { a: { id: string; ref: number; student_id: string | null; tutor_id: string | null; created_at: string; updated_at?: string | null; status?: string | null }; code: string }
type Loaded = { src: TreeSource; student: string | null; tutor: string | null; admins: string[] }

/** One request across both lines: student, admin and tutor in columns, with the workflow steps between them. */
export default function AssignmentTree({ a, code }: Props) {
  const { s, fmtDate } = useS()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [all, setAll] = useState(false)

  useEffect(() => {
    let live = true
    const load = async () => {
      const ids = [a.student_id, a.tutor_id].filter(Boolean) as string[]
      const [{ data: people }, { data: adminRows }] = await Promise.all([
        supabase.from('profiles').select('id, phone').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
        supabase.from('profiles').select('phone').eq('role', 'admin').not('phone', 'is', null),
      ])
      const phone = (id: string | null) => digits(people?.find((p) => p.id === id)?.phone) || null
      const student = phone(a.student_id), tutor = phone(a.tutor_id)
      const admins = (adminRows ?? []).map((p) => digits(p.phone)).filter(Boolean)
      const numbers = [student, tutor, ...admins].filter(Boolean) as string[]
      const from = new Date(Date.parse(a.created_at) - BEFORE_MS).toISOString()
      const closed = a.status === 'delivered' || a.status === 'cancelled'
      const to = closed && a.updated_at ? new Date(Date.parse(a.updated_at) + AFTER_MS).toISOString() : new Date(Date.now() + 60000).toISOString()
      const [inbox, outbox, academy, alerts, steps] = await Promise.all([
        supabase.from('whatsapp_inbox').select('id, from_number, kind, body, received_at').in('from_number', numbers).gte('received_at', from).lte('received_at', to).order('received_at', { ascending: false }).limit(LIMIT),
        supabase.from('whatsapp_outbox').select('id, to_number, author, kind, body, created_at').in('to_number', numbers).gte('created_at', from).lte('created_at', to).order('created_at', { ascending: false }).limit(LIMIT),
        supabase.from('academy_messages').select('id, number, direction, author, kind, body, created_at').in('number', numbers).gte('created_at', from).lte('created_at', to).order('created_at', { ascending: false }).limit(LIMIT),
        supabase.from('assistant_log').select('id, body, created_at').eq('role', 'assistant').eq('conversation_key', 'whatsapp').gte('created_at', from).lte('created_at', to).order('created_at', { ascending: false }).limit(LIMIT),
        supabase.from('assignment_audit_logs').select('id, event, created_at').eq('assignment_id', a.id).order('created_at').limit(LIMIT),
      ])
      const error = inbox.error ?? outbox.error ?? academy.error ?? alerts.error ?? steps.error
      if (!live) return
      if (error) { setFailed(true); return }
      setLoaded({ student, tutor, admins, src: { inbox: inbox.data ?? [], outbox: outbox.data ?? [], academy: academy.data ?? [], alerts: alerts.data ?? [], steps: steps.data ?? [] } as unknown as TreeSource })
    }
    load().catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [a.id, a.student_id, a.tutor_id, a.created_at, a.updated_at, a.status])

  const items = useMemo(() => loaded ? buildTree(loaded.src, { code, ref: a.ref, student: loaded.student, tutor: loaded.tutor, admins: loaded.admins }, all) : [], [loaded, code, a.ref, all])

  if (failed) return <Empty>{s.treeFailed}</Empty>
  if (!loaded) return <Empty>{s.treeLoading}</Empty>

  const laneName: Record<Lane, string> = { student: s.treeStudent, admin: s.treeYou, tutor: s.treeTutor }
  const lineName = (l: string | null) => (l === 'academy' ? s.academyLine : l === 'tutoring' ? s.tutoringLine : null)
  const who = (author: string, lane: Lane, incoming: boolean) => incoming ? laneName[lane] : author === 'staff' ? s.treeAuthorStaff : s.treeAuthorBot

  return (
    <div className="assignment-tree">
      <div className="seg" style={{ marginBottom: 10 }}>
        <button type="button" className={!all ? 'on' : ''} onClick={() => setAll(false)}>{s.treeRelated}</button>
        <button type="button" className={all ? 'on' : ''} onClick={() => setAll(true)}>{s.treeAll}</button>
      </div>
      {(!loaded.student || (a.tutor_id && !loaded.tutor)) && <p className="hint">{s.treeNoPhone}</p>}
      <div className="tree-heads" aria-hidden="true">
        <b>{s.treeStudent}</b><b>{s.treeYou}</b><b>{s.treeTutor}</b>
      </div>
      {items.length === 0 ? <Empty>{s.treeEmpty}</Empty> : (
        <ol className="tree-rows">
          {items.map((i) => i.kind === 'step' ? (
            <li key={i.key} className="tree-step"><span>{humanStep(i.body)} · {fmtDate(i.at)}</span></li>
          ) : (
            <li key={i.key} className={`tree-msg lane-${i.lane} ${i.incoming ? 'in' : 'out'}`}>
              <div className="tree-bubble">
                <small className="tree-lane">{laneName[i.lane]}</small>
                <span dir="auto">{i.body || `📎 ${s.treeFile} (${i.type})`}</span>
                <small>{[who(i.author, i.lane, i.incoming), lineName(i.line), i.crmOnly ? s.treeCrmOnly : null, fmtDate(i.at)].filter(Boolean).join(' · ')}</small>
              </div>
            </li>
          ))}
        </ol>
      )}
      <p className="hint">{s.treeLimit}</p>
    </div>
  )
}
