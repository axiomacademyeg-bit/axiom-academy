/* eslint-disable @typescript-eslint/no-explicit-any -- in-memory PostgREST fixture */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { checkTrialSessions, confirmPayLater, confirmFreeSession, sendSessionPaymentLink, recordTrialChoice, verifySessionPayment, markSessionPaid, trialIO, type TrialIO } from '../functions/_shared/session-payment.ts'
import { hasValidPaymentChoice, confirmSession } from '../functions/_shared/sessions.ts'
const assert = (x: unknown, label: string) => { if (!x) throw new Error(label) }
const start = Date.parse('2026-12-20T12:00:00Z')
function fixture(extra: Record<string, unknown> = {}) {
 const row: any = { id:'s',ref:1001,student_id:'student',tutor_id:'tutor',status:'scheduled',schedule_state:'confirmed',is_trial:true,trial_minutes:20,trial_started_at:new Date(start).toISOString(),starts_at:new Date(start-3600000).toISOString(),duration:60,trial_student_choice:null,trial_prompt_sent_at:null,trial_admin_alerted_at:null,trial_continue_paused_at:null,trial_unpaid_alerted_at:null,payment_state:'trial',payment_amount:0,...extra }
 const tables: Record<string, any[]> = { sessions:[row],profiles:[{id:'student',phone:'201000000001',trial_used:true},{id:'tutor',phone:'201000000002'},{id:'admin',role:'admin'}],assistant_state:[{key:'payment_vodafone_cash',value:'01000000003'}] }
 const db = { from(table:string) {
   let patch:any;let single=false;let insert:any;const filters:((r:any)=>boolean)[]=[]
   const rows=()=> (tables[table]??=[]).filter(r=>filters.every(f=>f(r)))
   const execute=()=>{if(insert)(tables[table]??=[]).push(insert);const found=rows();if(patch)found.forEach(r=>Object.assign(r,patch));return {data:single?({...found[0]}):found.map(r=>({...r})),count:found.length,error:null}}
   const q:any={select:()=>q,update:(p:any)=>{patch=p;return q},insert:(p:any)=>{insert=p;return q},upsert:(p:any)=>{insert=p;return q},eq:(k:string,v:any)=>{filters.push(r=>r[k]===v);return q},neq:(k:string,v:any)=>{filters.push(r=>r[k]!==v);return q},is:(k:string,v:any)=>{filters.push(r=>(r[k]??null)===v);return q},in:(k:string,v:any[])=>{filters.push(r=>v.includes(r[k]));return q},not:()=>q,order:()=>q,limit:()=>q,or:()=>q,maybeSingle:()=>{single=true;return Promise.resolve(execute())},single:()=>{single=true;return Promise.resolve(execute())},then:(r:any)=>Promise.resolve(execute()).then(r)}
   return q
 },rpc:()=>Promise.resolve({data:true,error:null})} as unknown as SupabaseClient
 const messages:{party:string;body:string}[]=[];const alerts:string[]=[]
 const io:TrialIO={...trialIO,send:async(_d,_to,party,body)=>{messages.push({party,body});return {id:'sent',sender_phone_id:'test'}},alert:async(_d,body)=>{alerts.push(body)},push:async()=>0,ask:async(_d,q)=>{messages.push({party:q.party,body:q.body});return {id:'sent',question:'question'}},stop:async(d,s,n)=>trialIO.stop(d,{...s,is_test:true},n)}
 return {db,row,tables,messages,alerts,io}
}
Deno.test('trial clock starts at Zoom activity, prompts at +15, no answer alerts once at +20 without charging',async()=>{
 const f=fixture()
 await checkTrialSessions(f.db,start+14*60000,f.io);assert(!f.row.trial_prompt_sent_at,'prompt too early')
 await checkTrialSessions(f.db,start+15*60000,f.io);assert(f.row.trial_prompt_sent_at,'missing prompt')
 await checkTrialSessions(f.db,start+20*60000,f.io);await checkTrialSessions(f.db,start+21*60000,f.io)
 assert(f.alerts.length===1 && f.alerts[0].includes('No answer'),'no answer alert exactly once')
 assert(f.row.status==='scheduled' && f.row.payment_amount===0,'no answer must not charge/cancel')
})
Deno.test('continue unpaid pauses neutrally; paid receipt resumes both; repeated verification does not resume twice',async()=>{
 const f=fixture({trial_prompt_sent_at:new Date(start+15*60000).toISOString()})
 const result=await recordTrialChoice(f.db,'s','student','continue',start+15*60000,f.io)
 assert(result.ok && f.row.trial_continue_paused_at && f.row.payment_state==='awaiting_price','unpaid pause')
 const tutor=f.messages.filter(x=>x.party==='tutor');assert(tutor.length===1 && tutor[0].body.includes('Please pause'),'neutral pause missing')
 assert(!/money|pay|trial|EGP|Vodafone/i.test(tutor[0].body),'tutor payment disclosure')
 await checkTrialSessions(f.db,start+31*60000,f.io);await checkTrialSessions(f.db,start+32*60000,f.io)
 assert(f.alerts.filter(x=>x.includes('مرّت 15 دقيقة')).length===1 && f.row.status==='scheduled','unpaid alert/no cancel')
 Object.assign(f.row,{payment_state:'proof_submitted',payment_amount:400,payment_proof_drive_id:'receipt',is_test:true})
 // Skip purchase tracking only; transport still exercises the resume messages below.
 f.row.is_test=false
 await verifySessionPayment(f.db,'s',{id:'admin'},f.io)
 assert(f.row.payment_state==='paid' && !f.row.trial_continue_paused_at && !f.row.owed_hours,'payment clears pause/debt')
 assert(f.messages.filter(x=>x.body.includes('You can continue')).length===2,'both parties resume')
 const count=f.messages.length;await verifySessionPayment(f.db,'s',{id:'admin'},f.io);assert(f.messages.length===count,'duplicate resume')
})
Deno.test('continue already paid never pauses or requests another payment',async()=>{
 const f=fixture({payment_state:'paid',payment_amount:400,trial_prompt_sent_at:'sent'})
 const r=await recordTrialChoice(f.db,'s','student','continue',start+15*60000,f.io)
 assert(r.ok && !f.row.trial_continue_paused_at && f.messages.length===0,'paid continuation paused')
})
Deno.test('stop ends at +20 with no charge; early choice and changed duplicate are refused',async()=>{
 const f=fixture();const early=await recordTrialChoice(f.db,'s','student','stop',start,f.io);assert(!early.ok,'early choice accepted')
 f.row.trial_prompt_sent_at='sent';await recordTrialChoice(f.db,'s','student','stop',start+15*60000,f.io)
 assert(!(await recordTrialChoice(f.db,'s','student','continue',start+16*60000,f.io)).ok,'choice changed')
 await checkTrialSessions(f.db,start+19*60000,f.io);assert(f.row.status==='scheduled','ended before 20')
 await checkTrialSessions(f.db,start+20*60000,f.io);assert(f.row.status==='completed' && f.row.payment_state==='free' && f.row.payment_amount===0,'stop did not end free')
})
Deno.test('every incomplete payment choice fails the final confirmation gate before Zoom',async()=>{
 for(const value of [{payment_state:'none'},{payment_state:'awaiting_price'},{payment_state:'link_sent'},{payment_state:'proof_submitted'},{payment_state:'rejected'},{payment_state:'paid',payment_amount:0},{payment_state:'trial',is_trial:false},{payment_state:'free',free_reason:' '},{payment_state:'pay_later',owed_hours:0}]){
  const f=fixture({...value,schedule_state:'applying',admin_approval_status:'APPROVED',admin_approved_by:'admin',admin_approved_at:'2026-12-20',admin_approval_revision:1})
  assert(!hasValidPaymentChoice(f.row),JSON.stringify(value))
  const r=await confirmSession(f.db,'s',{coordinationFinal:true,coordinationRevision:1});assert(r.error==='payment_choice_required','final gate bypass')
 }
})
Deno.test('old later, zero-price free, mark-paid zero and verify-without-receipt paths refuse',async()=>{
 const f=fixture({status:'requested',schedule_state:'awaiting_admin',is_trial:false,payment_state:'awaiting_price',payment_amount:0})
 for(const r of [await confirmPayLater(f.db,'s',{id:'admin'}),await sendSessionPaymentLink(f.db,'s',{id:'admin'},0),await confirmFreeSession(f.db,'s',{id:'admin'},''),await markSessionPaid(f.db,'s',{id:'admin'},0),await verifySessionPayment(f.db,'s',{id:'admin'},f.io)]) assert(r.startsWith('❌'),'old shortcut accepted: '+r)
 assert(f.row.payment_state==='awaiting_price','shortcut mutated payment')
})

Deno.test('legacy WhatsApp later button cannot bypass the payment choice', async () => {
 const { handlePress } = await import('../functions/_shared/session-buttons.ts')
 const f=fixture({schedule_state:'awaiting_admin',payment_state:'none'})
 f.tables.wa_questions=[{id:'abcdef123456',kind:'session_book',session_id:'s',party:'admin',to_number:'201000000004',ref:{},expires_at:new Date(Date.now()+3600000).toISOString(),answered_at:null}]
 const r=await handlePress(f.db,{from:'201000000004',type:'button',button:{payload:'q:abcdef123456:later'}},{reply:async()=>{}})
 assert(r && 'handled' in r && f.row.payment_state==='none' && f.row.schedule_state==='awaiting_admin','legacy later confirmed')
})
Deno.test('legacy CRM, endpoint and agent shortcuts do not create pay-later implicitly', async () => {
 const read=(path:string)=>Deno.readTextFile(new URL('../'+path,import.meta.url))
 const ui=await Deno.readTextFile(new URL('../../src/portal/admin/SessionAgreement.tsx',import.meta.url))
 assert(!ui.includes('pay_later:') && ui.includes("action: 'set_time'"),'manual override still bypasses payment')
 const endpoint=await read('functions/session-coordination/index.ts')
 assert(!endpoint.includes('pay_later ===') && endpoint.includes('hasValidPaymentChoice(sess)'),'resolve still creates pay-later')
 const agent=await read('functions/_shared/agent.ts')
 const retired=agent.slice(agent.indexOf('  approve_session_agreement:'),agent.indexOf('  send_session_payment_link:'))
 assert(!retired.includes("db.rpc(") && !retired.includes('.update('),'agent approval bypass')
 const admin=await read('functions/admin-assistant/index.ts')
 assert(admin.includes('confirmPayLater(db, body.session_id, by, { amount, hours })'),'admin later bypasses required debt input')
})
