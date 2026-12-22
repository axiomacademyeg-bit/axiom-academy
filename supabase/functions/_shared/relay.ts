import { whatsAppRepliesPaused } from './whatsapp-control.ts'
// Assignment relay: tutor ⇄ student through the neutral "Tutoring" WhatsApp number.
// Every message is checked (contact-detail filter + Gemini) before it is forwarded; nothing personal crosses over.
import { unzipSync, strFromU8 } from 'npm:fflate@0.8.2'
import { emailShell } from './email-shell.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { autoAnswer, checkDelivery } from './ai.ts'
import { reviewOutbound } from './outbound-review.ts'
import { isRepeat, routeAlert } from './admin-alerts.ts'
import { pushUser } from './push.ts'

export const env = (k: string) => Deno.env.get(k) ?? ''
export const GRAPH = 'https://graph.facebook.com/v21.0'
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
export const first = (n: string | null | undefined, fb: string) => (n ?? '').trim().split(/\s+/)[0] || fb
export const digits = (phone: string | null | undefined) => (phone ?? '').replace(/\D/g, '').replace(/^00/, '')
/** International digits for WhatsApp, or null (a local number with a leading 0 can't be dialled). */
export const waNumber = (phone: string | null | undefined) => { const d = digits(phone); return d.length >= 8 && !d.startsWith('0') ? d : null }
export const refLabel = (ref: number) => `A-${1000 + ref}`
/** Tried in order: when one is overloaded or slow, the next one answers. All are the cheap "Flash-Lite" tier. */
export const MODELS: [string, number][] = [['gemini-3.1-flash-lite', 9000], ['gemini-3.5-flash-lite', 14000], ['gemini-flash-lite-latest', 9000]]

// ───────────── WhatsApp ─────────────
/** Sends from the Tutoring number unless another phone number id is given (the Axiom line). */
export async function waPost(payload: Record<string, unknown>, phoneId = env('WHATSAPP_PHONE_ID')): Promise<{ id: string | null; error?: string; error_code?: number }> {
  const held = await reviewOutbound(payload, phoneId)
  if (held) return { id: null, error: `Held by the reviewer: ${held}` }
  const r = await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
  })
  const d = await r.json().catch(() => ({}))
  const id = (d.messages?.[0]?.id as string | undefined) ?? null
  // Keep a copy of everything the Tutoring number sends (the Axiom line logs its own in academy_messages).
  if (id && phoneId === env('WHATSAPP_PHONE_ID')) await logOutbox(String(payload.to ?? ''), payload, id)
  return { id, error: d.error?.message as string | undefined, error_code: typeof d.error?.code === 'number' ? d.error.code : undefined }
}
export function summarize(p: Record<string, any>) {
  if (p.type === 'text') return p.text?.body ?? ''
  if (p.type === 'template') return `[${p.template?.name}] ${(p.template?.components ?? []).flatMap((c: any) => (c.parameters ?? []).map((x: any) => x.text)).filter(Boolean).join(' | ')}`
  if (p.type === 'interactive') return `${p.interactive?.body?.text ?? ''} [${(p.interactive?.action?.buttons ?? []).map((b: any) => b.reply?.title).concat((p.interactive?.action?.sections?.[0]?.rows ?? []).map((x: any) => x.title)).join(' | ')}]`
  const m = p[p.type] ?? {}
  return `[${p.type}${m.filename ? `: ${m.filename}` : ''}] ${m.caption ?? ''}`.trim()
}
export async function logOutbox(to: string, payload: Record<string, any>, waId: string, author: 'system' | 'staff' = 'system') {
  await fetch(`${env('SUPABASE_URL')}/rest/v1/whatsapp_outbox`, {
    method: 'POST',
    headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates' },
    body: JSON.stringify({ to_number: to, author, kind: payload.type ?? 'text', body: summarize(payload).slice(0, 4000), wa_message_id: waId }),
  }).catch(() => null)
}

export const waText = (to: string, body: string, replyTo?: string | null) =>
  waPost({ to, type: 'text', text: { body: body.slice(0, 4000), preview_url: false }, ...(replyTo ? { context: { message_id: replyTo } } : {}) })
export const waTemplate = (to: string, name: string, params: string[], button?: string) =>
  waPost({ to, type: 'template', template: { name, language: { code: 'en' }, components: [
    { type: 'body', parameters: params.map((text) => ({ type: 'text', text: oneLine(text, 900) || '—' })) },
    ...(button ? [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: button }] }] : []),
  ] } })
/** Template parameters may not contain new lines, tabs or 4+ spaces. */
export const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max)

export async function waDownload(mediaId: string) {
  const info = await (await fetch(`${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` } })).json()
  return new Uint8Array(await (await fetch(info.url, { headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` } })).arrayBuffer())
}
export async function waMedia(to: string, bytes: Uint8Array, mime: string, filename: string, caption: string) {
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', mime)
  form.append('file', new Blob([bytes as BlobPart], { type: mime }), filename)
  const up = await (await fetch(`${GRAPH}/${env('WHATSAPP_PHONE_ID')}/media`, { method: 'POST', headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` }, body: form })).json()
  if (!up.id) return { id: null, error: up.error?.message ?? 'media upload failed' }
  const kind = mime.startsWith('image/') ? 'image' : 'document'
  return waPost({ to, type: kind, [kind]: { id: up.id, caption: caption.slice(0, 1000), ...(kind === 'document' ? { filename } : {}) } })
}

/** WhatsApp lets us send free-form messages for 24 h after the person last wrote to us; otherwise a template is needed. */
export async function windowOpen(db: SupabaseClient, number: string) {
  const { data } = await db.from('whatsapp_inbox').select('received_at').eq('from_number', number).order('received_at', { ascending: false }).limit(1).maybeSingle()
  const cutoff = Date.now() - 23.5 * 3600e3
  if (data && Date.parse(data.received_at) > cutoff) return true
  // The academy line logs inbound messages in academy_messages, not whatsapp_inbox.
  const { data: a } = await db.from('academy_messages').select('created_at').eq('number', number.replace(/\D/g, '')).eq('direction', 'in').order('created_at', { ascending: false }).limit(1).maybeSingle()
  return Boolean(a && Date.parse(a.created_at) > cutoff)
}

// ───────────── Google Drive (neutral account) ─────────────
export async function driveToken() {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('GOOGLE_DRIVE_CLIENT_ID'), client_secret: env('GOOGLE_DRIVE_CLIENT_SECRET'), refresh_token: env('GOOGLE_DRIVE_REFRESH_TOKEN'), grant_type: 'refresh_token' }),
  })
  const d = await r.json()
  if (!d.access_token) throw new Error('drive_auth')
  return d.access_token as string
}
export async function driveUpload(token: string, bytes: Uint8Array, name: string, mime: string, parent?: string) {
  const boundary = 'pa' + crypto.randomUUID()
  const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, ...(parent ? { parents: [parent] } : {}) })}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`)
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`)
  const body = new Uint8Array(head.length + bytes.length + tail.length)
  body.set(head); body.set(bytes, head.length); body.set(tail, head.length + bytes.length)
  const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  })
  const id = (await r.json()).id as string | undefined
  if (!id) throw new Error('drive_upload')
  return id
}
/** Anyone with the link can view (students open notes without a Google account). */
export async function driveShare(token: string, id: string) {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}/permissions`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone' }) })
  if (!r.ok) throw new Error(`drive_share: ${r.status}`)
}
export const driveLink = (id: string) => `https://drive.google.com/file/d/${id}/view`
export async function driveDownload(token: string, id: string) {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: `Bearer ${token}` } })
  if (!r.ok) throw new Error('drive_download')
  return new Uint8Array(await r.arrayBuffer())
}

export const MIME_EXT: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/zip': 'zip',
}

// ───────────── Moderation ─────────────
// 1) Hard filter: obvious contact details are cut out no matter what the AI says.
// 2) Gemini reads the text (and images, PDFs, Word/PowerPoint/Excel text) for anything the filter can't see.
// If the AI is unavailable, the message is held for the admin rather than forwarded unchecked.

export const normDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
const RULES: [RegExp, (m: string) => boolean][] = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, () => true],                                                     // emails
  [/\b(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|net|org|io|me|ly|link|app|co|info|biz)(?:\/\S*)?\b/gi, () => true], // links
  [/(?:\+|\b00)?\d[\d\s().\-–]{6,}\d/g, (m) => m.replace(/\D/g, '').length >= 8 && !/^\d{1,5}\s*[-–/]\s*\d{1,5}$/.test(m.trim())], // phone numbers (not ranges like 1500–2000 or 2024/2025; the AI still sees those)
  [/(?<![\w@])@[A-Za-z0-9_.]{3,}/g, () => true],                                                  // @handles
  [/axiom\s*academy|axiom|أكسيوم|اكسيوم/gi, () => true],                                      // the academy's name (tutors must never see it)
]
export function hardFilter(text: string) {
  let out = normDigits(text)
  let hits = 0
  for (const [re, keep] of RULES) out = out.replace(re, (m) => (keep(m) ? (hits++, '[removed]') : m))
  return { text: hits ? out : text, hits }
}

function officeText(bytes: Uint8Array, ext: string) {
  try {
    const files = unzipSync(bytes)
    const parts = Object.keys(files).filter((n) =>
      ext === 'docx' ? /^word\/(document|header\d*|footer\d*|footnotes)\.xml$/.test(n)
        : ext === 'pptx' ? /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/.test(n)
          : /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(n))
    return parts.map((n) => strFromU8(files[n]).replace(/<[^>]+>/g, ' ')).join('\n').replace(/\s+/g, ' ').slice(0, 30000)
  } catch { return null }
}

export type Verdict = { moderation: 'clean' | 'redacted' | 'held'; text: string | null; reason: string | null }
const PROMPT = `You check messages that an agency relays between a freelance tutor and a university student (assignments, capstone projects).
They must NEVER exchange contact details or arrange to work without the agency. Look for, in any language (English, Arabic, Franco-Arabic) or disguise
(spelled-out digits, spaces, dots, split lines, Arabic numerals, "same name on insta"):
- phone numbers, emails, links, usernames/handles, or names of apps used to connect (WhatsApp, Telegram, Instagram, Snapchat, Facebook, Discord, LinkedIn, Signal…)
- bank, wallet, InstaPay/Vodafone Cash or payment details, prices, or asking to pay or talk directly / outside / cheaper
- the agency name "Axiom Academy" (the tutor must never learn it)
Only academic content about the course or assignment may pass: questions, deadlines, rubrics, word counts, formulas, page and chapter numbers, dates, course codes, citations of published sources.
These must also be "hold", even with no contact details, because the admin handles them:
- any price, cost, amount of money, negotiation, payment or payment receipt
- personal matters, small talk, greetings or chit-chat with no academic content, complaints, insults, or anything about the agency's internal work
- meaningless text, tests or nonsense
- a file that is not coursework or session material: personal photos, memes, screenshots of chats, receipts, advertisements, blank or unreadable files
verdict:
- "clean": nothing to remove.
- "redact": a normal message that contains some contact details — return the full message in "redacted" with each such part replaced by [removed].
- "hold": the message's purpose is to bypass the agency, an attached file contains contact or payment details, or it matches the list above.
Only a mention of the agency name (nothing else wrong) is "redact", not "hold".
For an attached file only "clean" or "hold" are possible. "reason": a few English words, empty when clean.`

/** What the AI reads of an attachment, or why it can't be read. */
export function fileParts(file: { bytes: Uint8Array; mime: string; name: string }): { parts: Record<string, unknown>[] } | { held: string } {
  const ext = MIME_EXT[file.mime] ?? file.name.split('.').pop()?.toLowerCase() ?? ''
  if (file.mime === 'application/pdf' || file.mime.startsWith('image/')) {
    if (file.bytes.length > 15 * 1024 * 1024) return { held: 'file too large to scan' }
    let bin = ''
    for (let i = 0; i < file.bytes.length; i += 0x8000) bin += String.fromCharCode(...file.bytes.subarray(i, i + 0x8000))
    return { parts: [{ text: `Attached file: ${file.name}` }, { inline_data: { mime_type: file.mime, data: btoa(bin) } }] }
  }
  if (!['docx', 'pptx', 'xlsx'].includes(ext)) return { held: 'file type cannot be scanned' }
  const t = officeText(file.bytes, ext)
  if (t === null) return { held: 'file could not be read' }
  if (hardFilter(t).hits) return { held: 'contact details inside the file' }
  return { parts: [{ text: `Attached file "${file.name}" text:\n${t}` }] }
}

export async function moderate(text: string | null, file?: { bytes: Uint8Array; mime: string; name: string }): Promise<Verdict> {
  const hard = text ? hardFilter(text) : { text: null, hits: 0 }
  const parts: Record<string, unknown>[] = [{ text: `Message:\n${text?.trim() || '(no text)'}` }]
  if (file) {
    const read = fileParts(file)
    if ('held' in read) return { moderation: 'held', text: hard.text, reason: read.held }
    parts.push(...read.parts)
  }
  const out = await ask(parts)
  if (!out) return { moderation: 'held', text: hard.text, reason: 'check unavailable — please review' }
  if (out.verdict === 'hold' || (file && out.verdict === 'redact')) return { moderation: 'held', text: hard.text, reason: out.reason || 'flagged' }
  if (out.verdict === 'redact' && text) {
    const again = hardFilter(out.redacted || text)                      // the filter still applies to the AI's version
    return { moderation: 'redacted', text: again.text, reason: out.reason || 'contact details' }
  }
  return hard.hits ? { moderation: 'redacted', text: hard.text, reason: 'contact details' } : { moderation: 'clean', text, reason: null }
}

async function ask(parts: Record<string, unknown>[]): Promise<{ verdict: string; redacted: string; reason: string } | null> {
  for (const [model, ms] of MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout(ms),
        headers: { 'x-goog-api-key': env('GEMINI_API_KEY'), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: PROMPT }] },
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0, thinkingConfig: { thinkingLevel: 'minimal' }, responseMimeType: 'application/json', responseSchema: {
            type: 'object', required: ['verdict', 'redacted', 'reason'],
            properties: { verdict: { type: 'string', enum: ['clean', 'redact', 'hold'] }, redacted: { type: 'string' }, reason: { type: 'string' } },
          } },
        }),
      })
      const d = await r.json()
      const out = JSON.parse(d.candidates?.[0]?.content?.parts?.find((p: { text?: string }) => p.text)?.text ?? 'null')
      if (out?.verdict) return out
      console.warn('[moderate]', model, r.status, d.error?.message)
    } catch (e) {
      console.warn('[moderate]', model, String((e as Error).message ?? e).slice(0, 120))
    }
  }
  return await claudeJson(PROMPT, parts, { verdict: 'clean | redact | hold', redacted: 'string', reason: 'string' })
}


/** Last-resort JSON answer from Claude Haiku when every Gemini model failed. Gemini-style parts are converted. */
export async function claudeJson<T>(system: string, parts: Record<string, any>[], schema: Record<string, unknown>): Promise<T | null> {
  if (!env('ANTHROPIC_API_KEY')) return null
  const content = parts.map((p) => p.inline_data
    ? { type: p.inline_data.mime_type === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: p.inline_data.mime_type, data: p.inline_data.data } }
    : { type: 'text', text: String(p.text ?? '') })
  content.push({ type: 'text', text: `Answer with only a JSON object matching this schema, no other text:\n${JSON.stringify(schema)}` })
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(40000),
      headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 2000, system, messages: [{ role: 'user', content }] }),
    })
    const d = await r.json()
    const text = (d.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
    const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
    return json ? JSON.parse(json) as T : null
  } catch (e) {
    console.warn('[claude]', String((e as Error).message ?? e).slice(0, 120))
    return null
  }
}

// ───────────── Relay ─────────────
export type Assignment = { id: string; ref: number; title: string; student_id: string; tutor_id: string | null; subject_id: string | null; status: string; kind: string }
export type Party = 'tutor' | 'student'
const LABEL: Record<string, string> = { tutor: 'tutor', student: 'student', team: 'support team' }

async function people(db: SupabaseClient, a: Assignment) {
  const [{ data: student }, { data: tutor }] = await Promise.all([
    db.from('profiles').select('id, full_name, email, phone').eq('id', a.student_id).maybeSingle(),
    a.tutor_id ? db.from('profiles').select('id, full_name, phone').eq('id', a.tutor_id).maybeSingle() : Promise.resolve({ data: null }),
  ])
  return { student, tutor }
}

/** Send one stored message to its recipient on WhatsApp (free-form inside the 24 h window, else the relay template). */
export async function forward(db: SupabaseClient, messageId: string) {
  const { data: m } = await db.from('assignment_messages').select('*').eq('id', messageId).maybeSingle()
  if (!m || m.delivered || m.moderation === 'held' || m.moderation === 'blocked') return false
  const { data: a } = await db.from('assignments').select('*').eq('id', m.assignment_id).maybeSingle()
  if (!a) return false
  const { student, tutor } = await people(db, a)
  const to = waNumber(m.to_party === 'tutor' ? tutor?.phone : student?.phone)
  const head = `💬 ${m.sender === 'team' ? 'Support team' : m.sender === 'tutor' ? 'Your tutor' : 'Your student'} · ${a.title} (${refLabel(a.ref)})`
  if (m.to_party === 'student') {
    const text = oneLine(m.body ?? (m.file_name ? `📎 ${m.file_name}` : ''), 180)
    await pushUser(db, a.student_id, {
      url: '/dashboard/assignments',
      en: { title: `${m.sender === 'tutor' ? 'Your tutor' : 'Axiom Academy'} · ${a.title}`, body: text || 'New message' },
      ar: { title: `${m.sender === 'tutor' ? 'المدرس' : 'Axiom Academy'} · ${a.title}`, body: text || 'رسالة جديدة' },
    })
  }

  if (!to) {
    // A student without a WhatsApp number still gets it: in the app, plus an email.
    if (m.to_party === 'student' && student?.email) await emailStudent(student.email, student.full_name, a, m.body ?? (m.file_name ? `📎 ${m.file_name}` : ''))
    await db.from('assignment_messages').update({ delivered: m.to_party === 'student' }).eq('id', m.id)
    return m.to_party === 'student'
  }
  const file = m.file_id ? (await db.from('files').select('storage_path, original_name, mime_type').eq('id', m.file_id).maybeSingle()).data : null
  let sent: { id: string | null; error?: string }
  if (await windowOpen(db, to)) {
    if (file?.storage_path?.startsWith('drive:')) {
      const bytes = await driveDownload(await driveToken(), file.storage_path.slice(6))
      sent = await waMedia(to, bytes, file.mime_type, file.original_name, `${head}${m.body ? `\n\n${m.body}` : ''}`)
    } else {
      sent = await waText(to, `${head}\n\n${m.body ?? ''}\n\n↩️ Reply to this message to answer.`)
    }
  } else {
    const body = m.body ? m.body : ''
    const fileNote = file ? `📎 ${file.original_name} (reply to this message to receive the file)` : ''
    sent = await waTemplate(to, 'assignment_relay', [a.title, refLabel(a.ref), LABEL[m.sender], [body, fileNote].filter(Boolean).join(' · ')])
    if (sent.id && file) {                                                  // the file follows once they reply (window opens)
      await db.from('assignment_messages').update({ out_wa_message_id: sent.id }).eq('id', m.id)
      return true
    }
  }
  if (!sent.id) { console.error('[relay] forward failed', m.id, sent.error); return false }
  await db.from('assignment_messages').update({ delivered: true, out_wa_message_id: sent.id }).eq('id', m.id)
  return true
}

/** After someone writes to us, send them anything that was waiting for the 24 h window. */
export async function flushPending(db: SupabaseClient, profileId: string, party: Party) {
  const col = party === 'tutor' ? 'tutor_id' : 'student_id'
  const { data: open } = await db.from('assignments').select('id').eq(col, profileId).in('status', ['assigned', 'in_progress', 'delivered'])
  if (!open?.length) return
  const { data: waiting } = await db.from('assignment_messages').select('id').in('assignment_id', open.map((x) => x.id))
    .eq('to_party', party).eq('delivered', false).in('moderation', ['clean', 'redacted', 'approved'])
    .gte('created_at', new Date(Date.now() - 14 * 864e5).toISOString()).order('created_at')
  for (const w of waiting ?? []) await forward(db, w.id)
}

/** Check, store and forward one message. Returns what happened so the sender can be told. */
/** Prices and payment are between the admin and each party, never between tutor and student. A false match only sends a message to the admin. */
export function moneyTalk(text: string | null | undefined) {
  const t = (text ?? '').trim()
  if (!t) return false
  if (t.length <= 30 && /^\D*\d[\d,.]*\D*$/.test(t) && /^\D{0,15}\d/.test(t)) return true
  return /(^|[^a-z])(price|prices|cost|costs|fee|fees|pay|paid|payment|discount|budget|quote|money|egp|usd|aed|gbp|sar|qar|kwd|eur|dollars?|pounds?)($|[^a-z])|[$£€]|سعر|اسعار|أسعار|تكلف|فلوس|مبلغ|دفع|خصم|جنيه|دولار|درهم|ريال|دينار/i.test(t)
}
/** The tutor opens this by tapping "Upload notes". It stays open for an hour so several items can be sent. */
export async function openNotesWindow(db: SupabaseClient, sessionId: string) {
  await db.from('assistant_state').upsert({ key: `notes_open:${sessionId}`, value: new Date(Date.now() + 3600_000).toISOString(), updated_at: new Date().toISOString() })
}
export async function notesWindowOpen(db: SupabaseClient, sessionId: string) {
  const { data } = await db.from('assistant_state').select('value').eq('key', `notes_open:${sessionId}`).maybeSingle()
  return Boolean(data && Date.parse(String(data.value)) > Date.now())
}
const BEFORE_WORK = ['INTAKE_IN_PROGRESS', 'AWAITING_ADMIN_ASSIGNMENT', 'TUTOR_OFFERED', 'PENDING_TUTOR_PRICE', 'ADMIN_PRICING_REVIEW', 'AWAITING_STUDENT_PAYMENT']
/** True when a message must go to the admin instead of the other party. */
export const relayBlocked = (lifecycle: string | null | undefined, text: string | null | undefined) => BEFORE_WORK.includes(lifecycle ?? '') || moneyTalk(text)

export async function relay(db: SupabaseClient, a: Assignment, input: {
  sender: Party; text: string | null; waMessageId?: string | null
  file?: { bytes: Uint8Array; mime: string; name: string }; existingFileId?: string | null
}) {
  // The wall between tutor and student: before paid work starts, and for anything about money, only the admin sees it.
  if (relayBlocked((a as any).lifecycle_state, input.text)) {
    let link = ''
    if (input.file) {
      const driveId = await driveUpload(await driveToken(), input.file.bytes, input.file.name, input.file.mime)
      link = `\n📎 ${input.file.name}: https://drive.google.com/file/d/${driveId}/view`
      if (input.sender === 'student') {
        await db.from('files').insert({ student_id: a.student_id, subject_id: a.subject_id, assignment_id: a.id, original_name: input.file.name, storage_path: `drive:${driveId}`, mime_type: input.file.mime, size: input.file.bytes.length })
      }
    }
    await notifyAdmin(db, `💬 ${refLabel(a.ref)} · ${input.sender} (not passed on): "${(input.text ?? '').trim().slice(0, 500)}"${link}`)
    return { moderation: 'clean', messageId: null, autoAnswered: false, toAdmin: true }
  }
  const v = await moderate(input.text, input.file)
  const to_party: Party = input.sender === 'tutor' ? 'student' : 'tutor'

  // A tutor's document is (probably) the work itself: the AI checks it against the brief and the admin
  // sees the report before the student gets it. Photos (screenshots, questions) flow normally.
  let report: unknown = null
  if (input.sender === 'tutor' && input.file && !input.file.mime.startsWith('image/')) {
    const { data: full } = await db.from('assignments').select('title, details, ai_summary, ai_facts').eq('id', a.id).single()
    report = full ? await checkDelivery(full, input.file) : null
    if (v.moderation !== 'held') { v.moderation = 'held'; v.reason = 'tutor file — check before sending to the student' }
  }
  const held = v.moderation === 'held'

  // Files: the student's own files are theirs at once; a tutor's file reaches the student only after it passes.
  let fileId = input.existingFileId ?? null
  let driveId: string | null = null
  if (input.file && !fileId) {
    driveId = await driveUpload(await driveToken(), input.file.bytes, input.file.name, input.file.mime)
    if (input.sender === 'student' || !held) {
      const { data: f } = await db.from('files').insert({
        student_id: a.student_id, subject_id: a.subject_id, assignment_id: a.id, from_tutor: input.sender === 'tutor',
        original_name: input.file.name, storage_path: `drive:${driveId}`, mime_type: input.file.mime, size: input.file.bytes.length,
      }).select('id').single()
      fileId = f?.id ?? null
    }
  }

  // A tutor's question the brief already answers: the AI replies to the tutor; the student isn't bothered.
  let answer: string | null = null
  if (input.sender === 'tutor' && !held && !input.file && v.text) {
    const { data: full } = await db.from('assignments').select('id, title, details, ai_summary, ai_facts, due_at').eq('id', a.id).single()
    answer = full ? await autoAnswer(db, full, v.text) : null
    if (answer && await whatsAppRepliesPaused(db)) answer = null
  }

  const { data: msg, error } = await db.from('assignment_messages').insert({
    assignment_id: a.id, sender: input.sender, to_party, moderation: v.moderation, wa_message_id: input.waMessageId ?? null,
    body: held && input.sender === 'tutor' ? null : (held ? input.text : v.text),
    file_id: fileId, file_name: input.file?.name ?? null, auto_answered: Boolean(answer), delivered: Boolean(answer),
  }).select('id').single()
  if (error || !msg) throw new Error(error?.message ?? 'store failed')
  if (v.moderation !== 'clean') {
    await db.from('message_reviews').insert({
      message_id: msg.id, original: input.text, reason: v.reason, ai_report: report,
      drive_id: held && input.sender === 'tutor' ? driveId : null, mime_type: input.file?.mime ?? null, size: input.file?.bytes.length ?? null,
    })
  }
  // HARD GATE: A tutor reply never transitions an assignment to in_progress automatically;
  // IN_PROGRESS requires Admin-verified Ziina payment proof via transitionAssignment.
  if (answer) {
    const { data: reply } = await db.from('assignment_messages').insert({ assignment_id: a.id, sender: 'team', to_party: 'tutor', body: answer, moderation: 'clean' }).select('id').single()
    if (reply) await forward(db, reply.id)
    return { moderation: v.moderation, messageId: msg.id, autoAnswered: true }
  }
  if (held) await alertAdmins(db, a, input.sender, v.reason ?? 'flagged')
  else if (to_party === 'student' || a.tutor_id) await forward(db, msg.id)
  return { moderation: v.moderation, messageId: msg.id, autoAnswered: false }
}

/** Keep the latest Anthropic API error (status + message, never the key) in assistant_state for troubleshooting. */
export async function claudeError(msg: string) {
  const { createClient } = await import('npm:@supabase/supabase-js@2')
  await createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY')).from('assistant_state')
    .upsert({ key: 'claude_error', value: `${new Date().toISOString()} ${msg}`.slice(0, 500), updated_at: new Date().toISOString() })
}

// ───────────── Admin assistant alerts ─────────────
/** Tell the admin on WhatsApp (free-form inside the 24 h window, else the admin_alert template) and keep it in the
 *  assistant's memory, so a reply like "send it to Talha" has context. */
/** Claims the repeat-control slot. If the check fails the alert goes out: a repeat is better than a lost alert. */
async function alreadyAlerted(db: SupabaseClient, key: string) {
  try {
    const name = `alert_seen:${key}`.slice(0, 200)
    const [{ data: seen }, { data: admin }] = await Promise.all([
      db.from('assistant_state').select('value').eq('key', name).maybeSingle(),
      db.from('assistant_log').select('created_at').eq('role', 'admin').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    ])
    if (isRepeat(seen?.value, admin?.created_at)) return true
    await db.from('assistant_state').upsert({ key: name, value: new Date().toISOString(), updated_at: new Date().toISOString() })
  } catch (e) { console.warn('[alerts] repeat check', e) }
  return false
}

const MEDICINE = /طب|medic|dental|dentist|أسنان|اسنان|صيدل|pharm|anatomy|physiology|biochem|histology|pathology|تشريح|فسيولوجي|nursing|تمريض/i

/**
 * Who gets an alert. Alerts about a student go to ONE admin so two admins never work the same student:
 * medicine/dentistry/pharmacy → the medicine admins; everything else → split between the general admins,
 * always the same admin for the same student number. Set in assistant_state.admin_routing:
 * {"medicine": ["email"], "general": ["email", "email"]}. Unlisted or missing → every admin.
 */
async function alertTargets(db: SupabaseClient, text: string) {
  const { data: admins } = await db.from('profiles').select('email, phone').eq('role', 'admin')
  const all = (admins ?? []) as { email: string | null; phone: string | null }[]
  const student = text.match(/\+?(20\d{9,10})\b/)?.[1]
  if (!student) return { list: all, routed: false }
  const { data: cfg } = await db.from('assistant_state').select('value').eq('key', 'admin_routing').maybeSingle()
  let routing: { medicine?: string[]; general?: string[] } = {}
  try { routing = JSON.parse(String(cfg?.value ?? '{}')) } catch { /* default: everyone */ }
  const pick = (emails?: string[]) => all.filter((a) => a.email && (emails ?? []).map((e) => e.toLowerCase()).includes(a.email.toLowerCase()))
  const med = pick(routing.medicine)
  if (MEDICINE.test(text) && med.length) return { list: med, routed: true }
  const general = pick(routing.general)
  if (!general.length) return { list: all, routed: false }
  const n = [...student].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
  return { list: [general[n % general.length]], routed: true }
}

export async function notifyAdmin(db: SupabaseClient, text: string) {
  await db.from('assistant_log').insert({ role: 'assistant', body: text.slice(0, 4000) })
  const route = routeAlert(text)
  if (route.level === 'record') return
  if (route.key && await alreadyAlerted(db, route.key)) return
  const { list } = await alertTargets(db, text)
  for (const a of list) {
    const to = waNumber(a.phone ?? '')
    if (!to) continue
    const r = await windowOpen(db, to) ? await waText(to, text) : await waTemplate(to, 'admin_alert', [text])
    if (!r.id) await db.from('assistant_state').upsert({ key: 'admin_alert_error', value: JSON.stringify({ to, at: new Date().toISOString(), error: r.error ?? 'unknown' }) })
    // Scenario 49: Meta can refuse later (131049 and the like); tracked so the admin gets it by email then.
    else await (await import('./whatsapp-delivery.ts')).registerSent(db, r.id, 'operational', to, 'admin_alert', text).catch(() => {})
  }
  // New bookings and requests that need a decision also go by email.
  if (/^(📅|🧠|🧾|🙋|📥|🕐|🎓)/u.test(text)) {
    const emails = list.map((a) => a.email).filter(Boolean) as string[]
    const subject = text.split('\n')[0].replace(/[*_]/g, '').slice(0, 120)
    await sendEmail(emails, subject, emailShell({ cmd: 'crm --alert', kicker: 'Admin alert', title: esc(subject), body: `<div style="white-space:pre-wrap">${esc(text.slice(0, 4000))}</div>`, cta: { href: 'https://axiomacademyeg.com/admin', label: 'Open the CRM' } })).catch((e) => console.warn('[alert email]', e))
  }
}

// ───────────── Email ─────────────
async function sendEmail(to: string[], subject: string, html: string) {
  if (!env('RESEND_API_KEY') || !to.length) return
  await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to, subject, html }),
  })
}
const wrap = (kicker: string, title: string, body: string, href: string, cta: string) =>
  emailShell({ cmd: 'assignments --update', kicker, title: esc(title), body: `<div style="white-space:pre-wrap">${body}</div>`, cta: { href, label: cta } })

export async function emailStudent(email: string, name: string | null, a: Assignment, text: string) {
  await sendEmail([email], `New message about ${a.title}`, wrap('Message from your tutor', `${a.title} · ${refLabel(a.ref)}`,
    `Hi ${esc(first(name, 'there'))},\n\n${esc(text.slice(0, 1500))}`, 'https://axiomacademyeg.com/dashboard/assignments', 'Reply in the app'))
}
export async function emailAdmins(db: SupabaseClient, subject: string, kicker: string, title: string, body: string) {
  const { data: admins } = await db.from('profiles').select('email').eq('role', 'admin').not('email', 'is', null)
  await sendEmail((admins ?? []).map((x) => x.email as string), subject, wrap(kicker, title, body, 'https://axiomacademyeg.com/admin/assignments', 'Open the CRM'))
}
async function alertAdmins(db: SupabaseClient, a: Assignment, sender: string, reason: string) {
  await notifyAdmin(db, `🛑 *Held for review* — ${refLabel(a.ref)} ${a.title}\nFrom the ${sender}: ${reason}.\nReply *approve* or *block* (or ask me to show it).`)
  const { data: admins } = await db.from('profiles').select('email').eq('role', 'admin').not('email', 'is', null)
  await sendEmail((admins ?? []).map((x) => x.email as string), `Held for review: ${refLabel(a.ref)} ${a.title}`,
    wrap('Message held for review', `${a.title} · ${refLabel(a.ref)}`, `A message from the ${esc(sender)} was held: ${esc(reason)}.\nApprove, edit or block it in the CRM.`,
      'https://axiomacademyeg.com/admin/assignments', 'Review now'))
}
export async function emailDelivered(email: string, name: string | null, a: Assignment) {
  await sendEmail([email], `Ready: ${a.title}`, wrap('Your work is ready', `${a.title} · ${refLabel(a.ref)}`,
    `Hi ${esc(first(name, 'there'))}, your ${a.kind === 'capstone' ? 'capstone project' : 'assignment'} has been delivered. Open the app to download the files.`,
    'https://axiomacademyeg.com/dashboard/assignments', 'Open my assignment'))
}
