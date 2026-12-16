/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST query fixtures */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { sendScheduleMessage, replyScheduleMessage } from '../functions/_shared/session-messaging.ts'
import { recordWhatsAppDelivery } from '../functions/_shared/whatsapp-delivery.ts'
const assert = (value: unknown, reason: string) => { if (!value) throw new Error(reason) }
for (const scenario of ['student public chat','tutor with public chat','student neutral chat','closed window','student public reply','tutor public reply','tutor legacy neutral','tutor legacy public','paused'] as const) {
 Deno.test(`Session message routing: ${scenario}`, async () => {
  const oldFetch=globalThis.fetch, oldPhone=Deno.env.get('WHATSAPP_PHONE_ID')
  Deno.env.set('WHATSAPP_PHONE_ID','neutral-line')
  const calls:any[]=[]
  const db={from(table:string){
   const fields:Record<string,unknown>={}
   const get=(single=false)=>{
    let rows:any[]=[]
    if(table==='assistant_state')rows=[{value:fields.key==='academy_phone_id'?'public-line':scenario==='paused'?'true':'false'}]
    if(table==='academy_messages'&&fields.wa_message_id==='legacy-id')rows=scenario==='tutor legacy public'?[{id:'public-inbound'}]:[]
    else if(table==='academy_messages'&&fields.direction==='in'&&!['closed window','student neutral chat'].includes(scenario))rows=[{id:'public-inbound'}]
    if(table==='whatsapp_inbox'&&scenario==='student neutral chat')rows=[{id:'neutral-inbound'}]
    if(table==='whatsapp_inbox'&&scenario.includes('legacy')&&fields.phone_number_id===null)rows=[{wa_message_id:'legacy-id'}]
    return {data:single?rows[0]||null:rows,error:null}
   }
   const q:any={select:()=>q,eq:(k:string,v:unknown)=>{fields[k]=v;return q},is:(k:string,v:unknown)=>{fields[k]=v;return q},gte:()=>q,limit:()=>q,insert:()=>q,maybeSingle:()=>Promise.resolve(get(true)),then:(r:any)=>Promise.resolve(get()).then(r)}
   return q
  }} as unknown as SupabaseClient
  globalThis.fetch=async(url,init)=>{
   if(String(url).includes('/rest/v1/whatsapp_outbox'))return Response.json({})
   assert(String(url).includes('graph.facebook.com'),'unexpected request')
   const body=JSON.parse(String(init?.body));calls.push({url:String(url),body})
   return scenario==='closed window'?Response.json({error:{message:'Template pending approval',code:132001}},{status:400}):Response.json({messages:[{id:'wamid-test'}]})
  }
  try {
   let sent
   if(scenario.includes('reply'))sent=await replyScheduleMessage(db,'201234567890',scenario.startsWith('tutor')?'tutor':'student','public-line','ممكن تأكد الموعد؟','incoming-test')
   else sent=await sendScheduleMessage(db,'201234567890',scenario.startsWith('tutor')?'tutor':'student','session_time_offer','Friday 6 November 4 PM','S12345678 / 2')
   if(scenario==='paused'){assert(calls.length===0,'pause must prevent all sends');return}
   assert(calls.length===1,'exactly one send, no unsafe free-text fallback')
   const call=calls[0]
   if(scenario==='student public chat'||scenario==='student public reply'){
    assert(call.url.includes('/public-line/messages'),'student must receive from their existing public chat')
    assert(sent.sender_phone_id==='public-line'&&call.body.type==='text','public window uses text')
   }else{
    assert(call.url.includes('/neutral-line/messages'),'neutral sender expected')
    if(scenario.startsWith('tutor'))assert(!call.body.text?.body.includes('Axiom'),'no tutor branding')
   }
   if(scenario==='tutor legacy neutral')assert(call.body.type==='text','legacy neutral inbound must preserve its window')
   if(scenario==='tutor legacy public')assert(call.body.type==='template','public inbound cannot open the neutral line window')
   if(scenario==='tutor public reply')assert(!call.body.context,'do not quote a public message from the neutral sender')
   if(scenario==='closed window')assert(!sent.id&&sent.error_code===132001&&call.body.type==='template','outside window only templates permitted')
  }finally{globalThis.fetch=oldFetch;if(oldPhone===undefined)Deno.env.delete('WHATSAPP_PHONE_ID');else Deno.env.set('WHATSAPP_PHONE_ID',oldPhone)}
 })
}
Deno.test('Delivery receipt handler stores real provider statuses while AI is paused',async()=>{
 let params:any
 const db={rpc:(name:string,args:any)=>{assert(['record_whatsapp_delivery','advance_wa_message_status'].includes(name),'correct receipt RPC');if(name==='record_whatsapp_delivery')params=args;return Promise.resolve({data:{},error:null})}} as unknown as SupabaseClient
 await recordWhatsAppDelivery(db,{id:'wamid-test',status:'failed',recipient_id:'201234567890',timestamp:'1793810000',errors:[{code:131047,error_data:{details:'Window closed'}}]},'neutral-line')
 assert(params.p_status==='failed'&&params.p_code===131047&&params.p_phone==='neutral-line','failure and sender must be retained')
})
