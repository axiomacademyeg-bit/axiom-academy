import { createClient } from 'npm:@supabase/supabase-js@2'
import { pushUser } from '../_shared/push.ts'
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const user = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user: me } } = await user.auth.getUser(); if (!me) return json({ error: 'unauthorized' }, 401)
  const body = await req.json().catch(() => ({})) as { kind?: string; other_student_id?: string; session_id?: string }
  if (!['request', 'accepted', 'group_invite'].includes(body.kind ?? '') || !body.other_student_id) return json({ error: 'bad_request' }, 400)
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')
  const { data: friendship } = await db.from('student_friendships').select('requester_id,addressee_id,status').or(`and(requester_id.eq.${me.id},addressee_id.eq.${body.other_student_id}),and(requester_id.eq.${body.other_student_id},addressee_id.eq.${me.id})`).maybeSingle()
  if (!friendship || (body.kind === 'request' && (friendship.status !== 'pending' || friendship.requester_id !== me.id)) || (body.kind === 'accepted' && (friendship.status !== 'accepted' || friendship.addressee_id !== me.id)) || (body.kind === 'group_invite' && friendship.status !== 'accepted')) return json({ error: 'not_found' }, 404)
  const recipient = friendship.requester_id === me.id ? friendship.addressee_id : friendship.requester_id
  const { data: profile } = await db.from('profiles').select('full_name').eq('id', me.id).maybeSingle()
  const first = String(profile?.full_name ?? 'A student').trim().split(/\s+/)[0]
  if (body.kind === 'group_invite') {
    // Only the booker of a live group session can invite, and only an accepted friend.
    const { data: sess } = await db.from('sessions').select('student_id,is_group,invite_code,status').eq('id', body.session_id ?? '').maybeSingle()
    if (!sess || sess.student_id !== me.id || !sess.is_group || !sess.invite_code || !['requested', 'scheduled'].includes(sess.status)) return json({ error: 'not_found' }, 404)
    const url = `/dashboard/join/${sess.invite_code}`
    await pushUser(db, recipient, { url, en: { title: 'Group class invite', body: `${first} invited you to a study session.` }, ar: { title: 'دعوة لحصة جماعية', body: `${first} دعاك لحصة مذاكرة جماعية.` } })
    return json({ ok: true })
  }
  await pushUser(db, recipient, body.kind === 'request' ? { url: '/dashboard/friends', en: { title: 'New friend request', body: `${first} sent you a friend request.` }, ar: { title: 'طلب صداقة جديد', body: `${first} بعتلك طلب صداقة.` } } : { url: '/dashboard/friends', en: { title: 'Friend request accepted', body: `${first} accepted your friend request.` }, ar: { title: 'تم قبول طلب الصداقة', body: `${first} قبل طلب الصداقة.` } })
  return json({ ok: true })
})
