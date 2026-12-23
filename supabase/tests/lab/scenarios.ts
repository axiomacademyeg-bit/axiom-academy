// Session scenarios, end to end on a local copy: real SQL (every migration + triggers), the real shared code,
// WhatsApp / Zoom / email replaced by a recorder. Run through scenarios.sh. Nothing leaves this computer.
import pg from 'npm:pg@8'

for (const [k, v] of Object.entries({ SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', WHATSAPP_TOKEN: 'x', WHATSAPP_PHONE_ID: '1',
  ADMIN_WHATSAPP: '201000000001', ZOOM_ACCOUNT_ID: 'x', ZOOM_CLIENT_ID: 'x', ZOOM_CLIENT_SECRET: 'x', RESEND_API_KEY: 'x', GEMINI_API_KEY: 'x', ANTHROPIC_API_KEY: 'x' })) Deno.env.set(k, v)

type Sent = { to: string; text: string }
const sent: Sent[] = []
const emails: { to: string[]; subject: string; html: string }[] = []
const real = globalThis.fetch
globalThis.fetch = (async (i: any, o: any) => {
  const url = String(i?.url ?? i)
  if (url.startsWith('http://127.0.0.1:54321')) return real(i, o)
  const body = typeof o?.body === 'string' ? o.body : ''
  if (url.includes('graph.facebook.com')) {
    try {
      const b = JSON.parse(body)
      const text = b.text?.body ?? b.interactive?.body?.text ?? (b.template ? `[${b.template.name}] ${JSON.stringify(b.template.components ?? [])}` : body)
      if (b.to) sent.push({ to: String(b.to), text: String(text) })
    } catch { /* not a send */ }
    return Response.json({ messages: [{ id: `wamid.lab.${sent.length}.${Date.now()}` }], data: [] })
  }
  if (url.includes('api.resend.com')) { try { emails.push(JSON.parse(body)) } catch { /* not json */ } return Response.json({ id: 'email-lab' }) }
  if (url.includes('zoom.us/oauth')) return Response.json({ access_token: 'x' })
  if (url.includes('oauth2.googleapis.com/token')) return Response.json({ access_token: 'drive-lab' })
  if (url.includes('api.zoom.us')) return new Response(null, { status: 204 })
  if (url.includes('generativelanguage')) return Response.json({ candidates: [{ content: { parts: [{ text: '{"verdict":"clean"}' }] } }] })
  return Response.json({ id: 'x' })
}) as typeof fetch

const pool = new pg.Pool({ host: '127.0.0.1', port: 55488, user: 'postgres', database: 'postgres', max: 4 })
const q = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows
const { createClient } = await import('npm:@supabase/supabase-js@2')
const db = createClient('http://127.0.0.1:54321', 'service', { auth: { persistSession: false } }) as any

const ST = '11111111-1111-4111-8111-111111111111', TU = '22222222-2222-4222-8222-222222222222', AD = '33333333-3333-4333-8333-333333333333'
const FR = 'f0000000-0000-4000-8000-000000000001'
const P = { student: '201000000011', tutor: '201000000022', admin: '201000000001', friend: '201000000055' }
const M = 60_000
const iso = (ms: number) => new Date(ms).toISOString()
const [{ id: SUB }] = await q('select id from subjects limit 1')
await q(`insert into auth.users(id,aud,role,email,raw_user_meta_data,created_at) values ($1,'authenticated','authenticated','friend@local.test','{"full_name":"Laila Friend"}',now()) on conflict do nothing`, [FR])
await q(`insert into profiles(id,email,full_name) values ($1,'friend@local.test','Laila Friend') on conflict (id) do nothing`, [FR])
await q(`alter table profiles disable trigger user`)
await q(`update profiles set phone=$2, full_name='Laila Friend' where id=$1`, [FR, P.friend])
await q(`update profiles set timezone=null where id=$1`, [ST])
await q(`alter table profiles enable trigger user`)

/** A session row exactly as the test needs it (triggers off for the setup only). */
async function mk(f: Record<string, unknown>) {
  const id = crypto.randomUUID()
  const row: Record<string, unknown> = { id, student_id: ST, tutor_id: TU, subject_id: SUB, duration: 60, ...f }
  const ks = Object.keys(row)
  const c = await pool.connect()
  try {
    await c.query('set session_replication_role = replica')
    await c.query(`insert into sessions(${ks.join(',')}) values (${ks.map((_, i) => `$${i + 1}`).join(',')})`, ks.map((k) => row[k]))
  } finally { await c.query('set session_replication_role = origin'); c.release() }
  return id
}
const confirmed = (startsAt: number, extra: Record<string, unknown> = {}) => ({ status: 'scheduled', schedule_state: 'confirmed', admin_approval_status: 'APPROVED', admin_approved_by: AD,
  admin_approved_at: iso(Date.now() - 86400e3), admin_approval_revision: 1, payment_state: 'paid', payment_amount: 500, starts_at: iso(startsAt), ...extra })
async function as(uid: string, sql: string, args: unknown[]) {
  const c = await pool.connect()
  try {
    await c.query('begin'); await c.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })])
    await c.query(sql, args); await c.query('commit')
  } catch (e) { await c.query('rollback'); throw e } finally {
    await c.query(`select set_config('request.jwt.claims','{}',false)`) // the local auth.uid() stub cannot read the '' a finished local setting leaves behind
    c.release()
  }
}
const one = async (id: string) => (await q('select * from sessions where id=$1', [id]))[0]
const to = (n: string) => sent.filter((m) => m.to === n)
const logged = async (re: string, since: number) => (await q(`select body from assistant_log where created_at >= $1 and body ~ $2`, [iso(since), re])).length

const results: { name: string; ok: boolean; why: string }[] = []
async function scenario(name: string, fn: () => Promise<void>) {
  const before = sent.length
  try { await fn(); results.push({ name, ok: true, why: '' }) } catch (e) { results.push({ name, ok: false, why: (e as Error).message + (Deno.env.get('STACK') ? '\n' + (e as Error).stack : '') }) }
  const who = (n: string) => n === P.student ? 'student' : n === P.tutor ? 'tutor' : n === P.admin ? 'admin' : n === P.friend ? 'friend' : n
  const out = sent.slice(before).map((m) => `   → ${who(m.to)}: ${m.text.replace(/\s+/g, ' ').slice(0, 110)}`)
  const r = results.at(-1)!
  console.log(`${r.ok ? '✅' : '❌'} ${name}${r.why ? '  — ' + r.why : ''}`)
  if (out.length) console.log(out.join('\n'))
}
function check(cond: unknown, msg: string) { if (!cond) throw new Error(msg) }

const dis = await import('../../functions/_shared/session-disruption.ts')
const rec = await import('../../functions/_shared/recording-notifications.ts')
const cancel = await import('../../functions/_shared/session-cancel.ts')
const follow = await import('../../functions/_shared/session-followups.ts')
const life = await import('../../functions/_shared/session-lifecycle.ts')
const problem = await import('../../functions/_shared/student-problem.ts')
const now = Date.now()

await scenario('Reschedule: old Zoom history does not end or judge the new time; reminders start over', async () => {
  const id = await mk(confirmed(now - 3 * 60 * M, { zoom_meeting_id: 'm-old', watchdog_alerted_at: iso(now - 2 * 60 * M), notes_asked_at: iso(now - 2 * 60 * M), reminder_sent_at: iso(now - 3 * 60 * M) }))
  await q(`insert into session_meetings(meeting_id,session_id,part,started_at,ended_at) values ('m-old',$1,1,$2,$3)`, [id, iso(now - 180 * M), iso(now - 170 * M)])
  await q(`insert into session_events(dedupe_key,session_id,meeting_id,kind,at) values ($1,$2,'m-old','meeting.started',$3),($4,$2,'m-old','meeting.ended',$5)`, ['s' + id, id, iso(now - 180 * M), 'e' + id, iso(now - 170 * M)])
  await q('update sessions set starts_at=$2 where id=$1', [id, iso(now + 10 * M)])
  const s = await one(id)
  check(!s.watchdog_alerted_at && !s.notes_asked_at && !s.reminder_sent_at, 'per-time stamps were not reset')
  const acts = await dis.evaluate(db, id, now + 15 * M)
  check(!acts.some((a: any) => ['finish', 'open'].includes(a.do)), `old meeting judged the new class: ${JSON.stringify(acts)}`)
  await rec.finalizeEndedSessions(db, now + 30 * M)
  check((await one(id)).status === 'scheduled', 'the new class was auto-completed from the old meeting')
})

await scenario('Student cancels a paid class (3 days ahead): credit, Zoom closed, tutor + student + admin told', async () => {
  const id = await mk(confirmed(now + 3 * 86400e3, { zoom_meeting_id: 'm-cancel', payment_amount: 600 }))
  const [{ free_session_credits: before }] = await q('select free_session_credits from profiles where id=$1', [ST])
  await as(ST, `update sessions set status='cancelled' where id=$1`, [id])
  const t0 = Date.now(); await cancel.handleCancellations(db)
  const s = await one(id)
  check(s.cancel_reason === 'student' && s.cancel_handled_at, `reason ${s.cancel_reason}`)
  const [{ free_session_credits: after }] = await q('select free_session_credits from profiles where id=$1', [ST])
  check(after === before + 1, `credit ${before} -> ${after}`)
  check((await q(`select 1 from zoom_revocations where meeting_id='m-cancel'`)).length === 1, 'Zoom meeting not queued for closing')
  check(to(P.student).some((m) => m.text.includes('رصيد')), 'student not told about the credit')
  check(to(P.tutor).some((m) => m.text.includes('اتلغت')), 'tutor not told')
  check(await logged('حصة اتلغت', t0) === 1, 'admin not told')
  await cancel.handleCancellations(db)
  const [{ free_session_credits: again }] = await q('select free_session_credits from profiles where id=$1', [ST])
  check(again === after, 'credit given twice')
})

await scenario('Student cancels less than 24 hours before a confirmed class: refused', async () => {
  const id = await mk(confirmed(now + 5 * 60 * M))
  let refused = false
  try { await as(ST, `update sessions set status='cancelled' where id=$1`, [id]) } catch (e) { refused = String(e).includes('late_cancel') }
  check(refused, 'late cancel was allowed')
})

await scenario('Admin cancels from the dashboard: student + tutor told, reason "admin"', async () => {
  const id = await mk(confirmed(now + 2 * 86400e3, { payment_state: 'pay_later' }))
  await as(AD, `update sessions set status='cancelled' where id=$1`, [id])
  await cancel.handleCancellations(db)
  const s = await one(id)
  check(s.cancel_reason === 'admin', `reason ${s.cancel_reason}`)
  check(to(P.student).some((m) => m.text.includes('للأسف')), 'student not told')
})

await scenario('A request whose time passed before it was confirmed is cancelled and the student is told', async () => {
  const id = await mk({ status: 'requested', tutor_id: null, starts_at: iso(now - 5 * M), payment_state: 'none' })
  await cancel.expireStaleRequests(db)
  check((await one(id)).cancel_reason === 'expired', 'not expired')
  await cancel.handleCancellations(db)
  check(to(P.student).some((m) => m.text.includes('عدّى')), 'student not told')
})

await scenario('A confirmed class is never expired', async () => {
  const id = await mk(confirmed(now - 5 * M))
  await cancel.expireStaleRequests(db)
  check((await one(id)).status === 'scheduled', 'confirmed class was cancelled')
  await q('delete from sessions where id=$1', [id]) // keep it out of the link scenarios below
})

await scenario('Approved late (20 min after start): Zoom links still go out', async () => {
  const id = await mk(confirmed(now - 20 * M, { zoom_meeting_id: '81234567890', zoom_link: 'https://zoom.us/j/81234567890', student_join_url: 'https://zoom.us/w/81234567890?tk=s', tutor_join_url: 'https://zoom.us/w/81234567890?tk=t' }))
  const b = sent.length
  await life.dispatchZoomLinks(db, { nowMs: now })
  check((await one(id)).reminder_sent_at, 'links never dispatched')
  const out = sent.slice(b)
  check(out.some((m) => m.to === P.student && m.text.includes('81234567890?tk=s')) && out.some((m) => m.to === P.tutor && m.text.includes('81234567890?tk=t')), 'a side got no link')
})

await scenario('No Zoom link for the student: admin is told before the class', async () => {
  const t0 = Date.now()
  await mk(confirmed(now + 3 * M, { tutor_join_url: 'https://zoom.us/w/8123?tk=t', zoom_link: null, student_join_url: null }))
  await life.dispatchZoomLinks(db, { nowMs: now })
  check(await logged('no Zoom link for the student', t0) >= 1, 'admin not told')
})

await scenario('Student time zone missing: messages use Cairo time, not Qatar', async () => {
  const id = await mk(confirmed(Date.parse('2026-12-24T14:00:00Z'), {}))
  await q('update sessions set student_timezone=null where id=$1', [id])
  const b = sent.length
  await life.sendReadinessReminders(db, { sessionId: id, force: true })
  const msg = sent.slice(b).find((m) => m.to === P.student)?.text ?? ''
  check(/4:00|٤:٠٠|16:00/.test(msg) && !/5:00|٥:٠٠|17:00/.test(msg), `student saw: ${msg.slice(0, 80)}`)
})

await scenario('Group class: a friend joining on Zoom counts as the student side (no "unknown person" alert)', async () => {
  const id = await mk(confirmed(now - 5 * M, { is_group: true, group_size: 2, zoom_meeting_id: 'm-group' }))
  await q(`insert into session_participants(session_id,student_id,pay_state) values ($1,$2,'paid'),($1,$3,'paid') on conflict do nothing`, [id, ST, FR])
  const z = (event: string, p: Record<string, unknown>) => dis.ingestZoom(db, { event, event_ts: now, payload: { object: { id: 'm-group', uuid: 'ug', start_time: iso(now - 5 * M), participant: p } } })
  await q(`insert into session_meetings(meeting_id,session_id,part) values ('m-group',$1,1) on conflict do nothing`, [id])
  await z('meeting.started', {})
  await z('meeting.participant_joined', { user_name: 'Karim Test', participant_uuid: 'pt', join_time: iso(now - 4 * M) })
  await z('meeting.participant_joined', { user_name: 'Laila Friend', participant_uuid: 'pf', join_time: iso(now - 3 * M) })
  const rows = await q(`select role from session_events where session_id=$1 and participant='pf' and kind='joined'`, [id])
  check(rows[0]?.role === 'student', `friend role ${rows[0]?.role}`)
  const acts = await dis.evaluate(db, id, now)
  check(!acts.some((a: any) => a.kind === 'unidentified'), 'unknown-person alert fired')
})

await scenario('Group class: friends get the shared meeting link, not the organizer\'s personal one', async () => {
  const id = await mk(confirmed(now + 4 * M, { is_group: true, group_size: 2, zoom_meeting_id: '8999', zoom_link: 'https://zoom.us/j/8999', student_join_url: 'https://zoom.us/w/8999?tk=ORGANIZER', tutor_join_url: 'https://zoom.us/w/8999?tk=t' }))
  await q(`insert into session_participants(session_id,student_id,pay_state) values ($1,$2,'paid'),($1,$3,'paid') on conflict do nothing`, [id, ST, FR])
  const b = sent.length
  await life.dispatchZoomLinks(db, { nowMs: now })
  const f = sent.slice(b).filter((m) => m.to === P.friend).map((m) => m.text).join(' ')
  check(/"8999"|zoom\.us\/j\/8999/.test(f) && !f.includes('ORGANIZER'), `friend got: ${f.slice(0, 300) || 'nothing'}`)
})

await scenario('Zoom ended 20 min ago, nobody pressed anything: class completes AND the tutor is asked for notes', async () => {
  const id = await mk(confirmed(now - 80 * M, { zoom_meeting_id: 'm-fin' }))
  await q(`insert into session_meetings(meeting_id,session_id,part,started_at,ended_at) values ('m-fin',$1,1,$2,$3)`, [id, iso(now - 80 * M), iso(now - 20 * M)])
  await q(`insert into session_events(dedupe_key,session_id,meeting_id,kind,at) values ($1,$2,'m-fin','meeting.ended',$3)`, ['f' + id, id, iso(now - 20 * M)])
  const b = sent.length
  await rec.finalizeEndedSessions(db, now)
  const s = await one(id)
  check(s.status === 'completed' && s.notes_asked_at, `status ${s.status}, notes asked ${s.notes_asked_at}`)
  check(sent.slice(b).some((m) => m.to === P.tutor), 'tutor not asked for notes')
})

await scenario('Notes reminders: 15, 30, 60 min (admin told at 60), then every 10 min; never twice; stop when notes arrive', async () => {
  const id = await mk({ ...confirmed(now - 3 * 60 * M), status: 'completed', finished_at: iso(now - 2 * 60 * M), notes_asked_at: iso(now - 16 * M) })
  const tut = () => to(P.tutor).filter((m) => m.text.includes('ملاحظات')).length
  const n0 = tut()
  await follow.notesReminders(db, now); await follow.notesReminders(db, now)
  check((await one(id)).notes_reminders === 1 && tut() === n0 + 1, 'reminder at 15 min missing or doubled')
  await q('update sessions set notes_asked_at=$2 where id=$1', [id, iso(now - 31 * M)]); await follow.notesReminders(db, now)
  const t0 = Date.now()
  await q('update sessions set notes_asked_at=$2 where id=$1', [id, iso(now - 61 * M)]); await follow.notesReminders(db, now)
  check((await one(id)).notes_reminders === 3 && await logged('ملاحظات الحصة بعد ساعة', t0) === 1, 'reminder/admin alert at 60 min')
  await q('update sessions set notes_asked_at=$2 where id=$1', [id, iso(now - 71 * M)]); await follow.notesReminders(db, now)
  await q('update sessions set notes_asked_at=$2 where id=$1', [id, iso(now - 79 * M)]); await follow.notesReminders(db, now)
  check((await one(id)).notes_reminders === 4, `every-10-minutes step wrong: ${(await one(id)).notes_reminders}`)
  await q('update sessions set notes_asked_at=$2, notes_received_at=now() where id=$1', [id, iso(now - 95 * M)]); await follow.notesReminders(db, now)
  check((await one(id)).notes_reminders === 4, 'reminded after notes arrived')
  check([0, 1, 2, 3, 4].map(follow.NOTES_REMINDER_MIN).join() === '15,30,60,70,80', 'schedule')
})

await scenario('Unpaid class 2 hours before start: admin told once, class not cancelled', async () => {
  const id = await mk({ status: 'requested', payment_state: 'link_sent', payment_amount: 400, starts_at: iso(now + 90 * M) })
  const t0 = Date.now()
  await follow.unpaidBeforeStart(db, now); await follow.unpaidBeforeStart(db, now)
  check(await logged('الدفع لسه ما خلصش', t0) === 1, 'admin alert missing or doubled')
  check((await one(id)).status === 'requested', 'class was cancelled')
})

await scenario('Student "I have a problem": admin + tutor told, class held, admin resolves, both told', async () => {
  const id = await mk(confirmed(now + 4 * M))
  const t0 = Date.now(), b = sent.length
  const r = await problem.reportStudentProblem(db, id)
  check(r.ok && r.first, 'not reported')
  check(sent.slice(b).some((m) => m.to === P.tutor && m.text.includes('مشكلة')), 'tutor not told')
  check(await logged('عندي مشكلة', t0) === 1, 'admin not told')
  const acts = await dis.evaluate(db, id, now + 25 * M)
  check(acts.length === 0, `class not held: ${JSON.stringify(acts)}`)
  const b2 = sent.length
  check((await problem.resolveStudentProblem(db, id, null)).ok, 'resolve failed')
  const out = sent.slice(b2)
  check(out.some((m) => m.to === P.student && m.text.includes('اتحلت')) && out.some((m) => m.to === P.tutor && m.text.includes('اتحلت')), 'both not told')
})

await scenario('"I have a problem" then the class is moved: the report does not block the new time', async () => {
  const id = await mk(confirmed(now + 4 * M))
  await problem.reportStudentProblem(db, id)
  await q('update sessions set starts_at=$2 where id=$1', [id, iso(now + 2 * 86400e3)])
  check((await q(`select 1 from session_incidents where session_id=$1 and status='open'`, [id])).length === 0, 'report still open after the move')
})

await scenario('Recording ready in a group class: the friend is told too', async () => {
  const id = await mk({ ...confirmed(now - 5 * 60 * M), status: 'completed', is_group: true, group_size: 2, finished_at: iso(now - 4 * 60 * M), recording_drive_id: 'drv-1' })
  await q(`insert into session_participants(session_id,student_id,pay_state) values ($1,$2,'paid'),($1,$3,'paid') on conflict do nothing`, [id, ST, FR])
  const b = sent.length
  await rec.notifyReadyRecordings(db, { now, sendEmail: async () => true, push: (async () => {}) as any })
  check(sent.slice(b).some((m) => m.to === P.friend), 'friend not told')
})


// ── Automatic substitute tutor (scenarios 27 / 47) ──
const sub = await import('../../functions/_shared/substitute.ts')
const buttons = await import('../../functions/_shared/session-buttons.ts')
const NT = '44444444-4444-4444-8444-444444444444', T3 = '55555555-5555-4555-8555-555555555555'
const P3 = '201000000066', PN = '201000000044'
await q(`insert into auth.users(id,aud,role,email,raw_user_meta_data,created_at) values ($1,'authenticated','authenticated','t3@local.test','{"full_name":"Hady Third"}',now()) on conflict do nothing`, [T3])
await q(`insert into profiles(id,email,full_name) values ($1,'t3@local.test','Hady Third') on conflict (id) do nothing`, [T3])
await q(`alter table profiles disable trigger user`)
await q(`update profiles set role='tutor', phone=$2 where id=$1`, [T3, P3])
await q(`alter table profiles enable trigger user`)
const [{ label: LABEL }] = await q(`select coalesce(nullif(course_code,''),title) label from subjects where id=$1`, [SUB])
/** Who teaches the lab course: Nour always; the third tutor only when a scenario says so. */
async function teach(nour: boolean, third: boolean, thirdTest = false) {
  await q(`insert into tutor_profile(tutor_id,courses,accepts_substitutes,is_test) values ($1,$2,$3,false) on conflict (tutor_id) do update set courses=$2, accepts_substitutes=$3, is_test=false`, [NT, [LABEL], nour])
  await q(`insert into tutor_profile(tutor_id,courses,accepts_substitutes,is_test) values ($1,$2,$3,$4) on conflict (tutor_id) do update set courses=$2, accepts_substitutes=$3, is_test=$4`, [T3, [LABEL], third, thirdTest])
}
const press = async (from: string, sessionId: string, choice: 'accept' | 'decline') => {
  const [qq] = await q(`select id from wa_questions where kind='sub_offer' and session_id=$1 and to_number=$2 order by created_at desc limit 1`, [sessionId, from])
  check(qq, `no offer buttons for ${from}`)
  return buttons.handlePress(db, { from, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: `q:${qq.id}:${choice}` } } }, { reply: async (to: string, _p: unknown, body: string) => { sent.push({ to, text: body }) } })
}

await scenario('Tutor can\'t make a confirmed class: matching free tutor is offered it, accepts by WhatsApp button, student told "same time, other tutor"', async () => {
  await teach(true, false)
  const id = await mk(confirmed(now + 3 * 60 * M))
  const n0 = sent.length
  const r = await sub.startSubstitute(db, id, 'tutor_cancelled', 'عندي ظرف')
  check(r.ok && (r as any).offered === 1, `offered ${JSON.stringify(r)}`)
  const s0 = await one(id)
  check(s0.sub_state === 'searching' && s0.sub_old_tutor === TU && s0.sub_candidates.includes(NT) && !s0.sub_candidates.includes(TU), 'search not started right')
  check(sent.slice(n0).some((m) => m.to === PN && m.text.includes('حصة بديلة')), 'Nour not offered')
  check(!sent.slice(n0).some((m) => m.to === P.tutor && m.text.includes('حصة بديلة')), 'the tutor who cancelled was offered his own class')
  check((await sub.openOffersFor(db, NT)).some((o: any) => o.id === id), 'offer missing on Nour\'s dashboard')
  await press(PN, id, 'accept')
  const s = await one(id)
  check(s.tutor_id === NT && s.sub_state === 'found' && s.status === 'scheduled', `after accept tutor=${s.tutor_id} state=${s.sub_state} status=${s.status}`)
  check(sent.slice(n0).some((m) => m.to === P.student && m.text.includes('مدرّس تاني')), 'student not told about the new tutor')
  check(sent.slice(n0).some((m) => m.to === PN && m.text.includes('بقت معاك')), 'new tutor not confirmed')
  check(!(await sub.openOffersFor(db, NT)).length, 'offer still open after accept')
  check(sent.slice(n0).some((m) => m.to === P.tutor && m.text.includes('لقينا مدرّس بديل')), 'the tutor who dropped out was not told a replacement was found')
})

await scenario('Two tutors accept at once: exactly one gets the class, the other is told it is taken', async () => {
  await teach(true, true)
  const id = await mk(confirmed(now + 4 * 60 * M))
  await sub.startSubstitute(db, id, 'tutor_cancelled')
  const [a, b] = await Promise.all([sub.acceptSubstitute(db, id, NT), sub.acceptSubstitute(db, id, T3)])
  check([a.ok, b.ok].filter(Boolean).length === 1, `winners ${a.ok} ${b.ok}`)
  const loser = a.ok ? b : a
  check((loser as any).error === 'taken', `loser error ${(loser as any).error}`)
  const s = await one(id)
  check(s.tutor_id === (a.ok ? NT : T3), 'wrong tutor on the class')
})

await scenario('Nobody accepts before the deadline: class cancelled (reason tutor), student credited + apologised to, old tutor not messaged', async () => {
  await teach(true, false)
  const id = await mk(confirmed(now + 3 * 60 * M, { payment_amount: 450 }))
  await sub.startSubstitute(db, id, 'tutor_cancelled')
  const [{ free_session_credits: before }] = await q('select free_session_credits from profiles where id=$1', [ST])
  check(await sub.substituteTick(db, now + 30 * M) === 0, 'search ended early')
  await sub.substituteTick(db, now + 61 * M)
  const n0 = sent.length
  await cancel.handleCancellations(db)
  const s = await one(id)
  check(s.status === 'cancelled' && s.cancel_reason === 'tutor' && s.sub_state === 'failed', `status ${s.status} reason ${s.cancel_reason} sub ${s.sub_state}`)
  const [{ free_session_credits: after }] = await q('select free_session_credits from profiles where id=$1', [ST])
  check(after === before + 1, `credit ${before} -> ${after}`)
  check(sent.slice(n0).some((m) => m.to === P.student && m.text.includes('اعتذر')), 'student not told the tutor dropped out')
  check(sent.filter((m) => m.to === P.tutor && m.text.includes('ما لقيناش مدرّس بديل')).length === 1, 'the tutor who dropped out was not told (once) that the class is off')
})

await scenario('Tutor cancels 15 minutes before the start: no search, class cancelled at once with a credit', async () => {
  await teach(true, false)
  const id = await mk(confirmed(now + 15 * M))
  const n0 = sent.length
  const r = await sub.startSubstitute(db, id, 'tutor_cancelled')
  check((r as any).cancelled, `result ${JSON.stringify(r)}`)
  check(!sent.slice(n0).some((m) => m.text.includes('حصة بديلة')), 'offers sent too close to the start')
  const s = await one(id)
  check(s.status === 'cancelled' && s.cancel_reason === 'tutor', `status ${s.status} ${s.cancel_reason}`)
})

await scenario('Everyone offered says no: the next matching tutor is offered it', async () => {
  await teach(true, false)
  const id = await mk(confirmed(now + 5 * 60 * M))
  await sub.startSubstitute(db, id, 'tutor_cancelled')
  await teach(true, true)  // the third tutor registers the course while the search runs
  const n0 = sent.length
  await press(PN, id, 'decline')
  const s = await one(id)
  check(s.sub_declined.includes(NT) && s.sub_candidates.includes(T3) && s.sub_state === 'searching', `declined ${s.sub_declined} cands ${s.sub_candidates}`)
  check(sent.slice(n0).some((m) => m.to === P3 && m.text.includes('حصة بديلة')), 'next tutor not offered')
  check(!(await sub.openOffersFor(db, NT)).length, 'declined offer still on Nour\'s dashboard')
  await press(P3, id, 'accept')
  check((await one(id)).tutor_id === T3, 'third tutor did not get the class')
})

await scenario('A test tutor is never offered a real class (and a test class never goes to a real tutor)', async () => {
  await teach(false, true, true)
  const real = await mk(confirmed(now + 6 * 60 * M))
  const rest = async (id: string) => (await db.from('sessions').select('*').eq('id', id).single()).data  // as production reads it
  const c1 = await sub.candidateTutors(db, await rest(real), [TU])
  check(!c1.some((t: any) => t.id === T3), 'test tutor offered a real class')
  await teach(true, true, true)
  const test = await mk(confirmed(now + 6 * 60 * M, { is_test: true }))
  const c2 = await sub.candidateTutors(db, await rest(test), [TU])
  check(!c2.some((t: any) => t.id === NT) && c2.some((t: any) => t.id === T3), `test class candidates ${c2.map((t: any) => t.full_name)}`)
})

await scenario('A tutor busy at that time is not offered; a removed tutor\'s class searches the same way', async () => {
  await teach(true, true)
  const busyAt = now + 7 * 60 * M
  await mk(confirmed(busyAt + 15 * M, { tutor_id: NT }))
  const id = await mk(confirmed(busyAt))
  const r = await sub.startSubstitute(db, id, 'tutor_removed')
  const s = await one(id)
  check(r.ok && !s.sub_candidates.includes(NT) && s.sub_candidates.includes(T3) && s.sub_reason === 'tutor_removed', `cands ${s.sub_candidates}`)
})

// ── Tutor never joins (scenario 33) ──
async function absentClass(mid: string) {
  const S = Date.now() - 16 * M
  await teach(true, false)
  const id = await mk(confirmed(S, { zoom_meeting_id: mid, zoom_link: `https://zoom.us/j/${mid}`, student_join_url: `https://zoom.us/w/${mid}?tk=s`, tutor_join_url: `https://zoom.us/w/${mid}?tk=t`, links_dispatched_at: iso(S - 5 * M) }))
  await q(`insert into session_events(dedupe_key,session_id,meeting_id,kind,at) values ($1,$2,$3,'meeting.started',$4)`, ['st' + id, id, mid, iso(S)])
  await q(`insert into session_events(dedupe_key,session_id,meeting_id,kind,role,participant,at) values ($1,$2,$3,'joined','student','stu',$4)`, ['sj' + id, id, mid, iso(S + M)])
  await dis.evaluate(db, id, S + 10 * M)
  await dis.evaluate(db, id, S + 15 * M)
  return { id, S }
}
const pressStudent = async (sessionId: string, choice: string) => {
  const [qq] = await q(`select id from wa_questions where kind='tutor_absent' and session_id=$1 order by created_at desc limit 1`, [sessionId])
  check(qq, 'student got no wait/cancel buttons')
  return buttons.handlePress(db, { from: P.student, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: `q:${qq.id}:${choice}` } } }, { reply: async (to: string, _p: unknown, body: string) => { sent.push({ to, text: body }) } })
}

await scenario('Tutor never joins, student presses "wait": +15 more minutes, then cancelled with a credit; student, tutor and admin told', async () => {
  await cancel.handleCancellations(db)  // settle earlier scenarios' cancellations so the credit count is this class's alone
  const n0 = sent.length
  const [{ free_session_credits: before }] = await q('select free_session_credits from profiles where id=$1', [ST])
  const { id, S } = await absentClass('m-absent1')
  check(sent.slice(n0).some((m) => m.to === P.tutor && m.text.includes('ماانضمّتش')), 'tutor not reminded at +10')
  check(sent.slice(n0).some((m) => m.to === P.student && m.text.includes('المدرّس لسه ما دخلش')), 'student not asked at +15')
  await pressStudent(id, 'wait')
  check(sent.some((m) => m.to === P.student && m.text.includes('ربع ساعة كمان')), 'wait not acknowledged')
  await dis.evaluate(db, id, S + 30 * M)
  check((await one(id)).status === 'scheduled', 'cancelled although the student chose to wait')
  await dis.evaluate(db, id, Date.now() + 16 * M)
  const s = await one(id)
  check(s.status === 'cancelled' && s.cancel_reason === 'tutor_absent' && s.cancel_handled_at, `status ${s.status} reason ${s.cancel_reason} handled ${s.cancel_handled_at}`)
  const [{ free_session_credits: after }] = await q('select free_session_credits from profiles where id=$1', [ST])
  check(after === before + 1, `credit ${before} -> ${after}`)
  check(sent.slice(n0).some((m) => m.to === P.student && m.text.includes('المدرّس ما دخلش')), 'student not told the class is cancelled')
  check(sent.slice(n0).some((m) => m.to === P.tutor && m.text.includes('اتلغت لأنك ما دخلتش')), 'absent tutor not told')
  check(await logged('المدرّس ما دخلش', S) >= 1, 'admin not told')
})

await scenario('Tutor never joins, student presses "cancel": cancelled at once; tutor joining later changes nothing', async () => {
  const { id } = await absentClass('m-absent2')
  await pressStudent(id, 'cancel')
  const s = await one(id)
  check(s.status === 'cancelled' && s.cancel_reason === 'tutor_absent', `status ${s.status} ${s.cancel_reason}`)
  check(!(await q(`select 1 from session_incidents where session_id=$1 and status='open'`, [id])).length, 'incident left open')
})

await scenario('Tutor joins at +20 after the student was asked: class goes on, nothing cancelled', async () => {
  const { id, S } = await absentClass('m-absent3')
  await q(`insert into session_events(dedupe_key,session_id,meeting_id,kind,role,participant,at) values ($1,$2,'m-absent3','joined','tutor','tut',$3)`, ['tj' + id, id, iso(S + 20 * M)])
  await dis.evaluate(db, id, S + 20 * M)
  await dis.evaluate(db, id, S + 31 * M)
  check((await one(id)).status === 'scheduled', 'cancelled although the tutor came')
})

// ── Nobody answered the tutor offer (scenario 9) ──
const coord = await import('../../functions/_shared/session-coordination.ts')
const sessionsMod = await import('../../functions/_shared/sessions.ts')
await scenario('Offer expires with no answer: auto-offered to the next matching tutors (2 rounds, nobody twice), then the admin picks', async () => {
  await teach(true, true)
  // 6 h out: under 12 h so Cairo quiet hours (23:00-08:00) never pause the expiry, over 3 h so rounds still run.
  const id = await mk({ status: 'requested', tutor_id: null, starts_at: iso(now + 6 * 3600e3) })
  const a = await sessionsMod.assignSessionTutor(db, id, { tutorIds: [TU] })
  check(a.ok, `first offer ${JSON.stringify(a)}`)
  const expire = async () => { await q(`update sessions set offer_expires_at=$2 where id=$1`, [id, iso(Date.now() - M)]); await coord.checkTutorOfferSla(db) }
  const t0 = Date.now()
  await expire()
  let s = await one(id)
  check(s.lifecycle_state === 'TUTOR_OFFERED' && s.auto_offer_rounds === 1, `round 1: ${s.lifecycle_state} rounds ${s.auto_offer_rounds}`)
  check(!s.candidate_tutor_ids.includes(TU) && s.candidate_tutor_ids.includes(NT) && s.candidate_tutor_ids.includes(T3), `round 1 candidates ${s.candidate_tutor_ids}`)
  check(await logged('اتعرض تلقائي على مدرسين تانيين', t0) === 1, 'admin not told about the automatic round')
  check(await logged('Priority Alert', t0) === 0, 'priority alert sent although the request was re-offered')
  await expire()
  s = await one(id)
  check(s.lifecycle_state === 'OFFER_EXPIRED' && s.auto_offer_rounds === 1, `nobody left: ${s.lifecycle_state} rounds ${s.auto_offer_rounds}`)
  check(await logged('Priority Alert', t0) === 1, 'admin not alerted when nobody is left')
  check([TU, NT, T3].every((x) => s.offered_tutor_ids.includes(x)), `offered ${s.offered_tutor_ids}`)
})

await scenario('Offer expires less than 3 hours before the class: no automatic round, admin alerted at once', async () => {
  await teach(true, false)
  const id = await mk({ status: 'requested', tutor_id: null, starts_at: iso(now + 150 * M) })
  await sessionsMod.assignSessionTutor(db, id, { tutorIds: [TU] })
  const t0 = Date.now()
  await q(`update sessions set offer_expires_at=$2 where id=$1`, [id, iso(Date.now() - M)]); await coord.checkTutorOfferSla(db)
  const s = await one(id)
  check(s.lifecycle_state === 'OFFER_EXPIRED' && s.auto_offer_rounds === 0, `${s.lifecycle_state} ${s.auto_offer_rounds}`)
  check(await logged('الوقت قليل', t0) === 1, 'admin alert does not say why')
})

// ── WhatsApp could not deliver (scenarios 50 / 7) ──
const delivery = await import('../../functions/_shared/whatsapp-delivery.ts')
const messaging = await import('../../functions/_shared/session-messaging.ts')
await scenario('WhatsApp fails to deliver a class update: same text by email, student flagged in the CRM, admin told; flag clears when WhatsApp works again', async () => {
  const [{ email }] = await q('select email from profiles where id=$1', [ST])
  const e0 = emails.length, t0 = Date.now()
  const r = await messaging.sendSessionUpdate(db, P.student, 'student', '⏰ حصة Thermodynamics بدأت\nالرابط: https://zoom.us/w/1?tk=s', [{ name: 'session_live_update', params: ['Thermodynamics', 'x'] }])
  check(r.id, 'message not sent')
  await delivery.recordWhatsAppDelivery(db, { id: r.id, status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: P.student, errors: [{ code: 131026, title: 'Message undeliverable' }] }, '1')
  const [p] = await q('select whatsapp_failed_at, whatsapp_fail_reason from profiles where id=$1', [ST])
  check(p.whatsapp_failed_at && String(p.whatsapp_fail_reason).includes('131026'), `not flagged: ${JSON.stringify(p)}`)
  const mail = emails.slice(e0)
  check(mail.length === 1 && mail[0].to[0] === email && mail[0].html.includes('https://zoom.us/w/1?tk=s'), `email ${JSON.stringify(mail.map((m) => m.to))}`)
  check(await logged('Sent instead by email', t0) === 1, 'admin not told about the fallback')
  // the same failure receipt again: no second email
  await delivery.recordWhatsAppDelivery(db, { id: r.id, status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: P.student, errors: [{ code: 131026 }] }, '1')
  check(emails.length === e0 + 1, 'emailed twice for one failure')
  const r2 = await messaging.sendSessionUpdate(db, P.student, 'student', 'رسالة تانية', [{ name: 'session_live_update', params: ['x', 'y'] }])
  await delivery.recordWhatsAppDelivery(db, { id: r2.id, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: P.student }, '1')
  const [p2] = await q('select whatsapp_failed_at from profiles where id=$1', [ST])
  check(!p2.whatsapp_failed_at, 'flag not cleared after a delivered message')
})

await scenario('A tutor\'s WhatsApp fails: no email (only app notification + admin), tutor flagged', async () => {
  const e0 = emails.length
  const r = await messaging.sendSessionUpdate(db, P.tutor, 'tutor', 'تحديث حصة', [{ name: 'session_live_update', params: ['x', 'y'] }])
  await delivery.recordWhatsAppDelivery(db, { id: r.id, status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: P.tutor, errors: [{ code: 131049 }] }, '1')
  check(emails.length === e0, 'tutor was emailed')
  const [p] = await q('select whatsapp_failed_at from profiles where id=$1', [TU])
  check(p.whatsapp_failed_at, 'tutor not flagged')
  await q('update profiles set whatsapp_failed_at=null, whatsapp_fail_reason=null where id=$1', [TU])
})

// ── Duplicate payment receipt (scenario 15) ──
const pay = await import('../../functions/_shared/session-payment.ts')
await scenario('The same receipt image sent for a second class: rejected at once, student asked for the right one, admin told', async () => {
  const img = new TextEncoder().encode('fake receipt image bytes ' + Date.now())
  const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', img)), (b) => b.toString(16).padStart(2, '0')).join('')
  const first = await mk(confirmed(now + 4 * 86400e3, { payment_state: 'proof_submitted', payment_proof_hash: hex }))
  const second = await mk({ status: 'requested', starts_at: iso(now + 5 * 86400e3), payment_state: 'link_sent', payment_amount: 500 })
  const t0 = Date.now()
  const reply = await pay.receiveSessionReceipt(db, await one(second), { bytes: img, mime: 'image/png', name: 'r.png' })
  check(reply.includes('اتبعت قبل كده'), `reply ${reply}`)
  const s = await one(second)
  check(s.payment_state === 'rejected' && String(s.payment_reject_reason).startsWith('duplicate_receipt'), `${s.payment_state} ${s.payment_reject_reason}`)
  check(await logged('إيصال مكرر', t0) === 1, 'admin not told')
  // the same image again for the class it belongs to: acknowledged, nothing changes
  const again = await pay.receiveSessionReceipt(db, await one(first), { bytes: img, mime: 'image/png', name: 'r.png' })
  check(again.includes('وصلنا قبل كده') && (await one(first)).payment_state === 'proof_submitted', `same-class resend: ${again}`)
})

// ── Stalled time agreement / approval (scenarios 10, 11, 13) ──
await scenario('A proposed time nobody answers: the student is reminded at 1 h and 6 h, never twice, and a new proposal starts over', async () => {
  const id = await mk({ status: 'requested', starts_at: iso(now + 3 * 86400e3), lifecycle_state: 'SLOT_NEGOTIATING' })
  await q(`insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision,state,updated_at) values ($1,$2,$3,$4,'student',3,'open',$5)`, [id, TU, ST, iso(now + 3 * 86400e3), iso(now - 30 * M)])
  const k = async () => Number((await q(`select nudges from session_coordination where session_id=$1 and nudged_revision=revision`, [id]))[0]?.nudges ?? 0)
  const asked = (to: string) => sent.filter((m) => m.to === to && m.text.includes('لسه مستنيين ردك')).length
  await follow.coordinationNudges(db, now)
  check(await k() === 0, 'reminded before an hour')
  const s0 = asked(P.student)
  await follow.coordinationNudges(db, now + 31 * M)
  check(await k() === 1 && asked(P.student) > s0, 'no reminder at 1 h')
  await follow.coordinationNudges(db, now + 40 * M)
  check(await k() === 1, 'reminded twice at 1 h')
  await follow.coordinationNudges(db, now + 6 * 60 * M)
  check(await k() === 2, 'no reminder at 6 h')
  await follow.coordinationNudges(db, now + 11 * 60 * M)
  check(await k() === 2, 'a third reminder')
  // the tutor answers with a new time: now the tutor is waited for, from zero
  await q(`update session_coordination set revision=4, expected_party='tutor', updated_at=$2 where session_id=$1`, [id, iso(now)])
  const t0 = asked(P.tutor)
  await follow.coordinationNudges(db, now + 61 * M)
  check(await k() === 1 && asked(P.tutor) > t0, 'tutor not reminded after the new proposal')
  // an offer still waiting for a tutor is the offer engine's job, not a reminder
  const off = await mk({ status: 'requested', starts_at: iso(now + 3 * 86400e3), lifecycle_state: 'TUTOR_OFFERED' })
  await q(`insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision,state,updated_at) values ($1,$2,$3,$4,'tutor',1,'open',$5)`, [off, TU, ST, iso(now + 3 * 86400e3), iso(now - 2 * 60 * M)])
  await follow.coordinationNudges(db, now)
  check(!(await q(`select 1 from session_coordination where session_id=$1 and nudges>0`, [off])).length, 'reminded an unaccepted offer')
})

await scenario('An agreed class waits for the admin: reminders at 30 min and 2 h, then quiet', async () => {
  const id = await mk({ status: 'requested', starts_at: iso(now + 2 * 86400e3), lifecycle_state: 'PENDING_ADMIN_APPROVAL', admin_approval_status: 'PENDING' })
  await q(`insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision,state,agreed_at) values ($1,$2,$3,$4,'tutor',2,'agreed',$5)`, [id, TU, ST, iso(now + 2 * 86400e3), iso(now - 10 * M)])
  const t0 = Date.now()
  await follow.approvalNudges(db, now)
  check(await logged('مستنية موافقتك', t0) === 0, 'too early')
  await follow.approvalNudges(db, now + 21 * M)
  check(await logged('مستنية موافقتك', t0) === 1, 'no reminder at 30 min')
  await follow.approvalNudges(db, now + 25 * M)
  await follow.approvalNudges(db, now + 111 * M)
  check(await logged('مستنية موافقتك', t0) === 2, 'no second reminder at 2 h')
  await follow.approvalNudges(db, now + 600 * M)
  check(await logged('مستنية موافقتك', t0) === 2, 'more than two reminders')
})

// ── Urgent booking (scenario 2) ──
const intake = await import('../../functions/_shared/session-intake.ts')
await scenario('A booking for 2 hours from now reaches the admin as urgent; one 3 days away stays a normal booking', async () => {
  await q(`update sessions set request_alerted_at=now() where status='requested' and request_alerted_at is null`)
  const soon = await mk({ status: 'requested', starts_at: iso(Date.now() + 2 * 3600e3), created_at: iso(Date.now() - 5 * M) })
  const later = await mk({ status: 'requested', starts_at: iso(Date.now() + 3 * 86400e3), created_at: iso(Date.now() - 5 * M) })
  const t0 = Date.now()
  await intake.alertNewRequests(db, (x: string) => x)
  check(await logged('حجز عاجل', t0) === 1, 'no urgent card')
  check(await logged('حجز جديد', t0) === 1, 'the far booking was not a normal card')
  check((await one(soon)).request_alerted_at && (await one(later)).request_alerted_at, 'not marked alerted')
})

// ── Deleted account (scenario 48) ──
await scenario('A student who deleted their account: the tutor hears the class is cancelled, a classmate hears they took over a group class, the admin gets both', async () => {
  const sid = crypto.randomUUID(), gid = crypto.randomUUID()
  await q(`insert into account_deletion_notices(session_id,ref,kind,student_name,tutor_id,subject,starts_at,status,payment_state) values ($1,9101,'cancelled','Leaving',$2,'Thermo',$3,'scheduled','paid')`, [sid, TU, iso(Date.now() + 2 * 86400e3)])
  await q(`insert into account_deletion_notices(session_id,ref,kind,student_name,tutor_id,new_owner,subject,starts_at,status) values ($1,9102,'handed_over','Leaving',$2,$3,'Thermo',$4,'scheduled')`, [gid, TU, ST, iso(Date.now() + 3 * 86400e3)])
  const t0 = Date.now()
  await follow.accountDeletionNotices(db)
  check(sent.some((m) => m.to === P.tutor && m.text.includes('S-9101') && m.text.includes('قفل حسابه')), 'tutor not told')
  check(!sent.some((m) => m.to === P.tutor && m.text.includes('Leaving')), 'tutor got the student name')
  check(sent.some((m) => m.to === P.student && m.text.includes('بقيت المسؤول')), 'new organiser not told')
  check(await logged('حصته اتلغت', t0) === 1 && await logged('حصته الجماعية اتنقلت', t0) === 1, 'admin cards missing')
  check(await logged('قرر لو هترجع الفلوس', t0) === 1, 'paid class not flagged')
  await follow.accountDeletionNotices(db)
  check(await logged('قفل حسابه', t0) === 2, 'notices handled twice')
})

// ── Rating after the class (scenario 45) ──
await scenario('20 min after a class the student is asked once with a survey link; a weak class or tutor reaches the admin once after the survey settles, and again when it changes', async () => {
  await q(`update sessions set rating_asked_at=now() where rating_asked_at is null`)
  const id = await mk({ status: 'completed', starts_at: iso(Date.now() - 90 * M), finished_at: iso(Date.now() - 25 * M) })
  const fresh = await mk({ status: 'completed', starts_at: iso(Date.now() - 70 * M), finished_at: iso(Date.now() - 5 * M) })
  const asked = () => sent.filter((m) => m.to === P.student && m.text.includes('إيه رأيك في حصة')).length
  const a0 = asked()
  await follow.ratingAsks(db, Date.now())
  check(asked() === a0 + 1, 'student not asked (or asked for the class that just ended)')
  check(!(await one(fresh)).rating_asked_at, 'asked before 20 minutes')
  await follow.ratingAsks(db, Date.now())
  check(asked() === a0 + 1, 'asked twice')
  const [qq] = await q(`select id from wa_questions where kind='rate_session' and session_id=$1 order by created_at desc limit 1`, [id])
  if (qq) {
    await buttons.handlePress(db, { from: P.student, type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: `q:${qq.id}:two` } } }, { reply: async (to: string, _p: unknown, body: string) => { sent.push({ to, text: body }) } })
  } else {
    await q(`insert into session_ratings(session_id,student_id,stars,source) values ($1,$2,2,'whatsapp')`, [id, ST])   // no open chat in the lab: the template link was sent instead
  }
  const [r] = await q(`select stars, source from session_ratings where session_id=$1 and student_id=$2`, [id, ST])
  check(r?.stars === 2, 'rating not saved')
  const [link] = await q(`select token from session_feedback_links where session_id=$1 and student_id=$2`, [id, ST])
  check(!!link && sent.some((m) => m.to === P.student && m.text.includes(`/rate/${link.token}`)), 'survey link not sent to the student')
  const t0 = Date.now(), later = () => Date.now() + 11 * M
  await follow.ratingAlerts(db)
  check(await logged('تقييم ضعيف', t0) === 0, 'alerted while the student may still be filling the survey')
  await follow.ratingAlerts(db, later())
  await follow.ratingAlerts(db, later())
  check(await logged('تقييم ضعيف', t0) === 1, 'admin not told exactly once')
  await q(`update session_ratings set comment='the tutor was 20 minutes late' where session_id=$1`, [id])
  await follow.ratingAlerts(db, later())
  check(await logged('the tutor was 20 minutes late', t0) === 1, 'changed comment did not reach the admin')
  // A good class but a weak tutor still reaches the admin, with the tutor details.
  await q(`update session_ratings set stars=5, comment=null, tutor_stars=1, again='no', improve='{punctual}', tutor_comment='always late' where session_id=$1`, [id])
  await follow.ratingAlerts(db, later())
  check(await logged('تقييم ضعيف للمدرّس', t0) === 1 && await logged('الالتزام بالميعاد', t0) === 1, 'weak tutor rating not sent with its details')
})

// ── Receipt amount (scenario 16) ──
await scenario('A receipt for 200 of 300 EGP: student told 100 is missing, the class still takes a receipt; the 100 receipt completes it; an overpayment is flagged', async () => {
  const realRead = pay.receiptAI.read
  const reads = [200, 100, 350]
  pay.receiptAI.read = async () => reads.shift() ?? null
  try {
    const id = await mk({ status: 'requested', starts_at: iso(now + 6 * 86400e3), payment_state: 'link_sent', payment_amount: 300 })
    const img1 = new TextEncoder().encode('short receipt ' + Date.now())
    const r1 = await pay.receiveSessionReceipt(db, await one(id), { bytes: img1, mime: 'image/png', name: 'a.png' })
    check(r1.includes('فاضل *100 جنيه*'), `short reply: ${r1}`)
    let s = await one(id)
    check(s.payment_state === 'proof_submitted' && s.payment_reject_reason === 'short_payment:200/300' && Number(s.payment_received_amount) === 200, `${s.payment_state} ${s.payment_reject_reason} ${s.payment_received_amount}`)
    check((await pay.sessionsAwaitingReceipt(db, ST)).some((x: { id: string }) => x.id === id), 'short class no longer takes a receipt')
    const again = await pay.receiveSessionReceipt(db, s, { bytes: img1, mime: 'image/png', name: 'a.png' })
    check(again.includes('وصلنا قبل كده') && again.includes('100'), `repeat: ${again}`)
    const r2 = await pay.receiveSessionReceipt(db, await one(id), { bytes: new TextEncoder().encode('rest ' + Date.now()), mime: 'image/png', name: 'b.png' })
    s = await one(id)
    check(r2.includes('وصلنا الإيصال') && s.payment_reject_reason === null && Number(s.payment_received_amount) === 300, `top-up: ${r2} ${s.payment_reject_reason} ${s.payment_received_amount}`)
    check(!(await pay.sessionsAwaitingReceipt(db, ST)).some((x: { id: string }) => x.id === id), 'complete class still asks for a receipt')
    const over = await mk({ status: 'requested', starts_at: iso(now + 7 * 86400e3), payment_state: 'link_sent', payment_amount: 300 })
    const t0 = Date.now()
    const r3 = await pay.receiveSessionReceipt(db, await one(over), { bytes: new TextEncoder().encode('over ' + Date.now()), mime: 'image/png', name: 'c.png' })
    check(r3.includes('*50 جنيه* زيادة'), `over reply: ${r3}`)
    check(await logged('زيادة 50 EGP', t0) >= 1, 'admin not shown the extra')
  } finally { pay.receiptAI.read = realRead }
})

// ── Template stopped by Meta (scenario 55) ──
await scenario('Meta pauses a template: admin told once, messages skip it and reach the student by email without marking their number, admin told when it is back', async () => {
  const tpl = await import('../../functions/_shared/session-templates.ts')
  Deno.env.set('WHATSAPP_WABA_ID', 'waba-lab')
  const uid = crypto.randomUUID()
  const PH = `2015${String(Date.now()).slice(-8)}`   // a number with no chat history
  await q(`insert into auth.users(id, email) values ($1, 'lab99@example.com')`, [uid])
  await q(`insert into profiles(id, role, full_name, email, phone) values ($1,'student','Lab Ninety','lab99@example.com',$2) on conflict (id) do update set phone=excluded.phone, email=excluded.email`, [uid, PH])
  try {
    const t0 = Date.now()
    await tpl.noteTemplateStatus(db, 'waba-lab', 'session_live_update', 'ar', 'PAUSED', 'LOW_QUALITY')
    await tpl.noteTemplateStatus(db, 'waba-lab', 'session_live_update', 'ar', 'PAUSED', 'LOW_QUALITY')
    check(await logged('قالب واتساب اتوقف', t0) === 1, 'admin not told exactly once')
    check((await tpl.unusableTemplates(db, ['session_live_update'])).has('session_live_update'), 'paused template still usable')
    const before = sent.length, mails = emails.length
    const r = await messaging.sendSessionUpdate(db, PH, 'student', 'Your class moved to 7 pm', [{ name: 'session_live_update', params: ['Math', 'Your class moved to 7 pm'] }])
    check(!r.id && !sent.slice(before).some((m) => m.to === PH), 'a paused template was still sent')
    check(emails.slice(mails).some((e) => JSON.stringify(e.to).includes('lab99@example.com') && String(e.html).includes('7 pm')), 'no email fallback')
    check(!(await q(`select whatsapp_failed_at from profiles where id=$1`, [uid]))[0].whatsapp_failed_at, 'the number was marked as failing')
    await tpl.noteTemplateStatus(db, 'waba-lab', 'session_live_update', 'ar', 'APPROVED')
    check(await logged('قالب واتساب رجع شغال', t0) === 1, 'recovery not told')
    check(!(await tpl.unusableTemplates(db, ['session_live_update'])).size, 'approved template still skipped')
  } finally {
    Deno.env.set('WHATSAPP_WABA_ID', '')
  }
})

// ── Drive filling up (scenario 57) ──
await scenario('Drive at 82% warns the admin once, 96% warns again, dropping to 60% resets so a later 85% warns again', async () => {
  await q(`update assistant_state set value='0' where key='drive_quota_alert'`)
  const G = 1024 ** 3
  const at = (pct: number) => async () => ({ usage: pct / 100 * 100 * G, limit: 100 * G })
  const t0 = Date.now()
  await follow.driveQuotaCheck(db, Date.now(), at(50))
  check(await logged('Google Drive', t0) === 0, 'warned at 50%')
  await follow.driveQuotaCheck(db, Date.now(), at(82))
  await follow.driveQuotaCheck(db, Date.now(), at(83))
  check(await logged('عدّى 80%', t0) === 1, '80% not warned exactly once')
  await follow.driveQuotaCheck(db, Date.now(), at(96))
  check(await logged('قرب يتملي', t0) === 1, '95% not warned')
  await follow.driveQuotaCheck(db, Date.now(), at(60))
  await follow.driveQuotaCheck(db, Date.now(), at(85))
  check(await logged('عدّى 80%', t0) === 2, 'did not warn again after space was freed')
})

// ── Exam-season load (scenario 56) ──
await scenario('100 booking requests at once: inserted with every trigger fast, and every one reaches the admin within a few minute-ticks', async () => {
  await q(`update sessions set request_alerted_at=now() where status='requested' and request_alerted_at is null`)
  const t0 = Date.now()
  const ids: string[] = []
  for (let b = 0; b < 10; b++) {
    await Promise.all(Array.from({ length: 10 }, async (_, i) => {
      const [r] = await q(`insert into sessions(student_id, subject_id, starts_at, duration, status, created_at) values ($1,$2,$3,60,'requested',$4) returning id`,
        [ST, SUB, iso(Date.now() + (3 + b) * 86400e3 + i * 3600e3), iso(Date.now() - 2 * M)])
      ids.push(r.id)
    }))
  }
  const insertMs = Date.now() - t0
  let ticks = 0, slowest = 0
  while (ticks < 30) {
    const left = Number((await q(`select count(*) from sessions where id = any($1) and request_alerted_at is null`, [ids]))[0].count)
    if (!left) break
    const s0 = Date.now()
    await intake.alertNewRequests(db, (x: string) => x)
    slowest = Math.max(slowest, Date.now() - s0); ticks++
  }
  console.log(`load: 100 inserts ${insertMs} ms; alerts took ${ticks} ticks, slowest ${slowest} ms`)
  check(insertMs < 15000, `inserts too slow: ${insertMs} ms`)
  check(ticks <= 8, `admin alerts need ${ticks} minute-ticks (> 8 min of delay)`)
  check(slowest < 40000, `one tick took ${slowest} ms (the cron allows 55 s)`)
})

// ── Busy tutor not suggested (scenario 12) ──
await scenario('A tutor who already teaches at that time is left out of the suggested tutors; a free one stays', async () => {
  const at = Date.now() + 9 * 86400e3
  await mk(confirmed(at, { tutor_id: TU }))
  const req = await mk({ status: 'requested', tutor_id: null, starts_at: iso(at + 30 * M) })
  const prevFetch = globalThis.fetch
  globalThis.fetch = (async (i: any, o: any) => {
    const url = String(i?.url ?? i)
    if (url.includes('generativelanguage') && String(o?.body ?? '').includes('pick the best tutor'))
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ picks: [{ tutor_id: TU, reason: 'taught it' }, { tutor_id: NT, reason: 'same field' }] }) }] } }] })
    return prevFetch(i, o)
  }) as typeof fetch
  try {
    const b = await intake.prepareSessionRequest(db, req)
    const ids = (b?.picks ?? []).map((p) => p.tutor_id)
    check(ids.includes(NT), `free tutor missing: ${ids}`)
    check(!ids.includes(TU), 'busy tutor suggested')
  } finally { globalThis.fetch = prevFetch }
})

// ── Egypt daylight saving (scenario 58) ──
await scenario('Cairo times stay right across daylight saving: 8 pm in July is 17:00 UTC, in January 18:00 UTC, and the spring-forward night has no missing hour', async () => {
  const picker = await import('../../functions/_shared/tutor-time-picker.ts')
  const fmt = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d))
  const summer = picker.cairoSlots('2027-07-01', 'evening', Date.parse('2027-06-01T00:00:00Z'))
  const winter = picker.cairoSlots('2027-01-15', 'evening', Date.parse('2026-12-20T00:00:00Z'))
  check(summer.includes('2027-07-01T17:00:00.000Z') || summer.some((x) => fmt(x) === '20:00' && x.startsWith('2027-07-01T17:00')), `summer 8 pm: ${summer.slice(0, 6)}`)
  check(winter.some((x) => fmt(x) === '20:00' && x.startsWith('2027-01-15T18:00')), `winter 8 pm: ${winter.slice(0, 6)}`)
  check(summer.every((x) => fmt(x) >= '17:00' || fmt(x) < '04:00'), 'evening slots out of the evening')
  const [pgs] = await q(`select to_char(timestamptz '2027-07-01 17:00Z' at time zone 'Africa/Cairo','HH24:MI') s, to_char(timestamptz '2027-01-15 18:00Z' at time zone 'Africa/Cairo','HH24:MI') w`)
  check(pgs.s === '20:00' && pgs.w === '20:00', `postgres ${pgs.s} ${pgs.w}`)
})

// ── A tutor who stops answering about the time (scenarios 10/11) ──
await scenario('Tutor silent 24 h after both reminders: the request goes to another matching tutor, the old one is told, nothing repeats; a silent student is left alone; nobody free → one admin card', async () => {
  await teach(true, false)
  const t = Date.now()
  const stall = async (party: string, extra: Record<string, unknown> = {}) => {
    const id = await mk({ status: 'requested', tutor_id: TU, starts_at: iso(t + 5 * 86400e3), lifecycle_state: 'SLOT_NEGOTIATING', ...extra })
    await q(`insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision,state,nudged_revision,nudges,updated_at) values ($1,$2,$3,$4,$5,2,'open',2,2,$6)`, [id, TU, ST, iso(t + 5 * 86400e3), party, iso(t - 25 * 3600e3)])
    return id
  }
  const a = await stall('tutor')
  const s = await stall('student')
  const n = await stall('tutor', { offered_tutor_ids: [NT, T3] })
  const told0 = sent.filter((m) => m.to === P.tutor && m.text.includes('اتحوّل لمدرّس تاني')).length
  const adm0 = sent.filter((m) => m.to === P.admin && m.text.includes('ما ردش على الميعاد')).length
  await follow.stalledThreads(db, t)
  const A = await one(a)
  check(A.tutor_id === NT && A.lifecycle_state === 'TUTOR_OFFERED' && !(A.candidate_tutor_ids ?? []).includes(TU), `not re-offered: ${A.tutor_id} ${A.lifecycle_state} ${A.candidate_tutor_ids}`)
  const [ca] = await q('select revision, state, expected_party from session_coordination where session_id=$1', [a])
  check(ca.revision > 2 && ca.state === 'open' && ca.expected_party === 'tutor', `thread not restarted: ${JSON.stringify(ca)}`)
  check(sent.filter((m) => m.to === P.tutor && m.text.includes('اتحوّل لمدرّس تاني')).length > told0, 'old tutor not told')
  check((await one(s)).tutor_id === TU, 'silent-student request was moved')
  check((await one(n)).tutor_id === TU, 'request with nobody free was moved')
  check(sent.filter((m) => m.to === P.admin && m.text.includes('ما ردش على الميعاد')).length >= adm0 + 2, 'admin not told (re-offer + nobody)')
  const adm1 = sent.filter((m) => m.to === P.admin && m.text.includes('ما ردش على الميعاد')).length
  await follow.stalledThreads(db, t + 60_000)
  check(sent.filter((m) => m.to === P.admin && m.text.includes('ما ردش على الميعاد')).length === adm1, 'repeated on the next tick')
})

// ── Inside the Zoom class (scenarios 32, 34, 35, 36, 37) ──
async function zClass(S: number, evs: [string, string | null, string | null, number][], extra: Record<string, unknown> = {}) {
  const mid = 'z' + Math.random().toString(36).slice(2, 9)
  const id = await mk(confirmed(S, { zoom_meeting_id: mid, zoom_link: `https://zoom.us/j/${mid}`, student_join_url: `https://zoom.us/w/${mid}?tk=s`, tutor_join_url: `https://zoom.us/w/${mid}?tk=t`, links_dispatched_at: iso(S - 5 * M), ...extra }))
  await q(`insert into session_meetings(meeting_id,session_id,part) values ($1,$2,1) on conflict do nothing`, [mid, id])
  for (const [i, [kind, role, who, at]] of evs.entries()) await q(`insert into session_events(dedupe_key,session_id,meeting_id,kind,role,participant,at) values ($1,$2,$3,$4,$5,$6,$7)`, [`${mid}-${i}`, id, mid, kind, role, who, iso(at)])
  return { id, mid }
}
const toCount = (n: string, s: string) => sent.filter((m) => m.to === n && m.text.includes(s)).length

await scenario('Student never joins: reminded with the link at +10, admin told 5 min later, the class is not marked finished', async () => {
  const S = Date.now() - 11 * M
  const { id } = await zClass(S, [['meeting.started', null, null, S], ['joined', 'tutor', 'tu', S + M]])
  const r0 = toCount(P.student, 'لسه ماانضمّتش'), a0 = sent.filter((m) => m.to === P.admin).length
  await dis.evaluate(db, id, S + 11 * M)
  check(toCount(P.student, 'لسه ماانضمّتش') > r0, 'student not reminded')
  await dis.evaluate(db, id, S + 17 * M)
  check(sent.filter((m) => m.to === P.admin).length > a0, 'admin not told')
  check(!(await one(id)).finished_at, 'no-show class marked finished')
})

await scenario('Student drops out mid-class: student gets the same link, tutor asked to stay; when the student is back the issue closes', async () => {
  const S = Date.now() - 30 * M
  const { id, mid } = await zClass(S, [['meeting.started', null, null, S], ['joined', 'tutor', 'tu', S + M], ['joined', 'student', 'st', S + 2 * M], ['left', 'student', 'st', S + 20 * M]])
  const s0 = toCount(P.student, 'خرجت من حصة'), t0 = toCount(P.tutor, 'الطالب خرج')
  await dis.evaluate(db, id, S + 25 * M)
  check(toCount(P.student, 'خرجت من حصة') > s0 && toCount(P.tutor, 'الطالب خرج') > t0, 'rejoin messages missing')
  await q(`insert into session_events(dedupe_key,session_id,meeting_id,kind,role,participant,at) values ($1,$2,$3,'joined','student','st',$4)`, [`${mid}-back`, id, mid, iso(S + 26 * M)])
  await dis.evaluate(db, id, S + 27 * M)
  const [inc] = await q(`select status, resolution from session_incidents where session_id=$1 order by id desc limit 1`, [id])
  check(inc?.status !== 'open', `issue still open: ${JSON.stringify(inc)}`)
})

await scenario('Zoom closes 30 min early: the tutor is asked "problem or finished?"; answering 2 finishes the class', async () => {
  const S = Date.now() - 32 * M
  const { id } = await zClass(S, [['meeting.started', null, null, S], ['joined', 'tutor', 'tu', S + M], ['joined', 'student', 'st', S + 2 * M], ['meeting.ended', null, null, S + 30 * M]])
  const t0 = toCount(P.tutor, 'انتهت قبل موعدها') + toCount(P.tutor, 'tutor_early_end_btn')
  await dis.evaluate(db, id, S + 31 * M)
  const [qq] = await q(`select id from wa_questions where kind='early_end' and session_id=$1`, [id])
  check(qq || toCount(P.tutor, 'انتهت قبل موعدها') + toCount(P.tutor, 'tutor_early_end_btn') > t0, 'tutor not asked')
  await dis.tutorDisruptionReply(db, id, '2')
  check((await one(id)).finished_at, 'class not finished after "2"')
})

await scenario('Class runs 30+ min over with both inside: one admin alert, meeting left open, never twice', async () => {
  const S = Date.now() - 95 * M
  const { id } = await zClass(S, [['meeting.started', null, null, S], ['joined', 'tutor', 'tu', S + M], ['joined', 'student', 'st', S + 2 * M]])
  const acts = await dis.evaluate(db, id, S + 92 * M)
  check(acts.some((a: any) => a.do === 'overrun_alert'), `no overrun alert: ${JSON.stringify(acts)}`)
  check((await one(id)).overrun_alerted_at, 'overrun not stamped')
  const again = await dis.evaluate(db, id, S + 95 * M)
  check(!again.some((a: any) => a.do === 'overrun_alert' || a.do === 'end_meeting'), `repeated or ended: ${JSON.stringify(again)}`)
})

await scenario('Someone unknown joins: one admin alert, and no wrong "you did not join" message to the student', async () => {
  const S = Date.now() - 12 * M
  const { id } = await zClass(S, [['meeting.started', null, null, S], ['joined', 'tutor', 'tu', S + M], ['joined', 'other', 'xx', S + 2 * M]])
  const r0 = toCount(P.student, 'لسه ماانضمّتش')
  const acts = await dis.evaluate(db, id, S + 11 * M)
  check(acts.some((a: any) => a.do === 'alert_admin' && a.what === 'unidentified'), `no unknown alert: ${JSON.stringify(acts)}`)
  check(toCount(P.student, 'لسه ماانضمّتش') === r0, 'student wrongly told they did not join')
  const again = await dis.evaluate(db, id, S + 14 * M)
  check(!again.some((a: any) => a.do === 'alert_admin'), 'alerted twice')
})

// ── Links, recordings, transcripts (scenarios 20, 39, 42, 43) ──
await scenario('Readiness check never answered: the Zoom link still reaches the student 5 min before', async () => {
  const S = Date.now() + 4 * M
  const id = await mk(confirmed(S, { zoom_meeting_id: 'm-rd', zoom_link: 'https://zoom.us/j/7777', student_join_url: 'https://zoom.us/w/7777?tk=READY', tutor_join_url: 'https://zoom.us/w/7777?tk=t', readiness_reminder_sent_at: iso(S - 60 * M) }))
  const b = sent.length
  await life.dispatchZoomLinks(db, { sessionId: id, nowMs: Date.now() })
  check(sent.slice(b).some((m) => m.to === P.student && m.text.includes('7777')), 'student got no link')
  check((await one(id)).links_dispatched_at, 'links not stamped')
})

await scenario('Contact details said out loud in class: the transcript is flagged and the admin gets one card', async () => {
  const id = await mk({ ...confirmed(Date.now() - 3 * 60 * M), status: 'completed', finished_at: iso(Date.now() - 2 * 60 * M) })
  const vtt = 'WEBVTT\n\n1\n00:10:00.000 --> 00:10:05.000\nKarim Test: كلمني على الواتس 01012345678 بعد الحصة\n'
  await q(`insert into session_transcripts(session_id,meeting_id,text) values ($1,'m-tr',$2)`, [id, vtt])
  const cards: string[] = []
  const r = await (await import('../../functions/_shared/transcript-scan.ts')).scanTranscripts(db, { ai: async () => [], alert: async (_db, text) => { cards.push(text) }, limit: 20 })
  const flags = await q(`select kind from transcript_flags where session_id=$1`, [id])
  check(flags.length > 0, `no flag (scanned ${r.scanned})`)
  check(cards.some((c) => c.includes('بيانات تواصل')), 'admin not told')
})

await scenario('Recording ready for a one-to-one class: the student is told', async () => {
  const id = await mk({ ...confirmed(Date.now() - 5 * 60 * M), status: 'completed', finished_at: iso(Date.now() - 4 * 60 * M), recording_drive_id: 'drv-solo' })
  const b = sent.length
  await rec.notifyReadyRecordings(db, { now: Date.now(), sendEmail: async () => true, push: (async () => {}) as any })
  check(sent.slice(b).some((m) => m.to === P.student) || (await q(`select recording_ready_notified_at from sessions where id=$1`, [id]))[0]?.recording_ready_notified_at, 'student not told')
})

await scenario('Recording copy to Drive keeps failing: admin told once when it gives up, and once when a copy is stuck', async () => {
  const id = await mk({ ...confirmed(Date.now() - 5 * 60 * M), status: 'completed', finished_at: iso(Date.now() - 4 * 60 * M) })
  await q(`insert into recording_transfers(session_id,meeting_uuid,zoom_file_id,size,status,attempts,error) values ($1,'u1',$2,100,'failed',30,'drive_put 500')`, [id, 'f-' + id])
  await q(`insert into recording_transfers(session_id,meeting_uuid,zoom_file_id,size,status,attempts,updated_at,created_at) values ($1,'u2',$2,100,'pending',2,$3,$3)`, [id, 'g-' + id, iso(Date.now() - 45 * M)])
  const b = sent.filter((m) => m.to === P.admin).length
  const r1 = await rec.checkRecordingTransfers(db)
  check(r1.alerted >= 2 && sent.filter((m) => m.to === P.admin).length >= b + 2, `alerts ${r1.alerted}`)
  const r2 = await rec.checkRecordingTransfers(db)
  check(r2.alerted === 0, 'alerted twice')
})

// ── Book again with the same tutor (scenario 46) ──
await scenario('"Same tutor again": the tutor who taught the student is first in the admin\'s list when free; a stranger is dropped; a busy one is not first', async () => {
  const t = Date.now()
  await mk({ ...confirmed(t - 4 * 86400e3, { tutor_id: NT }), status: 'completed', finished_at: iso(t - 4 * 86400e3) })
  const at = t + 13 * 86400e3
  const req = await mk({ status: 'requested', tutor_id: null, starts_at: iso(at) })
  await q('update sessions set preferred_tutor_id=$2 where id=$1', [req, NT])
  check((await one(req)).preferred_tutor_id === NT, 'preferred tutor not kept')
  const b = await intake.prepareSessionRequest(db, req)
  check(b?.picks?.[0]?.tutor_id === NT, `same tutor not first: ${JSON.stringify(b?.picks)}`)
  const stranger = await mk({ status: 'requested', tutor_id: null, starts_at: iso(at + 86400e3) })
  await q('update sessions set preferred_tutor_id=$2 where id=$1', [stranger, T3])
  check(!(await one(stranger)).preferred_tutor_id, 'a tutor who never taught the student was kept')
  await mk(confirmed(at + 2 * 86400e3, { tutor_id: NT }))
  const busy = await mk({ status: 'requested', tutor_id: null, starts_at: iso(at + 2 * 86400e3 + 15 * M) })
  await q('update sessions set preferred_tutor_id=$2 where id=$1', [busy, NT])
  const b2 = await intake.prepareSessionRequest(db, busy)
  check(b2?.picks?.[0]?.tutor_id !== NT, 'busy tutor put first')
})

// ── Requests, edits, questions, payments (scenarios 1, 6, 14, 18, 25, 44) ──
await scenario('A booking with a photo: one admin card with the photo counted and the suggested tutors', async () => {
  const t = Date.now()
  const id = await mk({ status: 'requested', tutor_id: null, starts_at: iso(t + 15 * 86400e3), created_at: iso(t - 2 * M), request_note: 'entropy questions' })
  const [{ student_id: owner }] = await q('select student_id from subjects where id=$1', [SUB])
  const fid = crypto.randomUUID()
  await q(`insert into files(id,subject_id,student_id,session_id,original_name,storage_path,mime_type,size) values ($1,$2,$3,$4,'board.png',$5,'image/png',1000)`, [fid, SUB, owner, id, `${owner}/${SUB}/${fid}.png`])
  const { ref } = await one(id)
  const b = sent.length
  await intake.alertNewRequests(db, (x: string) => x)
  const card = sent.slice(b).filter((m) => m.to === P.admin && m.text.includes(`S-${ref}`))
  check(card.length === 1, `admin cards: ${card.length}`)
  check(card[0].text.includes('photo'), 'photo not counted')
  check((await one(id)).request_alerted_at, 'not stamped')
})

await scenario('Student edits a waiting request: admin told, attached tutor told (no price, no name); a confirmed class is skipped', async () => {
  const id = await mk({ status: 'requested', tutor_id: TU, starts_at: iso(Date.now() + 16 * 86400e3), lifecycle_state: 'SLOT_NEGOTIATING' })
  const a0 = sent.filter((m) => m.to === P.admin).length, t0 = toCount(P.tutor, 'الطالب عدّل طلب')
  check(await intake.requestEdited(db, id, ST) === 'sent', 'not sent')
  check(sent.filter((m) => m.to === P.admin).length > a0, 'admin not told')
  check(toCount(P.tutor, 'الطالب عدّل طلب') > t0, 'tutor not told')
  const c = await mk(confirmed(Date.now() + 17 * 86400e3))
  check(await intake.requestEdited(db, c, ST) === 'skipped', 'confirmed class treated as a request')
})

await scenario('Student presses "change time" on a reminder: admin + tutor told, the class stays at its time', async () => {
  const S = Date.now() + 3 * 3600e3
  const id = await mk(confirmed(S))
  const qid = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  await q(`insert into wa_questions(id,kind,session_id,party,to_number,ref,expires_at) values ($1,'reminder',$2,'student',$3,'{}',$4)`, [qid, id, P.student, iso(Date.now() + 3600e3)])
  const a0 = sent.filter((m) => m.to === P.admin).length, t0 = toCount(P.tutor, 'طلب تغيير ميعاد')
  await buttons.handlePress(db, { from: P.student, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: `q:${qid}:change` } } }, { reply: async (to: string, _p: unknown, body: string) => { sent.push({ to, text: body }) } })
  check(sent.filter((m) => m.to === P.admin).length > a0, 'admin not told')
  check(toCount(P.tutor, 'طلب تغيير ميعاد') > t0, 'tutor not told')
  const after = (await one(id)).starts_at
  check(Math.abs(new Date(after).getTime() - S) < 1000, `time changed on its own: ${after} vs ${iso(S)}`)
})

await scenario('After a class the student asks the tutor with a phone number in it: the tutor never sees the number', async () => {
  await mk({ ...confirmed(Date.now() - 2 * 86400e3, { tutor_id: TU }), status: 'completed', finished_at: iso(Date.now() - 2 * 86400e3) })
  const academy = await import('../../functions/_shared/academy.ts')
  const b = sent.length
  await academy.askTutor(db, ST, null, 'ممكن تكلمني على 01012345678؟ وعندي سؤال في قانون الانتروبي')
  check(!sent.slice(b).some((m) => m.to === P.tutor && /01012345678|1012345678/.test(m.text)), 'tutor saw the number')
  const leaked = await q(`select 1 from support_messages where body ~ '1012345678' and status = 'delivered'`)
  check(!leaked.length, 'a delivered chat message still has the number')
})

const zoomMeeting = (prev: typeof fetch) => (async (i: any, o: any) => {
  const url = String(i?.url ?? i)
  if (url.includes('api.zoom.us/v2/users/me/meetings') && (o?.method ?? 'GET') === 'POST') return Response.json({ id: 90000000000 + Math.floor(Math.random() * 1e6), uuid: 'u', join_url: 'https://zoom.us/j/9000', start_url: 'https://zoom.us/s/9000', password: 'x' })
  if (url.includes('api.zoom.us') && url.includes('/registrants') && (o?.method ?? 'GET') === 'POST') return Response.json({ registrant_id: 'r' + Math.random(), join_url: 'https://zoom.us/w/9000?tk=' + Math.random().toString(36).slice(2) })
  return prev(i, o)
}) as typeof fetch
async function agreedClass(at: number) {
  const id = await mk({ status: 'requested', tutor_id: TU, starts_at: iso(at), lifecycle_state: 'PENDING_ADMIN_APPROVAL', admin_approval_status: 'PENDING', schedule_state: 'awaiting_admin' })
  await q(`insert into session_coordination(session_id,tutor_id,student_id,proposed_at,expected_party,revision,state,agreed_at,student_consented,updated_at) values ($1,$2,$3,$4,'tutor',1,'agreed',now(),true,now())`, [id, TU, ST, iso(at)])
  return id
}

await scenario('"Pay later": the admin confirms with an amount, the class is confirmed and the amount is owed', async () => {
  const pay = await import('../../functions/_shared/session-payment.ts')
  const prev = globalThis.fetch; globalThis.fetch = zoomMeeting(prev)
  try {
    const id = await agreedClass(Date.now() + 18 * 86400e3)
    const out = await pay.confirmPayLater(db, id, { id: AD }, { amount: 300 })
    const s = await one(id)
    check(s.payment_state === 'pay_later' && Number(s.payment_amount) === 300, `not owed: ${s.payment_state} ${s.payment_amount} / ${out}`)
    check(s.schedule_state === 'confirmed' || /confirm/i.test(out), `not confirmed: ${s.schedule_state} / ${out}`)
  } finally { globalThis.fetch = prev }
})

await scenario('Paid by receipt: the admin verifies it and the class is confirmed', async () => {
  const pay = await import('../../functions/_shared/session-payment.ts')
  const prev = globalThis.fetch; globalThis.fetch = zoomMeeting(prev)
  try {
    const id = await agreedClass(Date.now() + 19 * 86400e3)
    await q(`update sessions set payment_state='proof_submitted', payment_amount=300, payment_currency='EGP', payment_received_amount=300, payment_proof_drive_id='drv-proof' where id=$1`, [id])
    const out = await pay.verifySessionPayment(db, id, { id: AD })
    const s = await one(id)
    check(s.payment_state === 'paid', `not paid: ${s.payment_state} / ${out}`)
    check(s.schedule_state === 'confirmed' || /confirm/i.test(out), `not confirmed: ${s.schedule_state} / ${out}`)
  } finally { globalThis.fetch = prev }
})

// ── A request offered to several tutors at once (scenario 8) ──
await scenario('Offered to two tutors: the first to accept takes it, the second is refused and the other tutor is told', async () => {
  await teach(true, true)
  const id = await mk({ status: 'requested', tutor_id: null, starts_at: iso(Date.now() + 20 * 86400e3) })
  const r = await sessionsMod.assignSessionTutor(db, id, { tutorIds: [NT, T3] })
  check(r.ok, `offer failed: ${JSON.stringify(r)}`)
  const b = sent.length
  const first = await coord.claimTutorSlot(db, id, NT)
  check(first.ok, `first accept failed: ${JSON.stringify(first)}`)
  const second = await coord.claimTutorSlot(db, id, T3)
  check(!second.ok, 'second tutor also got it')
  check((await one(id)).tutor_id === NT, 'wrong tutor kept the class')
  check(sent.slice(b).some((m) => m.to === P3), 'the other tutor was not told')
  await teach(true, false)
})

// ── A friend in a group class never pays (scenario 19) ──
await scenario('Unpaid group seat: last reminder under 12 h (warns about the release), seat released 2 h before; friend, organizer and admin told; class goes on', async () => {
  const gn = await import('../../functions/_shared/group-notices.ts')
  const t = Date.now(), S = t + 10 * 3600e3
  const id = await mk(confirmed(S, { is_group: true, group_size: 2, student_count: 2 }))
  await q(`insert into session_participants(session_id,student_id,pay_state,pay_amount,pay_price_at) values ($1,$2,'awaiting',150,$3) on conflict (session_id,student_id) do update set pay_state='awaiting', pay_amount=150, pay_price_at=$3, pay_reminder_at=null, pay_overdue_alerted_at=null`, [id, FR, iso(t - 8 * 3600e3)])
  const f0 = toCount(P.friend, 'آخر تذكير')
  await gn.checkGroupPayments(db, t)
  const [st1] = await q('select pay_reminder_at, pay_overdue_alerted_at from session_participants where session_id=$1 and student_id=$2', [id, FR])
  check(st1?.pay_overdue_alerted_at, `last reminder not stamped: ${JSON.stringify(st1)} sent=${JSON.stringify(sent.filter((m) => m.to === P.friend).slice(-2))}`)
  check(toCount(P.friend, 'آخر تذكير') > f0 && toCount(P.friend, 'هيتلغي تلقائي') > 0, 'no last reminder with the release warning')
  await q('update session_participants set pay_overdue_alerted_at=$3 where session_id=$1 and student_id=$2', [id, FR, iso(t)])
  check((await q('select 1 from session_participants where session_id=$1 and student_id=$2', [id, FR])).length === 1, 'released too early')
  const r0 = toCount(P.friend, 'اتلغى'), o0 = toCount(P.student, 'مكانه اتلغى')
  await gn.checkGroupPayments(db, S - 90 * M)
  check(!(await q('select 1 from session_participants where session_id=$1 and student_id=$2', [id, FR])).length, 'seat not released')
  check(toCount(P.friend, 'اتلغى') > r0 && toCount(P.student, 'مكانه اتلغى') > o0, 'friend or organizer not told')
  const s = await one(id)
  check(s.status === 'scheduled' && Number(s.student_count) === 1, `class changed: ${s.status} ${s.student_count}`)
})

// ── Urgent booking offered at once (scenario 2) ──
await scenario('A booking 2 h away is offered at once to the matching free tutors (a busy one is skipped), and the admin card says so', async () => {
  await teach(true, true)
  const t = Date.now()
  const id = await mk({ status: 'requested', tutor_id: null, starts_at: iso(t + 2 * 3600e3), created_at: iso(t - 2 * M) })
  await mk(confirmed(t + 2 * 3600e3 + 10 * M, { tutor_id: NT }))
  const { ref } = await one(id)
  const b = sent.length
  try {
    await intake.alertNewRequests(db, (x: string) => x)
    const s = await one(id)
    check(s.lifecycle_state === 'TUTOR_OFFERED' && (s.candidate_tutor_ids ?? []).includes(T3), `not offered: ${s.lifecycle_state} ${s.candidate_tutor_ids}`)
    check(!(s.candidate_tutor_ids ?? []).includes(NT), 'busy tutor offered')
    check(sent.slice(b).some((m) => m.to === P.admin && m.text.includes(`S-${ref}`) && m.text.includes('اتعرضت تلقائي')), 'admin card does not say it was offered')
  } finally { await teach(true, false) }
})

// ── Admin alerts and ops monitoring (scenarios 49, 52, 53) ──
await scenario('An admin alert WhatsApp refuses later (131049): that admin gets it by email, and no new WhatsApp alert is sent about it', async () => {
  const relay = await import('../../functions/_shared/relay.ts')
  const delivery = await import('../../functions/_shared/whatsapp-delivery.ts')
  await q(`update profiles set email=coalesce(email,'admin-lab@local.test') where id=$1`, [AD])
  const [{ email }] = await q('select email from profiles where id=$1', [AD])
  const mark = 'Lab alert 49 ' + Date.now()
  await relay.notifyAdmin(db, `⚠️ ${mark}`)
  const [row] = await q(`select wa_message_id from wa_message_status where detail='admin_alert' and body like $1 order by created_at desc limit 1`, [`%${mark}%`])
  check(row, 'admin alert not tracked')
  const e0 = emails.length, w0 = sent.filter((m) => m.text.includes('did NOT deliver')).length
  await delivery.trackStatus(db, row.wa_message_id, 'failed', { code: 131049, message: 'healthy ecosystem engagement' })
  check(emails.slice(e0).some((m) => (m.to ?? []).includes(email) && m.html.includes(mark)), 'admin not emailed')
  check(sent.filter((m) => m.text.includes('did NOT deliver')).length === w0, 'a WhatsApp alert was sent about the admin failure (loop risk)')
})

await scenario('Ops monitor: Supabase silent 9 min → one alert; back → "answers again"; function errors → listed in an alert', async () => {
  const ops = await import('../../../workers/media/src/ops.ts')
  const store: Record<string, string> = {}
  const env: any = { SUPABASE_URL: 'https://ops.lab', SUPABASE_SERVICE_KEY: 'k', WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: 'p', OPS_ALERT_NUMBERS: '201000000999',
    BACKUPS: { get: async (k: string) => store[k] ? { json: async () => JSON.parse(store[k]) } : null, put: async (k: string, v: string) => { store[k] = v } } }
  let health: unknown = null
  const prev = globalThis.fetch
  globalThis.fetch = (async (i: any, o: any) => {
    const url = String(i?.url ?? i)
    if (url.startsWith('https://ops.lab')) return health ? Response.json(health) : new Response('down', { status: 503 })
    return prev(i, o)
  }) as typeof fetch
  try {
    const t0 = Date.UTC(2027, 0, 5, 10, 20)
    const r1 = await ops.opsCheck(env, t0)
    const r2 = await ops.opsCheck(env, t0 + 5 * M)
    check(!r1.alerted.length && !r2.alerted.length, 'alerted before 9 min')
    const r3 = await ops.opsCheck(env, t0 + 9 * M)
    check(r3.alerted.some((l: string) => l.includes('not answering')), `no down alert: ${r3.alerted}`)
    const r4 = await ops.opsCheck(env, t0 + 10 * M)
    check(!r4.alerted.length, 'down alert repeated')
    health = { heartbeat: new Date(t0 + 11 * M).toISOString(), errors: [{ source: 'session-reminders', message: 'boom', n: 2 }], cron_failed: 0, http_failed: { n: 0 } }
    const r5 = await ops.opsCheck(env, t0 + 11 * M)
    check(r5.alerted.some((l: string) => l.includes('answers again')) && r5.alerted.some((l: string) => l.includes('session-reminders: boom')), `recovery/errors missing: ${r5.alerted}`)
    check(r5.sent.length > 0, 'alert not sent')
  } finally { globalThis.fetch = prev }
})

// ── Credit from a cancelled class pays for the next one (scenario 4) ──
await scenario('A student with credit: the admin gets a 5th "use credit" choice, one tap uses 1 credit and marks the class free; with no credit left it refuses', async () => {
  const pay = await import('../../functions/_shared/session-payment.ts')
  await q('update profiles set free_session_credits=1 where id=$1', [ST])
  try {
    const since = Date.now()
    const a = await mk({ status: 'requested', starts_at: iso(Date.now() + 11 * 86400e3) })
    await pay.askBookingChoice(db, a, 'agreed')
    const [qq] = await q(`select ref from wa_questions where kind='session_book' and session_id=$1 order by created_at desc limit 1`, [a])
    const offered = (qq?.ref?.choices ?? []).some((c: { id: string }) => c.id === 'use_credit') || sent.some((m) => m.text.includes('رصيد 1 حصة')) || (await logged('رصيد 1 حصة', since)) > 0
    check(offered, 'credit choice not offered to the admin')
    const out = await pay.useSessionCredit(db, a, { id: AD })
    const s = await one(a)
    const [{ free_session_credits: left }] = await q('select free_session_credits from profiles where id=$1', [ST])
    check(left === 0, `credit not used: ${left}`)
    check(s.payment_state === 'free' && /cancelled class/.test(s.free_reason ?? ''), `class not free: ${s.payment_state} ${s.free_reason} / ${out}`)
    const b = await mk({ status: 'requested', starts_at: iso(Date.now() + 12 * 86400e3) })
    const out2 = await pay.useSessionCredit(db, b, { id: AD })
    check(/no credit/.test(out2), `second use not refused: ${out2}`)
    check(((await one(b)).payment_state ?? 'none') !== 'free', 'second class marked free without credit')
  } finally { await q('update profiles set free_session_credits=0 where id=$1', [ST]) }
})

// Scenario 59: one Zoom licence runs one class at a time (the account is shared with the sister academy).
const zc = await import('../../functions/_shared/zoom-capacity.ts')
const cairoH = (ms: number) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)))
const zoomAt = (() => { const t = Math.floor((now + 13 * 86400e3) / 3600e3) * 3600e3; return t + (15 - cairoH(t)) * 3600e3 })()
const zoomIds: string[] = []
await scenario('Two classes at the same hour on one Zoom licence: the admin gets one clash card with free times', async () => {
  const a = await mk(confirmed(zoomAt, { zoom_meeting_id: 'm-za' })), b = await mk(confirmed(zoomAt + 15 * M))
  zoomIds.push(a, b)
  const pick = await zc.pickZoomHost(db, b, iso(zoomAt + 15 * M), 60)
  check(!pick.free && pick.clashWith.includes(a), `clash not seen: ${JSON.stringify(pick)}`)
  const since = Date.now(), before = to(P.admin).length
  const row = await one(b)
  await zc.alertZoomClash(db, row, pick.clashWith)
  await zc.alertZoomClash(db, row, pick.clashWith)
  const cards = to(P.admin).slice(before).filter((m) => m.text.includes('زوم: تعارض')).length + (await logged('زوم: تعارض', since))
  check(cards >= 1, 'no clash card')
  check(to(P.admin).slice(before).filter((m) => m.text.includes('زوم: تعارض')).length <= 1, 'clash card sent twice')
  check((await one(b)).zoom_conflict_at, 'zoom_conflict_at not set')
  const l = await zc.slotLoad(db, b, iso(zoomAt + 15 * M), 60)
  check(!l.free && l.suggestions.length > 0 && zc.loadLine(l).startsWith('زحمة'), `booking card: ${zc.loadLine(l)}`)
})

await scenario('Classes 15 min apart share one licence (10 min buffer)', async () => {
  const c = await mk(confirmed(zoomAt + 75 * M + 60 * M))
  zoomIds.push(c)
  const pick = await zc.pickZoomHost(db, c, iso(zoomAt + 135 * M), 60)
  check(pick.free, `back-to-back with a gap was called a clash: ${JSON.stringify(pick.clashWith)}`)
})

await scenario('A second licence is added: the clashing class goes on it, no clash card', async () => {
  const [h2] = await q(`insert into zoom_hosts(label, zoom_user_id, priority) values ('Zoom 2','second@lab.test',110) returning id`)
  try {
    const pick = await zc.pickZoomHost(db, zoomIds[1], iso(zoomAt + 15 * M), 60)
    check(pick.free && pick.host?.zoom_user_id === 'second@lab.test', `not put on licence 2: ${JSON.stringify(pick)}`)
    const [busy] = await q(`select public.zoom_busy_times($1, $2) j`, [iso(zoomAt - 3600e3), iso(zoomAt + 3 * 3600e3)])
    check(busy.j.capacity === 2, `capacity ${busy.j.capacity}`)
  } finally { await q(`update zoom_hosts set active=false where id=$1`, [h2.id]) }
})

await scenario('Daily Zoom advice: a light clash day says move the class; a day with 5+ classes says buy a licence', async () => {
  // Last scenario: park every other class inside the advisor's window (it starts at 10:00 Cairo, which can be
  // before now: earlier lab classes from today would otherwise count) so only this day's classes count.
  const at10 = (() => { const t = Math.floor(now / 3600e3) * 3600e3; const x = t + (10 - cairoH(t)) * 3600e3; return x < now - 12 * 3600e3 ? x + 86400e3 : x })()
  const c = await pool.connect()
  try { await c.query('set session_replication_role = replica'); await c.query(`update sessions set status='cancelled' where starts_at >= $2 and status in ('requested','scheduled') and not (id = any($1))`, [zoomIds, iso(at10 - 6 * 3600e3)]) } finally { await c.query('set session_replication_role = origin'); c.release() }
  await q(`delete from assistant_state where key='zoom_advice_day'`)
  const since = Date.now(), before = to(P.admin).length
  const r = await zc.zoomAdvisor(db, at10)
  check(r && r.clashDays >= 1 && r.heavy === 0, `advisor: ${JSON.stringify(r)}`)
  const text = to(P.admin).slice(before).map((m) => m.text).join('\n') + (await q(`select body from assistant_log where created_at >= $1 and body ~ 'زوم: تعارض في الأسبوعين'`, [iso(since)])).map((x) => x.body).join('\n')
  check(/نحرّك/.test(text) && !/Pro license/.test(text), `advice: ${text.slice(0, 200)}`)
  check(await zc.zoomAdvisor(db, at10) === null, 'advice sent twice in a day')
  for (const k of [4, 6, 8]) zoomIds.push(await mk(confirmed(zoomAt + k * 3600e3)))
  await q(`delete from assistant_state where key='zoom_advice_day'`)
  const before2 = to(P.admin).length, since2 = Date.now()
  const r2 = await zc.zoomAdvisor(db, at10)
  const text2 = to(P.admin).slice(before2).map((m) => m.text).join('\n') + (await q(`select body from assistant_log where created_at >= $1 and body ~ 'Pro license'`, [iso(since2)])).map((x) => x.body).join('\n')
  check(r2 && r2.heavy === 1 && /Pro license/.test(text2), `busy day advice: ${JSON.stringify(r2)} ${text2.slice(0, 160)}`)
  await q(`update sessions set status='cancelled' where id = any($1)`, [zoomIds])
})

const bad = results.filter((r) => !r.ok)
console.log(`\n${results.length - bad.length}/${results.length} scenarios passed`)
await pool.end()
Deno.exit(bad.length ? 1 : 0)
