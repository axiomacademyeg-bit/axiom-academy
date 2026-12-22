import { validProposal, coordinationMaintenance, handleSessionCoordination } from '../functions/_shared/session-coordination.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
function assert(value: unknown) { if (!value) throw new Error('assertion failed') }
Deno.test('Scheduling: ambiguous and invalid dates are rejected', () => {
 for (const at of [null, 'tomorrow 8', '2026-11-05T20:00', '2026-11-05T20:00:00', '2026-99-99T20:00:00Z']) assert(!validProposal(at))
})
Deno.test('Scheduling: local UTC offsets must match participant timezone', () => {
 assert(validProposal('2026-11-05T20:00:00+02:00', 'Africa/Cairo'))
 assert(!validProposal('2026-11-05T20:00:00+03:00', 'Africa/Cairo'))
 assert(validProposal('2026-07-05T20:00:00+03:00', 'Africa/Cairo'))
 assert(!validProposal('2026-07-05T20:00:00+02:00', 'Africa/Cairo'))
 assert(validProposal('2026-11-05T20:00:00+03:00', 'Asia/Qatar'))
})
Deno.test('Scheduling: emergency pause prevents queued work and all sends', async () => {
 const db = { from(table: string) {
  assert(table === 'assistant_state')
  const q = { select: () => q, eq: () => q, limit: () => Promise.resolve({ data: [{ value: 'true' }], error: null }) }
  return q
 } } as unknown as SupabaseClient
 await coordinationMaintenance(db)
})
Deno.test('Scheduling: non-text messages stay with existing material/voice handlers', async () => {
 assert(!(await handleSessionCoordination({} as SupabaseClient, { id: 'voice', from: '201234567890' })))
})

/* eslint-disable @typescript-eslint/no-explicit-any -- small PostgREST adapter for routing fixtures */
for (const scenario of ['quoted acceptance', 'unquoted acceptance', 'stale acceptance', 'duplicate', 'paused', 'wrong participant', 'unknown quote', 'date only proposal'] as const) {
 Deno.test(`Scheduling WhatsApp routing: ${scenario}`, async () => {
  const previous = globalThis.fetch
  const calls: any[] = [], sent: any[] = [], inbox = new Set<string>()
  const thread = { session_id: '11111111-1111-4111-8111-111111111111', tutor_id: 'tutor', student_id: 'student', proposed_at: new Date(Date.now()+86400000).toISOString(), revision: 2, expected_party: scenario === 'wrong participant' ? 'student' : 'tutor', state: 'open' }
  const db = {
   rpc: (_name: string, args: unknown) => { calls.push(args); return Promise.resolve({ data: { ok: true, action: 'accept' }, error: null }) },
   from(table: string) {
    let operation = 'select', row: any
    const filters: Record<string, unknown> = {}
    const execute = (single = false) => {
     let data: any[] = []
     if (table === 'profiles') data = [{ id: 'tutor', role: 'tutor', phone: scenario === 'unquoted acceptance' ? '01234567890' : '+201234567890', timezone: 'Africa/Cairo' }]
     if (table === 'assistant_state') data = [{ value: scenario === 'paused' ? 'true' : 'false' }]
     if (table === 'session_coordination' && !filters['expiry']) data = [thread]
     if (table === 'session_coordination_jobs' && filters.wa_message_id && scenario !== 'unknown quote') data = [{ session_id: thread.session_id, revision: scenario === 'stale acceptance' ? 1 : 2 }]
     if (operation === 'insert' && table === 'whatsapp_inbox') {
      if (inbox.has(row.wa_message_id)) return { data: null, error: { code: '23505' } }
      inbox.add(row.wa_message_id)
     }
     return { data: single ? data[0] || null : data, error: null }
    }
    const q: any = { select: () => q, not: () => q, eq: (key: string, value: unknown) => { filters[key]=value; return q },
     in: (key: string, value: unknown[]) => { filters[key]=value;return q }, lte: () => q, or: () => { filters.expiry=true; return q }, lt: () => q, order: () => q, limit: () => q,
     insert: (value: any) => { operation='insert';row=value;return q }, update: () => { operation='update';return q },
     maybeSingle: () => Promise.resolve(execute(true)), single: () => Promise.resolve(execute(true)), then: (resolve: any) => Promise.resolve(execute()).then(resolve) }
    return q
   },
  } as unknown as SupabaseClient
  globalThis.fetch = async (url, init) => {
   if (String(url).includes('graph.facebook.com')) { sent.push(JSON.parse(String(init?.body)));return Response.json({ messages: [{ id: 'outgoing-test' }] }) }
   if (String(url).includes('/rest/v1/whatsapp_outbox')) return Response.json({})
   throw new Error('Unexpected external request')
  }
  try {
   const message = { id: 'incoming-test', from: '201234567890', text: { body: scenario === 'date only proposal' ? 'ممكن نخليها بعد بكره' : 'موافق' }, ...(scenario === 'unquoted acceptance' ? {} : { context: { id: 'quoted-test' } }) }
   const handled = await handleSessionCoordination(db, message)
   if (scenario === 'unknown quote') { assert(!handled);assert(calls.length===0) }
   else if (scenario === 'wrong participant') { assert(handled);assert(calls.length===0);assert(sent.length===1) }
   else if (scenario === 'quoted acceptance' || scenario === 'duplicate' || scenario === 'unquoted acceptance') {
    assert(handled);assert(calls.length===1);assert(calls[0].p_revision===2);assert(calls[0].p_actor==='tutor')
    if (scenario === 'duplicate') { await handleSessionCoordination(db, message);assert(calls.length===1) }
   } else { assert(handled);assert(calls.length===0);assert(scenario === 'paused' ? sent.length===0 : sent.length===1) }
   assert(!sent.some(x => /axiom|academy|student.*phone/i.test(JSON.stringify(x))))
  } finally { globalThis.fetch = previous }
 })
}

for (const scenario of ['finish', 'zoom failure', 'zoom failure close', 'offer email fallback', 'recovery clarification'] as const) {
 Deno.test(`Scheduling worker: ${scenario}`, async () => {
  const previousFetch=globalThis.fetch
  const keys=['ZOOM_ACCOUNT_ID','ZOOM_CLIENT_ID','ZOOM_CLIENT_SECRET','RESEND_API_KEY','WHATSAPP_PHONE_ID']
  const previous=keys.map(k=>Deno.env.get(k));keys.forEach(k=>Deno.env.set(k,k==='WHATSAPP_PHONE_ID'?'neutral-tutoring':'test-only'))
  const session: any={id:'session',student_id:'student',tutor_id:'tutor',subject_id:'subject',admin_approval_status:'APPROVED',admin_approved_by:'admin',admin_approved_at:new Date().toISOString(),admin_approval_revision:2,status:'scheduled',schedule_state:'applying',starts_at:new Date(Date.now()+(scenario==='zoom failure close'?20*60000:86400000)).toISOString(),duration:60,payment_state:'free',free_reason:'Test fixture',zoom_meeting_id:'123',zoom_link:'https://zoom.us/j/test',student_timezone:'Asia/Qatar'}
  const thread: any={session_id:'session',student_id:'student',tutor_id:'tutor',proposed_at:session.starts_at,revision:2,expected_party:'student',state:['offer email fallback','recovery clarification'].includes(scenario)?'open':'applying'}
  const job: any={id:'job',session_id:'session',revision:2,status:'pending',kind:scenario==='offer email fallback'?'offer':scenario==='recovery clarification'?'clarify':'finish'}
  const isZoomFail = scenario==='zoom failure'||scenario==='zoom failure close'
  const people=[{id:'student',role:'student',full_name:'Sara Example',email:'student@example.invalid',phone:'97412345678',timezone:'Asia/Qatar'},{id:'tutor',role:'tutor',full_name:'Tutor',email:null,phone:'201234567890',timezone:'Africa/Cairo'}]
  const emails: any[]=[], messages: any[]=[]
  const db={rpc: (name:string) => Promise.resolve({ data: name==='claim_session_confirmation' ? true : {}, error: null }),from(table:string){
   let operation='select',payload:any={},expired=false;const filters:Record<string,unknown>={}
   const execute=(single=false)=>{
    let rows:any[]=table==='sessions'?[session]:table==='session_coordination'?[thread]:table==='session_coordination_jobs'?[job]:table==='profiles'?people:table==='subjects'?[{title:'Mathematics'}]:table==='assistant_state'?[{value:'false'}]:[]
    if(expired)rows=[]
    rows=rows.filter(x=>Object.entries(filters).every(([k,v])=>(k.startsWith('lte:') ? x[k.slice(4)] != null && String(x[k.slice(4)]) <= String(v) : Array.isArray(v)?v.includes(x[k]):x[k]===v)))
    if(operation==='update')rows.forEach(x=>Object.assign(x,payload))
    return {data:single?rows[0]||null:rows,error:null}
   }
   const q:any={select:()=>q,eq:(k:string,v:unknown)=>{filters[k]=v;return q},in:(k:string,v:unknown[])=>{filters[k]=v;return q},gte:()=>q,lte:(k:string,v:unknown)=>{filters['lte:'+k]=v;return q},is:(k:string,v:unknown)=>{filters[k]=v;return q},not:()=>q,or:()=>{expired=true;return q},lt:()=>q,order:()=>q,limit:()=>q,update:(p:any)=>{operation='update';payload=p;return q},insert:()=>q,maybeSingle:()=>Promise.resolve(execute(true)),single:()=>Promise.resolve(execute(true)),then:(r:any)=>Promise.resolve(execute()).then(r)}
   return q
  }} as unknown as SupabaseClient
  globalThis.fetch=async(input,init)=>{
   const url=String(input)
   if(url.startsWith('https://zoom.us/oauth/token'))return Response.json({access_token:'zoom-test'})
   if(url.startsWith('https://api.zoom.us/'))return new Response(null,{status:isZoomFail?503:204})
   if(url==='https://api.resend.com/emails'){emails.push(JSON.parse(String(init?.body)));return Response.json({id:'email-test'})}
   if(url.includes('graph.facebook.com')){const p=JSON.parse(String(init?.body));messages.push(p);return scenario==='offer email fallback'?Response.json({error:{message:'Outside customer service window'}},{status:400}):Response.json({messages:[{id:'wamid-test'}]})}
   if(url.includes('/rest/v1/whatsapp_outbox'))return Response.json({})
   throw new Error('Unexpected external request: '+url)
  }
  try {
   await coordinationMaintenance(db)
   if(scenario==='finish'){
    assert(session.schedule_state==='confirmed'&&thread.state==='done'&&job.status==='sent')
    assert(emails.length===1&&messages.length===2)
    assert(messages.every(x=>!JSON.stringify(x).match(/axiom|academy/i)))
    assert(emails[0].to[0]==='student@example.invalid')
   }else if(scenario==='zoom failure'){
    // a day away: kept for a retry in a minute, nothing changed, nobody told yet
    assert(session.schedule_state==='applying'&&thread.state==='applying'&&job.status==='pending'&&job.attempts===1&&Date.parse(job.retry_after)>Date.now())
    assert(messages.length===0&&emails.length===0)
   }else if(scenario==='zoom failure close'){
    assert(session.schedule_state==='needs_admin'&&thread.state==='needs_admin'&&thread.revision===3&&job.status==='failed')
    assert(messages.length===0&&emails.length===0)
   }else if(scenario==='recovery clarification'){
    assert(job.status==='sent'&&emails.length===0&&messages.length===1)
    assert(messages[0].to==='97412345678'&&messages[0].text.body.includes('صباحًا'))
    assert(thread.state==='open')
   }else{
    assert(job.status==='sent'&&emails.length===1&&emails[0].to[0]==='student@example.invalid')
    assert(thread.state==='open'&&job.delivery_state==='failed')
   }
   const before=emails.length+messages.length;await coordinationMaintenance(db);assert(before===emails.length+messages.length)
  } finally {globalThis.fetch=previousFetch;keys.forEach((k,i)=>previous[i]===undefined?Deno.env.delete(k):Deno.env.set(k,previous[i]!))}
 })
}

for (const age of ['imminent', 'inactive'] as const) {
 Deno.test(`Scheduling maintenance alerts without disconnecting an ${age} thread`, async () => {
  const c = { session_id: 'near-session', revision: 1, state: 'open', proposed_at: new Date(Date.now()+17*60000).toISOString(), updated_at: new Date(Date.now()-(age==='inactive'?13*3600000:0)).toISOString() }
  const jobs: any[]=[];const mutations: string[]=[]
  const db={rpc: (name:string) => Promise.resolve({ data: name==='claim_session_confirmation' ? true : {}, error: null }),from(table:string){
   let op='select',row:any,near=false;const filters:Record<string,unknown>={}
   const q:any={select:()=>q,eq:(k:string,v:unknown)=>{filters[k]=v;return q},in:()=>q,lte:()=>q,or:()=>{near=true;return q},lt:()=>q,order:()=>q,limit:()=>q,
    update:(value:any)=>{op='update';row=value;return q},upsert:(value:any)=>{op='upsert';row=value;return q},
    then:(resolve:any)=>{
     if(op==='update'&&table!=='session_coordination_jobs')mutations.push(table)
     if(op==='upsert')jobs.push(row)
     const data=table==='assistant_state'?[{value:'false'}]:table==='session_coordination'&&near?[c]:[]
     return Promise.resolve({data,error:null}).then(resolve)
    }}
   return q
  }} as unknown as SupabaseClient
  await coordinationMaintenance(db)
  assert(c.state==='open');assert(mutations.length===0)
  assert(jobs.length===1&&jobs[0].kind==='admin')
 })
}
