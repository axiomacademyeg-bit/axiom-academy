import '../_shared/ops.ts'
import { reviewSession } from '../_shared/session-disruption.ts'
import { agentOff, readWhatsAppReplyState, WHATSAPP_PAUSE_KEY } from '../_shared/whatsapp-control.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handleAdmin } from '../_shared/agent.ts'
import { env } from '../_shared/relay.ts'
import { transcribeVoice } from '../_shared/voice.ts'
import { emergencyReassignTutor, revokeSessionZoom } from '../_shared/sessions.ts'
import { runSimulatorAction } from '../_shared/session-lifecycle.ts'
import { tutorSandboxReply } from '../_shared/worker.ts'

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

/** Bound multipart uploads before parsing, including requests without Content-Length. */
export async function readAudioUpload(req: Request) {
  const max = 10 * 1024 * 1024
  if (!req.body || Number(req.headers.get('content-length')) > max + 65536) throw new Error('audio_too_large')
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > max + 65536) { await reader.cancel(); throw new Error('audio_too_large') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  const form = await new Response(bytes, { headers: { 'Content-Type': req.headers.get('content-type') ?? '' } }).formData()
  const audio = form.get('audio')
  if (!(audio instanceof File) || !audio.size || !audio.type.startsWith('audio/')) throw new Error('invalid_audio')
  if (audio.size > max) throw new Error('audio_too_large')
  return audio
}

export async function handleRequest(req: Request) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401)
  const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: auth } } })
  const { data: { user }, error: authError } = await asUser.auth.getUser()
  if (authError || !user) return json({ error: 'unauthorized' }, 401)
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  const { data: profile, error: roleError } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (roleError || profile?.role !== 'admin') return json({ error: 'forbidden' }, 403)
  if (req.headers.get('content-type')?.startsWith('multipart/form-data')) {
    try {
      const audio = await readAudioUpload(req)
      const transcript = await transcribeVoice(new Uint8Array(await audio.arrayBuffer()), audio.type)
      // Transcription returns a draft only; it never reaches CRM action execution.
      return transcript ? json({ transcript }) : json({ error: 'transcription_failed' }, 422)
    } catch (error) {
      const code = error instanceof Error && error.message === 'audio_too_large' ? 'audio_too_large' : 'invalid_audio'
      return json({ error: code }, code === 'audio_too_large' ? 413 : 400)
    }
  }
  const body = await req.json().catch(() => null)
  if (!body || !['history', 'message', 'whatsapp_status', 'pause_whatsapp', 'resume_whatsapp', 'session_review', 'emergency_reassign_tutor', 'revoke_session_zoom', 'simulator', 'tutor_memory_test', 'session_payment', 'payment_settings_get', 'payment_settings_save', 'receipt_url', 'chat_feed', 'brain_test'].includes(body.action)) return json({ error: 'invalid_request' }, 400)
  const key = `crm:${user.id}`
  try {
    if (body.action === 'chat_feed') {
      const num = typeof body.number === 'string' ? body.number.replace(/\D/g, '').replace(/^00/, '') : ''
      if (num) {
        const { brainContext } = await import('../_shared/brain.ts')
        const ctx = await brainContext(db, num)
        const { data: logs } = await db.from('assistant_log').select('created_at, body').eq('conversation_key', `brain:${num}`).order('created_at', { ascending: false }).limit(25)
        return json({ ...ctx, brain_logs: (logs ?? []).reverse() })
      }
      const since = new Date(Date.now() - 14 * 864e5).toISOString()
      const [{ data: pi }, { data: ti }, { data: to }, { data: profiles }, { data: threads }] = await Promise.all([
        db.from('academy_messages').select('number, direction, author, body, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(300),
        db.from('whatsapp_inbox').select('from_number, body, received_at').gte('received_at', since).order('received_at', { ascending: false }).limit(300),
        db.from('whatsapp_outbox').select('to_number, author, body, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(300),
        db.from('profiles').select('id, full_name, role, phone').not('phone', 'is', null),
        db.from('academy_threads').select('number, name'),
      ])
      const contacts = new Map<string, { number: string; name: string | null; role: string; line: 'academy' | 'tutoring'; last_at: string; last_text: string }>()
      const findPerson = (n: string) => {
        const p = (profiles ?? []).find((x) => { const d = String(x.phone ?? '').replace(/\D/g, '').replace(/^0+/, ''); return d === n || (d.length >= 9 && n.endsWith(d)) })
        const t = (threads ?? []).find((x) => x.number === n)
        return { name: p?.full_name ?? t?.name ?? null, role: p?.role ?? 'student' }
      }
      const touch = (n: string, line: 'academy' | 'tutoring', at: string, text: string) => {
        const clean = String(n ?? '').replace(/\D/g, '').replace(/^00/, '')
        if (!clean || clean.length < 8) return
        const who = findPerson(clean)
        if (who.role === 'admin') return
        const cur = contacts.get(clean)
        if (!cur || at > cur.last_at) contacts.set(clean, { number: clean, name: who.name, role: who.role, line, last_at: at, last_text: String(text ?? '').slice(0, 140) })
      }
      for (const m of pi ?? []) touch(m.number, 'academy', m.created_at, m.body ?? '')
      for (const m of ti ?? []) touch(m.from_number, 'tutoring', m.received_at, m.body ?? '')
      for (const m of to ?? []) touch(m.to_number, 'tutoring', m.created_at, m.body ?? '')
      return json({ contacts: [...contacts.values()].sort((a, b) => b.last_at.localeCompare(a.last_at)).slice(0, 60) })
    }
    if (body.action === 'brain_test') {
      const num = typeof body.number === 'string' ? body.number.replace(/\D/g, '').replace(/^00/, '') : ''
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 1500) : ''
      const line = body.line === 'academy' ? 'academy' : 'tutoring'
      if (!num || !text) return json({ error: 'invalid_request' }, 400)
      const { brain } = await import('../_shared/brain.ts')
      const res = await brain(db, { id: `sim-${Date.now()}`, from: num, type: 'text', text: { body: text } }, line, { dryRun: true })
      return json(res)
    }
    if (body.action === 'tutor_memory_test') {
      const messages = body.messages
      const valid = typeof body.tutor_id === 'string' && typeof body.memory === 'string' && body.memory.length <= 6000 &&
        Array.isArray(messages) && messages.length > 0 && messages.length <= 40 && messages.at(-1)?.role === 'user' &&
        messages.every((m: { role?: string; content?: unknown }) => ['user', 'assistant'].includes(m?.role ?? '') && typeof m?.content === 'string' && m.content.trim() && m.content.length <= 2000)
      if (!valid) return json({ error: 'invalid_request' }, 400)
      const { data: tutor } = await db.from('profiles').select('id, full_name, role').eq('id', body.tutor_id).maybeSingle()
      if (tutor?.role !== 'tutor') return json({ error: 'invalid_request' }, 400)
      return json(await tutorSandboxReply(db, tutor, body.memory, messages))
    }
    if (body.action === 'payment_settings_get') {
      const pay = await import('../_shared/session-payment.ts')
      return json({ ok: true, settings: await pay.getPaymentSettings(db) })
    }
    if (body.action === 'payment_settings_save') {
      const vfc = String(body.vodafone_cash ?? '').trim().slice(0, 64)
      const insta = String(body.instapay ?? '').trim().slice(0, 80)
      const now = new Date().toISOString()
      const { error } = await db.from('assistant_state').upsert([
        { key: 'payment_vodafone_cash', value: vfc, updated_at: now },
        { key: 'payment_instapay', value: insta, updated_at: now },
      ])
      if (error) return json({ error: 'save_failed' }, 500)
      return json({ ok: true, settings: { vodafone_cash: vfc, instapay: insta } })
    }
    if (body.action === 'receipt_url') {
      if (typeof body.session_id !== 'string') return json({ error: 'invalid_request' }, 400)
      const { data: s } = await db.from('sessions').select('payment_proof_drive_id').eq('id', body.session_id).maybeSingle()
      const proof = String(s?.payment_proof_drive_id ?? '')
      if (!proof) return json({ error: 'not_found' }, 404)
      if (proof.startsWith('sb:')) {
        const { data: signed, error } = await db.storage.from('session-receipts').createSignedUrl(proof.slice(3), 300)
        if (error || !signed?.signedUrl) return json({ error: 'unavailable' }, 500)
        return json({ ok: true, url: signed.signedUrl })
      }
      return json({ ok: true, url: `https://drive.google.com/file/d/${proof}/view` })
    }
    if (body.action === 'session_payment') {
      const VALID_STEPS = ['price', 'link', 'trial', 'later', 'free', 'verify', 'reject', 'mark', 'retry_confirm', 'credit']
      if (typeof body.session_id !== 'string' || !VALID_STEPS.includes(body.step)) return json({ error: 'invalid_request' }, 400)
      const pay = await import('../_shared/session-payment.ts')
      const by = { id: user.id }
      const amount = typeof body.amount === 'number' && body.amount >= 0 ? body.amount : undefined
      const hours = typeof body.hours === 'number' && body.hours > 0 ? body.hours : undefined
      const currency = typeof body.currency === 'string' ? body.currency.slice(0, 3) : 'EGP'
      const reason = typeof body.reason === 'string' ? body.reason.slice(0, 300) : null
      const message = (body.step === 'price' || body.step === 'link') ? await pay.sendSessionPaymentLink(db, body.session_id, by, amount)
        : body.step === 'trial' ? await pay.confirmTrialSession(db, body.session_id, by)
        : body.step === 'later' ? await pay.confirmPayLater(db, body.session_id, by, { amount, hours })
        : body.step === 'free' ? await pay.confirmFreeSession(db, body.session_id, by, reason)
        : body.step === 'verify' ? await pay.verifySessionPayment(db, body.session_id, by)
        : body.step === 'mark' ? await pay.markSessionPaid(db, body.session_id, by, amount, currency)
        : body.step === 'credit' ? await pay.useSessionCredit(db, body.session_id, by)
        : body.step === 'retry_confirm' ? await pay.approveAgreedSession(db, body.session_id, user.id)
        : await pay.rejectSessionPayment(db, body.session_id, by, reason)
      return json({ ok: !/^❌/.test(message), message })
    }
    if (body.action === 'session_review') {
      if (typeof body.session_id !== 'string' || !['makeup', 'finished', 'cancelled'].includes(body.choice)) return json({ error: 'invalid_request' }, 400)
      if (body.choice === 'cancelled') await revokeSessionZoom(db, body.session_id, 'CANCELLED', user.id)
      return json(await reviewSession(db, body.session_id, body.choice))
    }
    if (body.action === 'emergency_reassign_tutor') {
      if (typeof body.session_id !== 'string' || typeof body.new_tutor_id !== 'string') return json({ error: 'invalid_request' }, 400)
      return json(await emergencyReassignTutor(db, body.session_id, body.new_tutor_id, user.id))
    }
    if (body.action === 'revoke_session_zoom') {
      if (typeof body.session_id !== 'string') return json({ error: 'invalid_request' }, 400)
      const reason = ['CANCELLED', 'RESCHEDULED', 'UNAPPROVED'].includes(body.reason) ? body.reason : 'CANCELLED'
      return json(await revokeSessionZoom(db, body.session_id, reason, user.id))
    }
    if (body.action === 'simulator') {
      if (typeof body.session_id !== 'string' || typeof body.sim_action !== 'string') return json({ error: 'invalid_request' }, 400)
      return json(await runSimulatorAction(db, {
        sessionId: body.session_id,
        simAction: body.sim_action,
        adminId: user.id,
        tutorId: body.tutor_id,
        tutorIds: Array.isArray(body.tutor_ids) ? body.tutor_ids : undefined,
        slaOverride: ['15m', '30m', '2h'].includes(body.sla_override) ? body.sla_override : undefined,
        party: body.party === 'student' ? 'student' : 'tutor',
      }))
    }
    if (body.action === 'whatsapp_status') return json({ ...await readWhatsAppReplyState(db), people: await agentOff(db) })
    if (body.action === 'pause_whatsapp' || body.action === 'resume_whatsapp') {
      const paused = body.action === 'pause_whatsapp'
      if (!paused && body.confirm_resume !== true) return json({ error: 'resume_confirmation_required' }, 400)
      const { error } = await db.from('assistant_state').upsert({ key: WHATSAPP_PAUSE_KEY, value: String(paused), updated_at: new Date().toISOString() })
      if (error) throw new Error('whatsapp_control_failed')
      // Only a confirmed database read may show the operation as successful.
      const state = await readWhatsAppReplyState(db)
      if (state.paused !== paused) throw new Error('whatsapp_control_failed')
      return json(state)
    }
    if (body.action === 'message') {
      const message = typeof body.message === 'string' ? body.message.trim() : ''
      if (!message || message.length > 4000) return json({ error: 'invalid_message' }, 400)
      await handleAdmin(db, '', message, 'crm', { conversationKey: key, adminId: user.id, expectedPendingId: typeof body.pending_id === 'string' ? body.pending_id : undefined, respond: async () => {} })
    }
    const { data, error } = await db.from('assistant_log').select('id, role, body, pending, created_at, consumed_at').eq('conversation_key', key).order('created_at', { ascending: false }).limit(60)
    if (error) throw new Error('history_unavailable')
    return json({ messages: (data ?? []).reverse() })
  } catch (error) {
    if (error instanceof Error && error.message === 'approval_expired') return json({ error: 'approval_expired' }, 409)
    console.error('[admin-assistant]', error)
    return json({ error: 'assistant_unavailable' }, 503)
  }
}

if (import.meta.main) Deno.serve(handleRequest)
