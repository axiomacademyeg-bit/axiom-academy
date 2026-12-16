/* eslint-disable @typescript-eslint/no-explicit-any -- stateful PostgREST and provider fixtures */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { confirmSession } from '../functions/_shared/sessions.ts'
import { handlePress } from '../functions/_shared/session-buttons.ts'
function assert(value: unknown, message: string) { if (!value) throw new Error(message) }
const approval = { admin_approval_status: 'APPROVED', admin_approved_by: 'owner', admin_approved_at: new Date().toISOString(), admin_approval_revision: 7 }
function fixture(override: Record<string, unknown> = {}) {
 const session: any = { id: 'session', student_id: 'student', tutor_id: 'tutor', status: 'scheduled', schedule_state: 'applying', starts_at: new Date(Date.now() + 86400000).toISOString(), duration: 60, ...override }
 let claimed = false
 const calls: { name: string; args: any }[] = []
 const db = { rpc(name: string, args: any) {
  calls.push({ name, args })
  if (name === 'claim_session_confirmation') { const won = !claimed; claimed = true; return Promise.resolve({ data: won, error: null }) }
  return Promise.resolve({ data: {}, error: null })
 }, from(table: string) {
  let update: any
  const result = () => {
   if (table === 'sessions' && update) { Object.assign(session, update); return { data: [{ id: session.id }], error: null } }
   if (table === 'sessions') return { data: session, error: null }
   return { data: null, error: null }
  }
  const q: any = { select: () => q, eq: () => q, in: () => q, update: (v: any) => { update = v; return q }, maybeSingle: async () => result(), then: (r: any) => Promise.resolve(result()).then(r) }
  return q
 }} as unknown as SupabaseClient
 return { db, calls, session }
}
for (const state of ['tutor_accepted','negotiation_complete','awaiting_admin','applying','confirmed']) Deno.test(`Approval gate: ${state} cannot create Zoom, save a link or notify without admin evidence`, async () => {
 const { db, calls, session } = fixture({ schedule_state: state, admin_approval_status: 'PENDING' })
 const previous = globalThis.fetch; let requests = 0
 globalThis.fetch = async () => { requests++; throw new Error('Unauthorized external side effect') }
 try {
  const result = await confirmSession(db, 'session', { coordinationFinal: true, coordinationRevision: 7, zoomLink: 'https://zoom.us/j/injected' })
  assert(!result.ok && result.error === 'admin_approval_required', 'must fail at the approval gate')
  assert(requests === 0 && calls.length === 0 && !session.zoom_link, 'no Zoom, mail, WhatsApp or finalization claim')
 } finally { globalThis.fetch = previous }
})
Deno.test('Approval gate: boolean/state or a stale revision cannot substitute for recorded approval', async () => {
 for (const over of [{ admin_approval_status: 'APPROVED' }, { ...approval, admin_approval_revision: 6 }]) {
  const { db, calls } = fixture(over)
  const r = await confirmSession(db, 'session', { coordinationFinal: true, coordinationRevision: 7 })
  assert(!r.ok && calls.length === 0, 'invalid approval rejected before claiming confirmation')
 }
})
Deno.test('Approval gate: concurrent finalizers claim an approved revision only once', async () => {
 const { db, calls } = fixture(approval)
 const opts = { coordinationFinal: true, coordinationRevision: 7, zoomLink: 'https://zoom.us/j/approved' }
 const results = await Promise.all([confirmSession(db, 'session', opts), confirmSession(db, 'session', opts)])
 assert(results.filter(r => r.ok).length === 1, 'only one finalizer may run')
 assert(results.some(r => r.error === 'confirmation_already_claimed'), 'duplicate finalizer denied')
 assert(calls.every(c => c.args.p_revision === 7), 'claim bound to approved revision')
})
Deno.test('Approval button: exact session/revision/time go to resolve; no unscoped yes reaches the LLM', async () => {
 const actions: any[] = []
 const q = { id: 'abcdef123456', kind: 'admin_agreement', session_id: 'SCOPE', party: 'admin', to_number: '201999999999', ref: { revision: 4, at: '2030-01-01T15:00:00Z' }, expires_at: new Date(Date.now()+3600000).toISOString(), answered_at: null }
 const db = { rpc: (name: string, args: any) => { actions.push({ name, args }); return Promise.resolve({ data: { ok: false }, error: null }) }, from(table: string) {
  const data = table === 'wa_questions' ? q : table === 'session_coordination' ? { state: 'agreed', revision: 4, proposed_at: q.ref.at } : table === 'profiles' ? [{ id: 'owner', phone: '+201999999999' }] : null
  let updating = false
  const chain: any = new Proxy({}, { get: (_t, key) => key === 'then' ? (r: any) => Promise.resolve({ data: updating ? [{ id: q.id }] : data, error: null }).then(r) : key === 'update' ? () => { updating = true; return chain } : () => chain })
  return chain
 }} as unknown as SupabaseClient
 const result = await handlePress(db, { from: '201999999999', type: 'button', button: { payload: 'q:abcdef123456:approve' } }, { reply: async () => {} })
 assert(result && 'handled' in result && !('feed' in result), 'approval never becomes unscoped yes')
 assert(actions.length === 1 && actions[0].name === 'coordinate_session' && actions[0].args.p_session === 'SCOPE' && actions[0].args.p_revision === 4 && actions[0].args.p_actor === 'owner' && actions[0].args.p_at === q.ref.at, 'exact signed-in admin and agreement payload')
})

Deno.test('Approved automatic confirmation creates one Zoom meeting across overlapping workers', async () => {
 const { db } = fixture(approval)
 const previousFetch = globalThis.fetch
 const keys = ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET']
 const previous = keys.map(key => Deno.env.get(key)); keys.forEach(key => Deno.env.set(key, 'test-only'))
 let created = 0
 globalThis.fetch = async (input) => {
  const url = String(input)
  if (url.includes('zoom.us/oauth/token')) return Response.json({ access_token: 'test' })
  if (url.endsWith('/users/me/meetings')) { created++; return Response.json({ id: 999, join_url: 'https://zoom.us/j/999' }) }
  throw new Error(`Unexpected request: ${url}`)
 }
 try {
  const opts = { coordinationFinal: true, coordinationRevision: 7 }
  const results = await Promise.all([confirmSession(db, 'session', opts), confirmSession(db, 'session', opts)])
  assert(created === 1 && results.filter(r => r.ok).length === 1, 'exactly one Zoom creation after approval')
 } finally {
  globalThis.fetch = previousFetch
  keys.forEach((key, i) => previous[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[i]!))
 }
})
