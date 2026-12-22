import '../_shared/ops.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { coordinationMaintenance } from '../_shared/session-coordination.ts'
import { recordPortalReceipt, recordTrialChoice } from '../_shared/session-payment.ts'
import { hasValidPaymentChoice } from '../_shared/sessions.ts'
import { resolveStudentProblem } from '../_shared/student-problem.ts'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info',
  'Content-Type': 'application/json',
}
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return reply({})
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const user = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') || '' } },
  })
  const { data: { user: identity } } = await user.auth.getUser()
  if (!identity) return reply({ error: 'unauthorized' }, 401)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { session_id, revision, action, at, path, choice, note } = await req.json().catch(() => ({}))

  if (action === 'upload_receipt') {
    if (typeof session_id !== 'string' || typeof path !== 'string') return reply({ error: 'invalid_request' }, 400)
    const res = await recordPortalReceipt(db, identity.id, session_id, path)
    return reply(res, res.ok || res.error === 'duplicate_receipt' || res.error === 'same_receipt' ? 200 : 400)  // the page explains a duplicate / a repeat
  }
  if (action === 'trial_choice') {
    if (typeof session_id !== 'string' || !['continue', 'stop'].includes(choice)) return reply({ error: 'invalid_request' }, 400)
    const res = await recordTrialChoice(db, session_id, identity.id, choice)
    return reply(res, res.ok ? 200 : 400)
  }
  if (action === 'problem_resolved') {
    const { data: me } = await db.from('profiles').select('role').eq('id', identity.id).single()
    if (me?.role !== 'admin') return reply({ error: 'forbidden' }, 403)
    if (typeof session_id !== 'string') return reply({ error: 'invalid_request' }, 400)
    const res = await resolveStudentProblem(db, session_id, typeof note === 'string' && note.trim() ? note.trim() : null)
    return reply(res, res.ok ? 200 : 409)
  }
  if (action === 'mine') {
    const { data: open } = await db.from('session_coordination')
      .select('session_id, proposed_at, revision')
      .eq('student_id', identity.id)
      .eq('state', 'open')
      .eq('expected_party', 'student')
    return reply({ waiting: open ?? [] })
  }

  const { data: c } = await db.from('session_coordination').select('*').eq('session_id', session_id).maybeSingle()
  const { data: profile } = await db.from('profiles').select('role').eq('id', identity.id).single()
  if (!c || (c.student_id !== identity.id && profile?.role !== 'admin')) return reply({ error: 'not_found' }, 404)

  if (action === 'read') {
    if (profile?.role !== 'admin') return reply({ thread: c, events: [] })
    const [{ data: rows }, { data: audit }] = await Promise.all([
      db.from('session_coordination_events').select('id, created_at, actor, kind, payload').eq('session_id', session_id).order('id').limit(80),
      db.from('session_audit_logs').select('created_at, event, detail').eq('session_id', session_id)
        .or('event.like.payment_%,event.like.trial_%').order('created_at').limit(60),
    ])
    const who = (id: string | null) => !id ? 'system' : id === c.student_id ? 'student' : id === c.tutor_id ? 'tutor' : 'admin'
    const events = [
      ...(rows ?? []).map((e) => ({
        id: `c${e.id}`,
        created_at: e.created_at,
        kind: e.kind,
        by: who(e.actor),
        at: e.payload?.proposed_at ?? null,
        text: typeof e.payload?.text === 'string' ? e.payload.text.slice(0, 300) : null,
      })),
      ...(audit ?? []).map((e, i) => ({
        id: `p${i}`,
        created_at: e.created_at,
        kind: e.event,
        by: ['payment_proof_received', 'trial_student_choice'].includes(e.event) ? 'student' : e.event.startsWith('trial_prompt') || e.event.startsWith('trial_admin') || e.event.startsWith('trial_unpaid') || e.event === 'trial_started_flag_set' ? 'system' : 'admin',
        at: null,
        text: e.detail?.amount
          ? `${e.detail.amount} ${e.detail.currency ?? 'EGP'}`
          : e.detail?.choice
            ? String(e.detail.reason ? `${e.detail.choice}: ${e.detail.reason}` : e.detail.choice)
            : (e.detail?.reason ?? null),
      })),
    ].sort((a, b) => a.created_at.localeCompare(b.created_at))
    return reply({ thread: c, events })
  }

  const isStudentMove = c.student_id === identity.id && ['accept', 'propose', 'reject'].includes(action)
  const isAdminMove = profile?.role === 'admin' && ['set_time', 'resolve'].includes(action)
  if (!isStudentMove && !isAdminMove) return reply({ error: 'forbidden' }, 403)

  // Hard block: resolve cannot confirm a session unless a valid payment choice is already recorded.
  if (action === 'resolve') {
    const { data: sess } = await db.from('sessions').select('*').eq('id', session_id).maybeSingle()
    if (!hasValidPaymentChoice(sess)) {
      return reply({ error: 'payment_choice_required' }, 409)
    }
  }

  const { data, error } = await db.rpc('coordinate_session', {
    p_session: session_id,
    p_actor: identity.id,
    p_revision: revision,
    p_action: action,
    p_at: ['propose', 'set_time', 'resolve'].includes(action) ? at : null,
  })
  if (error || !data?.ok) return reply({ error: data?.error || 'unavailable' }, 409)
  await coordinationMaintenance(db)
  const { data: after } = await db.from('sessions').select('schedule_state, payment_state').eq('id', session_id).single()
  return reply({ ok: true, state: after?.schedule_state ?? null, payment_state: after?.payment_state ?? null })
})
