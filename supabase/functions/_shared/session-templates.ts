import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, GRAPH, notifyAdmin } from './relay.ts'
import { adminCard } from './admin-card.ts'

// Neutral-number templates (tutors receive some of them, so no academy name). Used outside the 24-hour window.
export const SESSION_TEMPLATES = [
  { name: 'session_join_details', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'Reminder for your booked {{1}} session at {{2}}. It starts in 5 minutes.\nMeeting ID: {{3}}\nPasscode: {{4}}\nUse the button below to join.',
      example: { body_text: [['Mathematics', 'Thu 6 Nov, 4:00 pm', '812 3456 7890', '483920']] } },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Join Zoom', url: 'https://zoom.us/j/{{1}}', example: ['81234567890?pwd=abc123'] }] },
  ] },
  { name: 'session_recording_ready', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'The recording of your {{1}} session is ready. It stays available until {{2}}.\n\nWatch: {{3}}\n\nEnjoy the review.',
      example: { body_text: [['Mathematics', 'Sat 8 Nov, 6:00 pm', 'https://us06web.zoom.us/rec/share/abc123']] } },
  ] },
  { name: 'session_notes_ready', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'Your tutor sent notes for your {{1}} session:\n\n{{2}}\n\nThey are also saved in your dashboard.',
      example: { body_text: [['Mathematics', 'We covered derivatives. Practise questions 1 to 10 before next time.']] } },
  ] },
  { name: 'session_tutor_message', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'Your tutor replied about your {{1}} session:\n\n{{2}}\n\nReply here if you have more questions.',
      example: { body_text: [['Mathematics', 'Yes, focus on questions 3 to 7 for the exam.']] } },
  ] },
  { name: 'tutor_student_question', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'Your student from the {{1}} session asks:\n\n{{2}}\n\nReply to this message to answer.',
      example: { body_text: [['Mathematics', 'Could you send the notes from today?']] } },
  ] },
  { name: 'session_live_update', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'Update about your {{1}} session:\n\n{{2}}\n\nPlease reply to this message.',
      example: { body_text: [['Mathematics', 'Your connection dropped. Here is a new link: https://zoom.us/j/81234567890']] } },
  ] },
  // Reopens the 24-hour window from the CRM inbox, so a person can continue the conversation.
  { name: 'inbox_followup', category: 'UTILITY', language: 'ar', components: [
    { type: 'BODY', text: 'أهلاً بيك، عندنا رد على رسالتك الأخيرة. ابعتلنا أي رسالة هنا وهنكمل معاك.' },
    { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'نكمل' }] },
  ] },
  { name: 'session_time_offer', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'Proposed session time: {{1}}.\nReply OK to accept, or suggest another day and time.\nRef {{2}} (for our records).',
      example: { body_text: [['Fri 6 Nov, 4:00 pm (Africa/Cairo)', 'S8bd6cdf2 / 2']] } },
  ] },
  { name: 'session_time_agreed', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'Your session is confirmed for {{1}}. The join link arrives 5 minutes before it starts.\nRef {{2}} (for our records).',
      example: { body_text: [['Fri 6 Nov, 4:00 pm (Africa/Cairo)', 'S8bd6cdf2 / 2']] } },
  ] },
  { name: 'session_time_ask', category: 'UTILITY', language: 'en', components: [
    { type: 'BODY', text: 'The student cannot make {{1}}. Which day and time suits you instead?\nRef {{2}}\nPlease reply to this message.',
      example: { body_text: [['Fri 6 Nov, 4:00 pm (Africa/Cairo)', 'S8bd6cdf2 / 3']] } },
  ] },
]


const qr = (...titles: string[]) => ({ type: 'BUTTONS', buttons: titles.map((text) => ({ type: 'QUICK_REPLY', text })) })
const body = (text: string, example: string[]) => ({ type: 'BODY', text, example: { body_text: [example] } })
/** Quick-reply templates (outside the 24-hour window). Button order must match MENUS in buttons.ts. */
const BUTTON_TEMPLATES = [
  ['student_time_offer_btn', 'en', body('Proposed time for your session: {{1}}.\nRef {{2}}\nPlease choose below, or reply with another day and time.', ['Fri 6 Nov, 4:00 pm', 'S8bd6cdf2 / 2']), qr('Confirm', 'Suggest another time')],
  ['student_time_offer_btn', 'ar', body('الموعد المقترح لحصتك: {{1}}.\nالمرجع {{2}}\nاختار من الأزرار، أو رد بيوم وساعة بديلة.', ['الجمعة 6 نوفمبر 4:00 م', 'S8bd6cdf2 / 2']), qr('تأكيد الموعد', 'اقترح موعد آخر')],
  ['tutor_time_offer_btn', 'en', body('Proposed session time: {{1}}.\nRef {{2}}\nPlease choose below, or reply with another day and time.', ['Fri 6 Nov, 4:00 pm', 'S8bd6cdf2 / 2']), qr('Accept', 'Suggest another time')],
  ['tutor_time_offer_btn', 'ar', body('الموعد المقترح للحصة: {{1}}.\nالمرجع {{2}}\nاختار من الأزرار، أو رد بيوم وساعة بديلة.', ['الجمعة 6 نوفمبر 4:00 م', 'S8bd6cdf2 / 2']), qr('موافق', 'اقترح موعد آخر')],
  ['session_reminder_btn', 'en', body('Your {{1}} session starts in 5 minutes ({{2}}).\nJoin here: {{3}}\nNeed anything? Choose below.', ['Mathematics', 'Thu 6 Nov, 4:00 pm', 'https://zoom.us/j/81234567890']), qr('Join session', 'Change time', 'I have a problem')],
  ['session_reminder_btn', 'ar', body('حصة {{1}} تبدأ بعد 5 دقائق ({{2}}).\nرابط الدخول: {{3}}\nمحتاج حاجة؟ اختار من الأزرار.', ['الرياضيات', 'الخميس 4:00 م', 'https://zoom.us/j/81234567890']), qr('ادخل الحصة', 'تغيير الموعد', 'عندي مشكلة')],
  ['student_session_menu', 'en', body('Your {{1}} session has ended. What do you need?', ['Mathematics']), qr('Notes', 'Recording', 'Ask the tutor', 'Book another session')],
  ['student_session_menu', 'ar', body('انتهت حصة {{1}}. محتاج إيه؟', ['الرياضيات']), qr('الملاحظات', 'التسجيل', 'اسأل المدرّس', 'احجز حصة جديدة')],
  ['tutor_early_end_btn', 'en', body('Your {{1}} session (ref {{2}}) was interrupted. Was there a problem, or is the session finished?', ['Mathematics', 'S-1001']), qr("Problem - new link", 'Session finished')],
  ['tutor_early_end_btn', 'ar', body('حصة {{1}} (المرجع {{2}}) اتقطعت. هل في مشكلة، ولا الحصة خلصت؟', ['الرياضيات', 'S-1001']), qr('مشكلة - رابط جديد', 'الحصة خلصت')],
  ['tutor_student_left_btn', 'en', body('Your student has not come back to the {{1}} session (ref {{2}}). What would you like to do?', ['Mathematics', 'S-1001']), qr('Wait', 'New link', 'End session')],
  ['tutor_student_left_btn', 'ar', body('الطالب لسه مارجعش لحصة {{1}} (المرجع {{2}}). تحب تعمل إيه؟', ['الرياضيات', 'S-1001']), qr('استنى', 'رابط جديد', 'إنهاء الحصة')],
  ['tutor_session_end_btn', 'en', body('Thank you! The {{1}} session (ref {{2}}) has ended. Please send your notes here.', ['Mathematics', 'S-1001']), qr('Upload notes', 'Report a problem')],
  ['tutor_session_end_btn', 'ar', body('شكرًا! حصة {{1}} (المرجع {{2}}) انتهت. ابعت الملاحظات هنا من فضلك.', ['الرياضيات', 'S-1001']), qr('رفع الملاحظات', 'الإبلاغ عن مشكلة')],
  ['tutor_new_session_btn', 'en', body('Hello {{1}}, new session request: {{2}} with {{3}}, {{4}} ({{5}} min).\nBrief: {{6}}\nMaterials ({{7}}): {{8}}\nPlease check the details above and let us know if this time works for you. Choose one of the buttons below to reply.', ['Mohamed', 'Mathematics', 'Sara', 'Thu 6 Nov, 4:00 pm (Africa/Cairo)', '60', 'Review chapter 2', '2', 'https://drive.google.com/drive/folders/abc']), qr('Accept', 'Suggest another time')],
  ['tutor_new_session_btn', 'ar', body('أهلاً {{1}}، طلب حصة جديد: {{2}} مع {{3}}، {{4}} ({{5}} دقيقة).\nالمطلوب: {{6}}\nالماتريال ({{7}}): {{8}}\nهل الموعد مناسب؟ اختار من الأزرار.', ['محمد', 'الرياضيات', 'سارة', 'الخميس 4:00 م (Africa/Cairo)', '60', 'Review chapter 2', '2', 'https://drive.google.com/drive/folders/abc']), qr('موافق', 'اقترح موعد آخر')],
  ['admin_agreement_btn', 'en', body('Final agreement: {{1}} ({{2}}). Approve and place it in the CRM?', ['S-1001 Maths, Sara and Ahmed, Fri 6 Nov 4:00 pm', 'the agreed time']), qr('Approve', 'Reject')],
  ['admin_review_btn', 'en', body('Booking {{1}} ended after a disruption and needs your review: {{2}}. Please choose.', ['S-1001', 'tutor never returned, attended 20 of 60 min']), qr('Make-up', 'Treat as finished', 'Cancel')],
].map(([name, language, b, buttons]) => ({ name, category: 'UTILITY', language, components: [b, buttons] }))

// New three-button versions preserve the approved two-button names as independent fallbacks.
export const TUTOR_PICKER_TEMPLATES = BUTTON_TEMPLATES
  .filter(t => ['tutor_new_session_btn', 'tutor_time_offer_btn'].includes(String(t.name)))
  .map(t => ({ ...t, name: String(t.name).replace('_btn', '_v2_btn'), components: [t.components[0],
    t.language === 'en' ? qr('Accept', 'Suggest another time', "Can't take it") : qr('موافق', 'اقترح موعد آخر', 'مش هقدر'),
  ] }))

export const MARKETING_TEMPLATES = [
  {
    name: 'academy_academic_support',
    category: 'MARKETING',
    language: 'ar',
    components: [
      {
        type: 'BODY',
        text: 'مرحباً بك! 👋\n\nمع متطلبات الفصل الدراسي وضغط المقررات، يسر أكسيوم أكاديمي (Axiom Academy) تقديم الدعم الأكاديمي لطلاب الجامعات:\n\n🔹 مراجعة وشرح المواد الهندسية والجامعية.\n🔹 مراجعات مركزة قبل الميدترم والفاينال.\n🔹 جلسات تعليمية خاصة ومكثفة مع نخبة من الأساتذة والمهندسين.\n\nإذا كنت ترغب في تحسين مستواك الدراسي أو الاستفسار عن مادة معينة، يسعدنا تواصلك معنا دائماً.',
      },
      {
        type: 'FOOTER',
        text: 'أكسيوم أكاديمي',
      },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'استفسار عن المواد' },
          { type: 'QUICK_REPLY', text: 'تحدث مع مستشار' },
        ],
      },
    ],
  },
  {
    name: 'academy_exam_project_help',
    category: 'MARKETING',
    language: 'ar',
    components: [
      {
        type: 'BODY',
        text: 'أهلاً بك! 🎓\n\nمحتاج حد يشرحلك موادك الجامعية خطوة بخطوة؟\n\nفي أكسيوم أكاديمي بنقدّم حصص لايف أونلاين على زووم مع مدرسين متخصصين، على منهج جامعتك وبمواعيد تناسبك، وتسجيل الحصة يفضل معاك.\n\nاختار من الأزرار تحت عشان نبدأ:',
      },
      {
        type: 'FOOTER',
        text: 'Axiom Academy',
      },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'عايز أحجز حصة' },
          { type: 'QUICK_REPLY', text: 'تفاصيل التسجيل' },
        ],
      },
    ],
  },
  {
    name: 'academy_semester_checkin',
    category: 'MARKETING',
    language: 'ar',
    components: [
      {
        type: 'BODY',
        text: 'أهلاً ومرحباً بك! ✨\n\nحابين نطمن عليك في الترم ده، ونفكرك إن مدرسين أكسيوم أكاديمي موجودين عشان يساعدوك في:\n\n• مراجعات الميدترم والفاينال.\n• شرح المواد الصعبة في حصص لايف.\n• تنظيم المذاكرة قبل الامتحانات.\n\nبالتوفيق دايماً، ولو محتاج حاجة دوس على الأزرار تحت:',
      },
      {
        type: 'FOOTER',
        text: 'أكسيوم أكاديمي',
      },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'استشارة دراسية' },
          { type: 'QUICK_REPLY', text: 'احجز حصة' },
        ],
      },
    ],
  },
]

/** Submits any missing template to Meta, at most once a day (or forced). */
export async function ensureSessionTemplates(db: SupabaseClient, force = false) {
  const day = new Date().toISOString().slice(0, 10)
  const { data: st } = await db.from('assistant_state').select('value').eq('key', 'session_templates').maybeSingle()
  if (!force && st?.value === day) return
  await db.from('assistant_state').upsert({ key: 'session_templates', value: day, updated_at: new Date().toISOString() })

  const candidateWabas = new Set<string>([
    env('WHATSAPP_WABA_ID'),
    env('ACADEMY_WABA_ID'),
  ].filter(Boolean))
  const { data: pw } = await db.from('assistant_state').select('value').eq('key', 'academy_waba_id').maybeSingle()
  if (pw?.value) candidateWabas.add(pw.value)

  const auth = { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` }
  const allTemplates = [...SESSION_TEMPLATES, ...BUTTON_TEMPLATES, ...TUTOR_PICKER_TEMPLATES, ...MARKETING_TEMPLATES]

  for (const W of candidateWabas) {
    const listRes = await fetch(`${GRAPH}/${W}/message_templates?fields=name,language,status&limit=200`, { headers: auth })
    const list = await listRes.json().catch(() => ({ error: { message: 'json_parse_failed' } }))
    if (list.error) {
      await db.from('assistant_state').upsert({
        key: `template_list_error_${W}`,
        value: String(list.error.message || JSON.stringify(list.error)).slice(0, 500),
        updated_at: new Date().toISOString(),
      })
      continue
    }

    const have = new Map<string, string>((list.data ?? []).map((t: { name: string; language: string; status: string }) => [`${t.name}:${t.language}`, t.status]))

    for (const t of allTemplates) {
      const existingStatus = have.get(`${t.name}:${t.language}`)
      if (existingStatus) {
        await noteTemplateStatus(db, W, String(t.name), String(t.language), existingStatus)
        continue
      }
      const r = await (await fetch(`${GRAPH}/${W}/message_templates`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(t),
      })).json().catch((e) => ({ error: { message: String(e) } }))

      const record = r.error
        ? { error: r.error.error_user_msg ?? r.error.message, code: r.error.code }
        : { id: r.id, status: r.status ?? 'PENDING', category: r.category ?? t.category }

      await db.from('assistant_state').upsert({
        key: `template_status_${W}_${t.name}_${t.language}`,
        value: JSON.stringify(record).slice(0, 1000),
        updated_at: new Date().toISOString(),
      })
    }
  }
}

/** Scenario 55: statuses that stop a template from sending. */
const BAD_TEMPLATE = new Set(['REJECTED', 'PAUSED', 'DISABLED', 'PENDING_DELETION', 'DELETED', 'ARCHIVED', 'LIMIT_EXCEEDED'])
const usedTemplates = () => new Set([...SESSION_TEMPLATES, ...BUTTON_TEMPLATES, ...TUTOR_PICKER_TEMPLATES, ...MARKETING_TEMPLATES].map((x) => String(x.name)))

/** Stores a template's status (webhook or poll) and tells the admin when one of ours stops or comes back. */
export async function noteTemplateStatus(db: SupabaseClient, waba: string, name: string, language: string, status: string, reason?: string | null) {
  const key = `template_status_${waba}_${name}_${language}`
  const up = String(status || '').toUpperCase()
  if (!up) return false
  const { data: prev } = await db.from('assistant_state').select('value').eq('key', key).maybeSingle()
  let before: string | null = null
  try { before = JSON.parse(prev?.value ?? 'null')?.status ?? null } catch { before = null }
  if (before === up) return false
  await db.from('assistant_state').upsert({ key, value: JSON.stringify({ status: up, ...(reason ? { reason: String(reason).slice(0, 300) } : {}) }), updated_at: new Date().toISOString() })
  if (!usedTemplates().has(name)) return true
  const wasBad = before ? BAD_TEMPLATE.has(before) : false
  if (BAD_TEMPLATE.has(up) && !wasBad) {
    await notifyAdmin(db, adminCard({ icon: '⚠️', title: 'قالب واتساب اتوقف', rows: [['القالب', `${name} (${language})`], ['الحالة', `${before ?? '—'} ← ${up}`], ['السبب', reason && reason !== 'NONE' ? String(reason) : null],
      ['البديل', 'الرسايل بتروح بالقالب التالي لو موجود، ولو مفيش: إيميل للطالب وإشعار على المنصة']], ask: 'راجع القالب في WhatsApp Manager أو اطلب مراجعة' })).catch(() => {})
  } else if (up === 'APPROVED' && wasBad) {
    await notifyAdmin(db, adminCard({ icon: '✅', title: 'قالب واتساب رجع شغال', rows: [['القالب', `${name} (${language})`], ['الحالة', `${before} ← APPROVED`]] })).catch(() => {})
  }
  return true
}

/** Hourly: re-reads the statuses of our templates, so a stop is caught even if the webhook field is not subscribed. */
export async function templateHealth(db: SupabaseClient, force = false) {
  const hour = new Date().toISOString().slice(0, 13)
  const { data: st } = await db.from('assistant_state').select('value').eq('key', 'template_health').maybeSingle()
  if (!force && st?.value === hour) return 0
  await db.from('assistant_state').upsert({ key: 'template_health', value: hour, updated_at: new Date().toISOString() })
  const wabas = new Set<string>([env('WHATSAPP_WABA_ID'), env('ACADEMY_WABA_ID')].filter(Boolean))
  const { data: pw } = await db.from('assistant_state').select('value').eq('key', 'academy_waba_id').maybeSingle()
  if (pw?.value) wabas.add(pw.value)
  const used = usedTemplates()
  let changed = 0
  for (const W of wabas) {
    const list = await (await fetch(`${GRAPH}/${W}/message_templates?fields=name,language,status,rejected_reason&limit=200`, { headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` } })).json().catch(() => null)
    for (const x of (list?.data ?? []) as { name: string; language: string; status: string; rejected_reason?: string }[]) {
      if (used.has(x.name) && await noteTemplateStatus(db, W, x.name, x.language, x.status, x.rejected_reason)) changed++
    }
  }
  return changed
}

/** Templates (by name) that can't send from the session number right now: every stored language is stopped. */
export async function unusableTemplates(db: SupabaseClient, names: string[]): Promise<Set<string>> {
  const W = env('WHATSAPP_WABA_ID')
  if (!W || !names.length) return new Set()
  const { data } = await db.from('assistant_state').select('key, value').in('key', names.flatMap((n) => ['ar', 'en', 'en_US'].map((l) => `template_status_${W}_${n}_${l}`)))
  const by = new Map<string, boolean[]>()
  for (const r of data ?? []) {
    const name = names.find((n) => r.key.startsWith(`template_status_${W}_${n}_`))
    if (!name) continue
    let status = ''
    try { status = JSON.parse(r.value)?.status ?? '' } catch { status = '' }
    by.set(name, [...(by.get(name) ?? []), BAD_TEMPLATE.has(String(status).toUpperCase())])
  }
  return new Set([...by].filter(([, bad]) => bad.length > 0 && bad.every(Boolean)).map(([n]) => n))
}

export { BUTTON_TEMPLATES }
