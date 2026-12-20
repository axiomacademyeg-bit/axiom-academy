/* eslint-disable @typescript-eslint/no-explicit-any -- stateful provider/database test fixture */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { advanceTimePicker, startTimePicker, pickerPage, pickerValid, cairoSlots, cairoDay, clockLabel, type PickerIO, type PickerState } from '../functions/_shared/tutor-time-picker.ts'
import { ask, claimPress, offerTutorChoices, type Question, type Sender } from '../functions/_shared/buttons.ts'
import { TUTOR_PICKER_TEMPLATES } from '../functions/_shared/session-templates.ts'
const assert=(x:unknown,label:string)=>{if(!x)throw new Error(label)}
const now=Date.now(), day=new Date(now+3*86400000).toISOString().slice(0,10)
function fixture(lang:'ar'|'en'='en'){
 const phone='201000000001',state:PickerState={revision:7,tutor_id:'tutor',lang}
 const tables:Record<string,any[]>={session_coordination:[{session_id:'session',tutor_id:'tutor',revision:7,state:'open'}],sessions:[{id:'session',status:'requested',schedule_state:'awaiting_tutor',lifecycle_state:'TUTOR_OFFERED',offer_expires_at:null}],profiles:[{id:'tutor',role:'tutor',phone}],wa_questions:[],assistant_state:[],chat_modes:[]}
 const calls:any[]=[],sent:any[]=[],replies:string[]=[],alerts:string[]=[];let maintained=0
 const db={from(table:string){
  let patch:any,insert:any,single=false;const fs:((r:any)=>boolean)[]=[]
  const execute=()=>{const all=tables[table]??=[];if(insert)all.push(structuredClone(insert));const rows=all.filter(r=>fs.every(f=>f(r)));if(patch)rows.forEach(r=>Object.assign(r,structuredClone(patch)));return{data:single?structuredClone(rows[0]??null):structuredClone(rows),error:null}}
  const q:any={select:()=>q,eq:(k:string,v:any)=>{fs.push(r=>r[k]===v);return q},neq:(k:string,v:any)=>{fs.push(r=>r[k]!==v);return q},is:(k:string,v:any)=>{fs.push(r=>(r[k]??null)===v);return q},in:(k:string,v:any[])=>{fs.push(r=>v.includes(r[k]));return q},gt:(k:string,v:any)=>{fs.push(r=>r[k]>v);return q},order:()=>q,limit:()=>q,or:()=>q,insert:(v:any)=>{insert=v;return q},upsert:(v:any)=>{insert=v;return q},update:(v:any)=>{patch=v;return q},single:()=>{single=true;return Promise.resolve(execute())},maybeSingle:()=>{single=true;return Promise.resolve(execute())},then:(r:any)=>Promise.resolve(execute()).then(r)}
  return q
 },rpc:async(name:string,args:any)=>{calls.push({name,args});tables.session_coordination[0].revision++;return{data:{ok:true,action:'propose',other_tutors:(tables.sessions[0].candidate_tutor_ids??[]).filter((x:string)=>x!==args.p_actor)},error:null}}} as unknown as SupabaseClient
 const sender:Sender={windowPhone:async()=> 'phone-id',post:async(p)=>{sent.push(p);return{id:`wamid.${sent.length}`}},text:async(to,body)=>{sent.push({to,body});return{id:'text'}}}
 const notified:any[]=[];const io:PickerIO={notifyOthers:async(sid,winner,others)=>{notified.push({sid,winner,others})},sender,reply:async(body)=>{replies.push(body)},alert:async(_d,body)=>{alerts.push(body)},maintenance:async()=>{maintained++}}
 const offer={id:'offerabcdef',session_id:'session',kind:'offer_tutor',party:'tutor',to_number:phone,ref:{revision:7,lang},wa_message_id:'offer-wa',expires_at:new Date(now+3600000).toISOString(),answered_at:null,answer:null} as Question
 const latest=()=>structuredClone(tables.wa_questions.at(-1)) as Question
 const click=async(q:Question,choice:string,from=phone)=>{const r=await claimPress(db,{qid:q.id,choice},from,(q)=>pickerValid(db,q,now),now);if(r.status==='ok')await advanceTimePicker(db,r.q,r.choice.id,io,now);return r.status}
 return{db,tables,notified,calls,sent,replies,alerts,state,offer,io,latest,click,get maintained(){return maintained}}
}
Deno.test('AR/EN day, period, paged time and confirmation respect all Meta limits and 12h Cairo labels',()=>{
 for(const lang of ['ar','en'] as const){
  let s:PickerState={revision:1,tutor_id:'t',lang,day,period:'morning'}
  const days=pickerPage('pick_day',s,now);assert(days.choices.length===10&&days.choices.at(-1)?.id==='more_days','9 days + More')
  assert(pickerPage('pick_period',s,now).choices.length===3,'three periods')
  for(const period of ['morning','afternoon','evening'])for(const timePage of [0,8,16]){
   s={...s,period,timePage};const page=pickerPage('pick_time',s,now)
   assert(page.choices.length<=10&&page.choices.at(-1)?.id==='other','slot cap + Other')
   assert(page.choices.every(x=>x.title.length<=24),'row title limit')
   for(const iso of Object.values(page.values)){assert(/AM|PM/.test(clockLabel(iso)),'12 hour clock');assert(cairoDay(Date.parse(iso))===day,'Cairo day mismatch')}
  }
  s.at=cairoSlots(day,'afternoon',now)[0];assert(pickerPage('pick_confirm',s,now).choices.map(c=>c.id).join()==='yes,change','Yes/Change')
 }
})
Deno.test('Cairo slots skip DST gaps and preserve distinct UTC instants during repeated hours',()=>{
 const early=Date.parse('2026-04-01T00:00:00Z')
 const spring=['morning','afternoon','evening'].flatMap(p=>cairoSlots('2026-04-24',p,early))
 assert(spring.length===46,'spring DST should have 23 hours')
 const fall=['morning','afternoon','evening'].flatMap(p=>cairoSlots('2026-10-29',p,Date.parse('2026-10-01T00:00:00Z')))
 assert(fall.length===50&&new Set(fall).size===50,'fall repeated hour must preserve 25 actual hours')
})
Deno.test('full picker submits through coordinate_session only after Yes; duplicates and old pages cannot resubmit',async()=>{
 const f=fixture();await startTimePicker(f.db,f.offer,f.io,now)
 const first=f.latest();assert(first.kind==='pick_day','starts day')
 await f.click(first,'more_days');const second=f.latest();assert(second.ref.dayPage===9,'day pagination')
 await f.click(second,'day_a');assert(f.latest().kind==='pick_period','period stage')
 await f.click(f.latest(),'afternoon');assert(f.latest().kind==='pick_time','slot stage')
 await f.click(f.latest(),'more_times');assert(f.latest().ref.timePage===8,'time pagination')
 await f.click(f.latest(),'time_a');const confirm=f.latest();assert(confirm.kind==='pick_confirm'&&f.calls.length===0,'must wait for explicit Yes')
 await f.click(confirm,'yes');assert(f.calls.length===1&&f.maintained===1,'one proposal and maintenance')
 assert(f.calls[0].args.p_action==='propose'&&f.calls[0].args.p_actor==='tutor'&&f.calls[0].args.p_revision===7&&f.calls[0].args.p_at===confirm.ref.at,'reuse proposal identity/revision/time')
 assert(await f.click(confirm,'yes')==='duplicate'&&f.calls.length===1,'no duplicate proposal')
 assert(await f.click(first,'day_a')==='duplicate','old answered day stays consumed')
})
Deno.test('Change restarts selection; Other time keeps typed fallback scoped and never submits',async()=>{
 const f=fixture('ar');await startTimePicker(f.db,f.offer,f.io,now)
 await f.click(f.latest(),'day_c');await f.click(f.latest(),'evening');await f.click(f.latest(),'time_a');await f.click(f.latest(),'change')
 assert(f.latest().kind==='pick_day','change returns to day')
 await f.click(f.latest(),'day_c');await f.click(f.latest(),'evening');await f.click(f.latest(),'other')
 assert(f.calls.length===0&&f.replies.at(-1)?.includes('Ssession / 7'),'typed fallback scoped to current session')
})
Deno.test('wrong person, stale revision, expired offer and human/manual pauses cannot submit a proposal',async()=>{
 for(const variant of ['person','revision','expiry','human','manual','global']){
  const f=fixture();await startTimePicker(f.db,f.offer,f.io,now);await f.click(f.latest(),'day_c');await f.click(f.latest(),'afternoon');await f.click(f.latest(),'time_a');const q=f.latest()
  if(variant==='revision')f.tables.session_coordination[0].revision++
  if(variant==='expiry')f.tables.sessions[0].offer_expires_at=new Date(now-1000).toISOString()
  if(variant==='human')f.tables.chat_modes.push({line:'academy',number:f.offer.to_number,human_until:new Date(now+3600000).toISOString()})
  if(variant==='manual')f.tables.assistant_state.push({key:'scheduling_auto',value:'off'})
  if(variant==='global')f.tables.assistant_state.push({key:'whatsapp_replies_paused',value:'true'})
  await f.click(q,'yes',variant==='person'?'201000000009':f.offer.to_number)
  assert(f.calls.length===0,variant+' bypassed controls')
 }
})
Deno.test('new 3-button templates fall back to existing 2-button templates, never retry uncertain sends',async()=>{
 assert(TUTOR_PICKER_TEMPLATES.length===4,'new and counteroffer AR/EN templates')
 for(const template of TUTOR_PICKER_TEMPLATES as any[])assert(template.components[1].buttons.length===3,'template buttons')
 for(const uncertain of [false,true]){
  const f=fixture(),posts:any[]=[]
  const sender:Sender={...f.io.sender,windowPhone:async()=>null,post:async(p:any)=>{posts.push(p);return p.template.name.includes('_v2_')?(uncertain?{id:null}:{id:null,error:'not approved'}):{id:'legacy'}}}
  const r=await ask(f.db,sender,{to:f.offer.to_number,party:'tutor',kind:'offer_tutor',body:'Offer',lang:'en',choices:offerTutorChoices('en'),template:'tutor_time_offer_v2_btn',templateParams:['Friday','ref'],templateFallbacks:[{name:'tutor_time_offer_btn',choices:offerTutorChoices('en').slice(0,2)}]})
  assert(uncertain?posts.length===1:r.id==='legacy','template fallback/uncertainty')
  if(!uncertain)assert(posts.at(-1).template.components.filter((x:any)=>x.type==='button').length===2,'legacy payload must keep two buttons')
 }
})
Deno.test('picker interactive rejection gives a scoped typed fallback without calling the proposal engine',async()=>{
 const f=fixture();f.io.sender.post=async()=>({id:null,error:'interactive rejected'})
 await startTimePicker(f.db,f.offer,f.io,now)
 assert(f.sent.some(p=>p.body?.includes('Cairo time')&&p.body?.includes('Ssession / 7')),'typed fallback not sent')
 assert(f.calls.length===0,'fallback must never propose automatically')
})

Deno.test('several tutors hold one offer: a non-primary tutor can pick a time, wins the request, and the others are told',async()=>{
 const f=fixture()
 f.tables.profiles.push({id:'tutor2',role:'tutor',phone:'201000000002'})
 f.tables.sessions[0].candidate_tutor_ids=['tutor','tutor2']
 const offer2={...f.offer,to_number:'201000000002'} as Question
 await startTimePicker(f.db,offer2,f.io,now)
 const first=f.latest();assert(first.kind==='pick_day'&&first.ref.tutor_id==='tutor2','picker belongs to the tutor who pressed')
 await f.click(first,'day_c','201000000002');await f.click(f.latest(),'afternoon','201000000002');await f.click(f.latest(),'time_a','201000000002')
 await f.click(f.latest(),'yes','201000000002')
 assert(f.calls.length===1&&f.calls[0].args.p_actor==='tutor2','second tutor submitted the proposal')
 assert(f.notified.length===1&&f.notified[0].winner==='tutor2'&&f.notified[0].others.join()==='tutor','losing tutor is told')
 // The first tutor's picker is not valid for a stranger's phone.
 f.tables.sessions[0].candidate_tutor_ids=['tutor2']
 assert(!(await pickerValid(f.db,{session_id:'session',ref:{...f.state,tutor_id:'tutor'},to_number:'201000000001'} as any,now)),'a tutor who lost the race has no valid picker')
})
