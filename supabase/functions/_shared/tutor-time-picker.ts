import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { Choice, Question } from './buttons.ts'
import { ask, interactive, type Sender } from './buttons.ts'
import { isHuman } from './chat-mode.ts'
import { whatsAppRepliesPaused } from './whatsapp-control.ts'
import { notifyAdmin, waNumber } from './relay.ts'
import { extBusy, hasExtOverlap, normPhone, type ExtBusyMap, type ExtBusyRange } from './ext-feed.ts'

export type PickerLang = 'ar' | 'en'
export type PickerState = { revision: number; tutor_id: string; lang: PickerLang; dayPage?: number; dayStart?: string; day?: string; period?: string; timePage?: number; at?: string }
export const PICKER_KINDS = ['pick_day', 'pick_period', 'pick_time', 'pick_confirm'] as const
export const PICKER_TZ = 'Africa/Cairo'
const MIN = 60000
const DAY = 86400000
const T = {
 en: { day:'Choose a day (Cairo time).', moreDays:'More days', period:'Choose a time of day (Cairo time).', morning:'Morning', afternoon:'Afternoon', evening:'Evening', time:'Choose a time (Cairo time).', moreTimes:'More times', other:'Other time', confirm:'Suggest this time? (Cairo)', yes:'Yes', change:'Change', choose:'Choose', typed:'Type the time you prefer, e.g. "tomorrow 4:30 PM" (Cairo time).', stale:'This offer changed or expired. Open the latest offer.', paused:'The team is handling this conversation. Your request was sent to them.', sent:'Your proposed time was sent to the student. Final confirmation still needs the team.', error:'The time could not be submitted. Please open the latest offer and try again.' },
 ar: { day:'اختار اليوم (بتوقيت القاهرة).', moreDays:'أيام تانية', period:'اختار الفترة (بتوقيت القاهرة).', morning:'صباحًا', afternoon:'بعد الظهر', evening:'مساءً', time:'اختار الساعة (بتوقيت القاهرة).', moreTimes:'مواعيد تانية', other:'ميعاد تاني', confirm:'تقترح الميعاد ده؟ (القاهرة)', yes:'أيوه', change:'تغيير', choose:'اختار', typed:'اكتب الميعاد اللي يناسبك، مثلًا: "بكرة 4:30 العصر" (بتوقيت القاهرة).', stale:'الاقتراح ده اتغير أو انتهى. افتح آخر طلب.', paused:'الفريق بيتابع المحادثة دي. طلبك اتبعت لهم.', sent:'بعتنا اقتراحك للطالب. التأكيد النهائي لسه محتاج موافقة الفريق.', error:'مقدرناش نسجل الميعاد. افتح آخر طلب وجرب تاني.' },
}
const partFormatter = new Intl.DateTimeFormat('en-CA', { timeZone:PICKER_TZ, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
const parts = (ms: number) => Object.fromEntries(partFormatter.formatToParts(ms).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]))
export const cairoDay = (ms: number) => { const p=parts(ms);return `${p.year}-${p.month}-${p.day}` }
const nextDay = (ymd: string, offset: number) => new Date(Date.parse(`${ymd}T12:00:00Z`)+offset*DAY).toISOString().slice(0,10)
export const clockLabel = (iso: string) => new Intl.DateTimeFormat('en-US',{ timeZone:PICKER_TZ,hour:'numeric',minute:'2-digit',hour12:true }).format(new Date(iso))
const dateLabel = (day: string, lang: PickerLang) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', {timeZone:PICKER_TZ,weekday:'short',month:'short',day:'numeric'}).format(new Date(`${day}T12:00:00Z`))

/** Enumerate actual UTC instants, then project into Cairo. DST gaps disappear and repeated times remain distinct. */
export function cairoSlots(day: string, period: string, now = Date.now()): string[] {
 if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !['day','morning','afternoon','evening'].includes(period)) return []
 const base=Date.parse(`${day}T00:00:00Z`), out:string[]=[]
 if (!Number.isFinite(base)) return []
 for(let ms=base-12*3600000;ms<base+36*3600000;ms+=30*MIN){
  const p=parts(ms), hour=Number(p.hour)
  if (`${p.year}-${p.month}-${p.day}`!==day || Number(p.minute)%30!==0 || ms<now+10*MIN || ms>now+180*DAY) continue
  if (period==='day' ? hour>=8 && Number(p.minute)===0 : period==='morning' ? hour<12 : period==='afternoon' ? hour>=12&&hour<18 : hour>=18) out.push(new Date(ms).toISOString())
 }
 return out
}
export function pickerPage(kind: typeof PICKER_KINDS[number], s: PickerState, now = Date.now(), busyRanges: ExtBusyRange[] = [], durationMin = 60): {body:string;choices:Choice[];values:Record<string,string>;list:boolean} {
 const t=T[s.lang], values:Record<string,string>={}, choices:Choice[]=[]
 if(kind==='pick_day'){
  const offset=Math.max(0,Math.min(171,Math.trunc(s.dayPage??0)))
  for(let i=0;i<9&&offset+i<180;i++) {const id=`day_${String.fromCharCode(97+i)}`,day=nextDay(s.dayStart ?? cairoDay(now),offset+i);values[id]=day;choices.push({id,title:dateLabel(day,s.lang)})}
  if(offset+9<180)choices.push({id:'more_days',title:t.moreDays})
  return {body:t.day,choices,values,list:true}
 }
 if(kind==='pick_period') return {body:`${dateLabel(s.day!,s.lang)}\n${t.period}`,choices:['morning','afternoon','evening'].map(id=>({id,title:t[id as 'morning']})),values,list:false}
 if(kind==='pick_time'){
  const all=cairoSlots(s.day!,s.period!,now).filter((iso)=>{
   if(!busyRanges.length)return true
   const ms=Date.parse(iso),end=ms+Math.max(1,durationMin)*MIN
   return !busyRanges.some((r)=>{const rs=Date.parse(r.start),re=Date.parse(r.end);return Number.isFinite(rs)&&Number.isFinite(re)&&rs<end&&re>ms})
  }),offset=Math.max(0,Math.trunc(s.timePage??0))
  for(const [i,iso] of all.slice(offset,offset+8).entries()){
   const id=`time_${String.fromCharCode(97+i)}`;values[id]=iso
   const label=clockLabel(iso), duplicates=all.filter(x=>clockLabel(x)===label).length>1
   const zone=duplicates ? ' '+new Intl.DateTimeFormat('en',{timeZone:PICKER_TZ,timeZoneName:'shortOffset'}).formatToParts(new Date(iso)).find(p=>p.type==='timeZoneName')?.value : ''
   choices.push({id,title:label+zone})
  }
  if(offset+8<all.length)choices.push({id:'more_times',title:t.moreTimes})
  choices.push({id:'other',title:t.other})
  return {body:`${dateLabel(s.day!,s.lang)}\n${t.time}`,choices,values,list:true}
 }
 return {body:`${t.confirm}\n${dateLabel(cairoDay(Date.parse(s.at!)),s.lang)} · ${clockLabel(s.at!)}`,choices:[{id:'yes',title:t.yes},{id:'change',title:t.change}],values,list:false}
}

/** Existing offers carry a language; recent written replies override it. No LLM call or new profile field. */
export async function tutorLanguage(db: SupabaseClient, number: string, fallback: PickerLang = 'ar'): Promise<PickerLang> {
 try {
  const [{data:a},{data:b}]=await Promise.all([
   db.from('academy_messages').select('body, created_at').eq('number',number).eq('direction','in').eq('kind','text').order('created_at',{ascending:false}).limit(8),
   db.from('whatsapp_inbox').select('body, received_at').eq('from_number',number).eq('kind','text').order('received_at',{ascending:false}).limit(8),
  ])
  const rows=[...(a??[]).map(x=>({body:x.body,at:x.created_at})),...(b??[]).map(x=>({body:x.body,at:x.received_at}))].sort((x,y)=>String(y.at).localeCompare(String(x.at)))
  for(const x of rows){if(/[\u0621-\u064A]/.test(x.body??''))return 'ar';if(/[a-z]/i.test(x.body??''))return 'en'}
 } catch { /* absent old inbox fixture or unavailable history: preserve offer language */ }
 return fallback
}

export async function pickerValid(db: SupabaseClient, q: Pick<Question,'session_id'|'ref'|'to_number'>, now=Date.now()) {
 const s=q.ref as unknown as PickerState
 const [{data:c,error:ce},{data:row,error:se},{data:tutor,error:te}]=await Promise.all([
  db.from('session_coordination').select('state, revision, tutor_id').eq('session_id',q.session_id).maybeSingle(),
  db.from('sessions').select('status, schedule_state, lifecycle_state, offer_expires_at, candidate_tutor_ids').eq('id',q.session_id).maybeSingle(),
  db.from('profiles').select('role, phone').eq('id',s.tutor_id).maybeSingle(),
 ])
 return !ce&&!se&&!te&&Boolean(c&&row&&tutor?.role==='tutor'&&waNumber(tutor.phone)===waNumber(q.to_number)&&(c.tutor_id===s.tutor_id||(Array.isArray(row.candidate_tutor_ids)&&row.candidate_tutor_ids.includes(s.tutor_id)))&&c.revision===s.revision&&c.state==='open'&&['requested','scheduled'].includes(row.status)&&row.schedule_state!=='confirmed'&&row.lifecycle_state!=='OFFER_EXPIRED'&&(!row.offer_expires_at||Date.parse(row.offer_expires_at)>now))
}
export type PickerIO = { notifyOthers?:(sessionId:string,winner:string,others:string[])=>Promise<unknown>; sender: Sender; reply:(body:string)=>Promise<unknown>; maintenance:(db:SupabaseClient)=>Promise<unknown>; alert:typeof notifyAdmin }
async function paused(db: SupabaseClient, to:string) {
 const [{data:mode,error},a,b,global]=await Promise.all([db.from('assistant_state').select('value').eq('key','scheduling_auto').maybeSingle(),isHuman(db,'academy',to),isHuman(db,'tutoring',to),whatsAppRepliesPaused(db)])
 return Boolean(error||mode?.value==='off'||a||b||global)
}
async function sendPage(db: SupabaseClient, to:string, sessionId:string, kind: typeof PICKER_KINDS[number], state:PickerState, io:PickerIO, now:number) {
 let busyRanges: ExtBusyRange[] = [], durationMin = 60
 if (kind === 'pick_time' && state.day) {
  const base = Date.parse(`${state.day}T00:00:00Z`)
  const [extMap, { data: sess }] = await Promise.all([
   Number.isFinite(base) ? extBusy([to], new Date(base - 12 * 3600000).toISOString(), new Date(base + 36 * 3600000).toISOString()) : Promise.resolve({} as ExtBusyMap),
   db.from('sessions').select('duration').eq('id', sessionId).maybeSingle(),
  ])
  busyRanges = extMap[normPhone(to)] ?? []
  durationMin = sess?.duration ?? 60
 }
 const page=pickerPage(kind,state,now,busyRanges,durationMin)
 // Only one active picker per tutor/session/revision. An old page must never submit an old selection.
 await db.from('wa_questions').update({expires_at:new Date(now-1).toISOString()}).eq('session_id',sessionId).eq('to_number',to).in('kind',[...PICKER_KINDS]).is('answered_at',null)
 const r=await ask(db,io.sender,{to,party:'tutor',kind,sessionId,body:page.body,choices:page.choices,lang:state.lang,ref:{...state,values:page.values},expiresMin:30,fallbackText:`${T[state.lang].typed}\nS${sessionId.slice(0,8)} / ${state.revision}`})
 if(!r.id)await io.reply(`${T[state.lang].typed}\nS${sessionId.slice(0,8)} / ${state.revision}`)
 return r
}
export async function startTimePicker(db: SupabaseClient, q:Question, io:PickerIO, now=Date.now()) {
 const {data:c}=await db.from('session_coordination').select('tutor_id').eq('session_id',q.session_id).maybeSingle()
 // Several tutors may hold the same offer: the picker belongs to whoever pressed the button.
 const {data:cs}=await db.from('sessions').select('candidate_tutor_ids').eq('id',q.session_id).maybeSingle()
 const ids=[...new Set([...(Array.isArray(cs?.candidate_tutor_ids)?cs.candidate_tutor_ids:[]),c?.tutor_id].filter(Boolean))] as string[]
 const {data:cands}=ids.length?await db.from('profiles').select('id, phone').in('id',ids):{data:[]}
 const mine=(cands??[]).find((p:{id:string;phone:string|null})=>waNumber(p.phone)===waNumber(q.to_number))
 const lang=await tutorLanguage(db,q.to_number,q.ref.lang==='en'?'en':'ar')
 const state:PickerState={revision:Number(q.ref.revision),tutor_id:mine?.id??c?.tutor_id??'',lang,dayPage:0,dayStart:cairoDay(now)}
 const bound={...q,ref:{...state}}
 if(!q.session_id||!await pickerValid(db,bound,now)){await io.reply(T[lang].stale);return}
 if(await paused(db,q.to_number)){await io.alert(db,`Tutor requested another time for ${q.session_id}; scheduling is paused.`);await io.reply(T[lang].paused);return}
 await sendPage(db,q.to_number,q.session_id,'pick_day',state,io,now)
}
export async function advanceTimePicker(db:SupabaseClient,q:Question,choice:string,io:PickerIO,now=Date.now()) {
 const s=q.ref as unknown as PickerState,t=T[s.lang==='en'?'en':'ar']
 if(!q.session_id||!await pickerValid(db,q,now)){await io.reply(t.stale);return}
 if(await paused(db,q.to_number)){await io.alert(db,`Tutor time selection for ${q.session_id} held while scheduling is paused.`);await io.reply(t.paused);return}
 const values=q.ref.values as Record<string,string>|undefined
 let next:typeof PICKER_KINDS[number]
 if(q.kind==='pick_day'){
  if(choice==='more_days'){s.dayPage=(s.dayPage??0)+9;next='pick_day'}
  else if(values?.[choice]){s.day=values[choice];s.period='day';s.timePage=0;next='pick_time'}else return
 } else if(q.kind==='pick_period'){
  if(!['morning','afternoon','evening'].includes(choice))return
  s.period=choice;s.timePage=0;next='pick_time'
 } else if(q.kind==='pick_time'){
  if(choice==='other'){await io.reply(`${t.typed}\nS${q.session_id.slice(0,8)} / ${s.revision}`);return}
  if(choice==='more_times'){s.timePage=(s.timePage??0)+8;next='pick_time'}
  else if(values?.[choice]){s.at=values[choice];next='pick_confirm'}else return
 } else if(q.kind==='pick_confirm'){
  if(choice==='change'){s.dayPage=0;delete s.at;next='pick_day'}
  else if(choice==='yes'){
   if(!s.at||!cairoSlots(s.day!,s.period!,now).includes(s.at)){await io.reply(t.stale);return}
   const ms=Date.parse(s.at)
   const {data:sess}=await db.from('sessions').select('duration').eq('id',q.session_id).maybeSingle()
   const dur=sess?.duration??60
   const extMap=await extBusy([q.to_number],new Date(ms).toISOString(),new Date(ms+dur*MIN).toISOString())
   if(hasExtOverlap(extMap,q.to_number,ms,dur)){await io.reply(t.error);return}
   const {data:r,error}=await db.rpc('coordinate_session',{p_session:q.session_id,p_actor:s.tutor_id,p_revision:s.revision,p_action:'propose',p_at:s.at})
   if(error||!r?.ok){await io.reply(t.error);return}
   await io.reply(r.action==='escalate'?t.paused:t.sent)
   if(Array.isArray(r.other_tutors)&&r.other_tutors.length&&io.notifyOthers)await io.notifyOthers(q.session_id,s.tutor_id,r.other_tutors)
   await io.maintenance(db)
   return
  }else return
 }else return
 await sendPage(db,q.to_number,q.session_id,next,s,io,now)
}

// Exported for payload-level tests: all rendered lists stay within Meta's row/button caps.
export const pickerPayload = (to:string,qid:string,kind:typeof PICKER_KINDS[number],state:PickerState,now:number) => {const p=pickerPage(kind,state,now);return interactive(to,qid,p.body,p.choices,p.list,state.lang)}
