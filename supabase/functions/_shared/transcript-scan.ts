// Contact-sharing check on Zoom transcripts. Two passes: fixed rules (free, catch what is said plainly: an email, a number,
// "WhatsApp me") and an AI read (catches what is hinted or spelled out). Findings are stored in transcript_flags and the
// owner gets ONE WhatsApp card per session. The transcript itself is only readable by admins.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin } from './relay.ts'
import { adminCard, sessionFacts, factRows } from './admin-card.ts'

export type Cue = { sec: number; speaker: string; text: string }
export type Flag = { kind: 'email' | 'phone' | 'link' | 'handle' | 'offer_contact' | 'move_off_platform' | 'other'; severity: 'low' | 'medium' | 'high'; speaker: string | null; at_second: number | null; quote: string; via: 'rule' | 'ai' }

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩'
export const asciiDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))

/** Zoom WEBVTT: "00:01:05.000 --> 00:01:09.000" then "Speaker Name: what was said". */
export function parseVtt(vtt: string): Cue[] {
  const cues: Cue[] = []
  const blocks = vtt.replace(/\r/g, '').split(/\n{2,}/)
  for (const b of blocks) {
    const lines = b.split('\n').map((l) => l.trim()).filter(Boolean)
    const i = lines.findIndex((l) => /-->/.test(l))
    if (i < 0) continue
    const t = lines[i].match(/(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,]\d+)?\s*-->/)
    if (!t) continue
    const sec = Number(t[1] ?? 0) * 3600 + Number(t[2]) * 60 + Number(t[3])
    const body = lines.slice(i + 1).join(' ')
    const m = body.match(/^([^:]{1,60}):\s*([\s\S]*)$/)
    cues.push({ sec, speaker: m ? m[1].trim() : '', text: (m ? m[2] : body).trim() })
  }
  return cues
}

const OFFER = /(كلمني|كلميني|كلمنى|اتصل (بي|بيا|بيّا)|ابعتلي (على|ع)\b|ابعتلى (على|ع)\b|تواصل (معايا|معي)|تواصلي (معايا|معي)|هديك رقمي|رقمي|رقم (تليفوني|موبايلي|واتسابي)|ايميلي|إيميلي|my (phone )?number|my e-?mail|call me|text me|contact me|reach me|dm me|message me on|add me on)/i
const APPS = /(واتس ?اب|واتساب|واتسآب|whats ?app|تليجرام|تيليجرام|telegram|انستجرام|انستا|instagram|فيسبوك|facebook|سناب ?شات|snapchat|تيك ?توك|tiktok|ديسكورد|discord)/i
const OFF_PLATFORM = /(خارج (المنصة|الموقع|الأكاديمية|الاكاديمية)|برا (المنصة|الموقع|الأكاديمية|الاكاديمية)|من غير (المنصة|الأكاديمية|الاكاديمية)|مباشرة (معايا|معي|مني)|off the platform|outside (the )?(platform|academy)|directly with me|without the (platform|academy)|private (lessons?|classes)|دروس خصوصي(ة)? (معايا|عندي))/i
const SPOKEN_MAIL = /(جي ?ميل|gmail|هوت ?ميل|hotmail|ياهو|yahoo|اوتلوك|outlook|دوت كوم|dot com|at the rate)/i

/** Rules only: nothing is invented, every flag quotes the words. */
export function ruleFlags(cues: Cue[]): Flag[] {
  const out: Flag[] = []
  const push = (c: Cue, kind: Flag['kind'], severity: Flag['severity']) => {
    if (out.some((f) => f.kind === kind && f.speaker === (c.speaker || null) && Math.abs((f.at_second ?? 0) - c.sec) < 60)) return
    out.push({ kind, severity, speaker: c.speaker || null, at_second: c.sec, quote: c.text.slice(0, 300), via: 'rule' })
  }
  for (const c of cues) {
    const t = asciiDigits(c.text)
    const joined = t.replace(/(?<=\d)[\s.\-–]+(?=\d)/g, '')                    // "010 1234 5678" → "01012345678"
    if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(t)) push(c, 'email', 'high')
    else if (SPOKEN_MAIL.test(t) && /(ايميل|إيميل|email|e-mail|mail|ميل)/i.test(t)) push(c, 'email', 'medium')
    if (/\+?\d{10,15}/.test(joined)) push(c, 'phone', 'high')
    if (/(https?:\/\/|www\.|wa\.me|t\.me|instagram\.com|facebook\.com|tiktok\.com|snapchat\.com)/i.test(t)) push(c, 'link', 'medium')
    if (/(^|\s)@[a-z0-9_.]{3,}/i.test(t)) push(c, 'handle', 'medium')
    if (OFF_PLATFORM.test(t)) push(c, 'move_off_platform', 'high')
    if (OFFER.test(t) && APPS.test(t)) push(c, 'offer_contact', 'high')
    else if (OFFER.test(t)) push(c, 'offer_contact', 'medium')
  }
  return out
}

const AI_RULES = `You review the transcript of a live tutoring session between a tutor and a student on an Egyptian tutoring academy's platform.
The academy forbids sharing personal contact details or arranging lessons outside the platform.
Find every moment where someone gives or asks for contact details, or suggests continuing outside the platform, directly or indirectly:
a phone number (even spoken digit by digit or in Arabic words), an email (even spoken "name at gmail dot com"), a social handle, "find me on …",
"message me on WhatsApp/Telegram", asking for the other person's number, or proposing private lessons or payment outside the academy.
Ignore normal course content (formulas, example numbers, textbook emails, public websites for study). Do not guess: only report what the words support.
For each, give the second it was said (from the timestamps), the speaker name, a kind, a severity and the exact quote (max 200 chars).`

type AiItem = { second: number; speaker: string; kind: Flag['kind']; severity: Flag['severity']; quote: string }
export type AiScan = (system: string, transcript: string) => Promise<AiItem[] | null>

/** Default AI pass: Gemini (same key as the booking reader). */
export const geminiScan: AiScan = async (system, transcript) => {
  const { askJson } = await import('./ai.ts')
  const r = await askJson<{ findings: AiItem[] }>(system, [{ text: transcript.slice(0, 120_000) }], {
    type: 'object', required: ['findings'], properties: { findings: { type: 'array', items: { type: 'object', required: ['second', 'speaker', 'kind', 'severity', 'quote'], properties: {
      second: { type: 'integer' }, speaker: { type: 'string' }, kind: { type: 'string', enum: ['email', 'phone', 'link', 'handle', 'offer_contact', 'move_off_platform', 'other'] },
      severity: { type: 'string', enum: ['low', 'medium', 'high'] }, quote: { type: 'string' } } } } } })
  return r ? r.findings : null
}

const stamp = (sec: number | null) => sec == null ? '' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
const KIND_AR: Record<Flag['kind'], string> = { email: 'إيميل', phone: 'رقم تليفون', link: 'رابط', handle: 'حساب سوشيال', offer_contact: 'عرض التواصل', move_off_platform: 'اقتراح خارج المنصة', other: 'أخرى' }

export function mergeFlags(rules: Flag[], ai: Flag[]): Flag[] {
  const all = [...rules]
  for (const a of ai) if (!all.some((r) => r.kind === a.kind && Math.abs((r.at_second ?? 0) - (a.at_second ?? 0)) < 30)) all.push(a)
  return all.sort((x, y) => (x.at_second ?? 0) - (y.at_second ?? 0))
}

/** Scan up to `limit` new transcripts. If the AI is down the rules' result still counts after a second try. */
export async function scanTranscripts(db: SupabaseClient, deps: { ai?: AiScan; alert?: (db: SupabaseClient, text: string) => Promise<unknown>; limit?: number } = {}) {
  const ai = deps.ai ?? geminiScan, alert = deps.alert ?? notifyAdmin
  const { data: rows } = await db.from('session_transcripts').select('id, session_id, text, scan_attempts').is('scanned_at', null).lt('scan_attempts', 5).order('created_at').limit(deps.limit ?? 3)
  let scanned = 0, flagged = 0
  for (const row of rows ?? []) {
    const tries = (row.scan_attempts ?? 0) + 1
    const { data: claimed } = await db.from('session_transcripts').update({ scan_attempts: tries }).eq('id', row.id).eq('scan_attempts', row.scan_attempts ?? 0).select('id')
    if (!claimed?.length) continue
    const cues = parseVtt(row.text)
    const rules = ruleFlags(cues)
    let aiFlags: Flag[] = [], aiOk = true
    try {
      const items = cues.length ? await ai(AI_RULES, cues.map((c) => `[${stamp(c.sec)}] ${c.speaker}: ${c.text}`).join('\n')) : []
      if (items === null) aiOk = false
      else aiFlags = items.map((i) => ({ kind: i.kind, severity: i.severity, speaker: i.speaker || null, at_second: i.second, quote: String(i.quote).slice(0, 300), via: 'ai' as const }))
    } catch { aiOk = false }
    if (!aiOk && tries < 2) continue                                             // try the AI once more on the next run
    const flags = mergeFlags(rules, aiFlags)
    if (flags.length) await db.from('transcript_flags').insert(flags.map((f) => ({ ...f, transcript_id: row.id, session_id: row.session_id })))
    await db.from('session_transcripts').update({ scanned_at: new Date().toISOString(), scan_error: aiOk ? null : 'ai_unavailable' }).eq('id', row.id)
    scanned++
    if (flags.length) {
      flagged++
      const f = await sessionFacts(db, row.session_id)
      const top = flags.slice(0, 6).map((x): [string, string] => [`${KIND_AR[x.kind]}${x.severity === 'high' ? ' 🔴' : ''}`, `${stamp(x.at_second)} — ${x.speaker ?? '—'}: "${x.quote.slice(0, 120)}"`])
      await alert(db, adminCard({ icon: '🔎', title: 'ممكن حد شارك بيانات تواصل في الحصة', code: f.code, rows: [...factRows(f), ['عدد الحالات', flags.length], ...top], ask: 'راجع الحصة وقرر', link: f.link }))
    }
  }
  return { scanned, flagged }
}

const SUMMARY_RULES = `You write a short study recap for a STUDENT from the transcript of their live tutoring session (Arabic and/or English).
Say only what was taught: the topics, the key ideas, formulas or steps explained, and anything the tutor asked the student to review.
Write 2 to 4 short bullet-style sentences in the transcript's main language (Egyptian-friendly Arabic if the lesson was in Arabic). 
NEVER include names, phone numbers, emails, social accounts, prices, payments, or anything personal or off-topic. If the transcript has no real teaching, return an empty summary and no topics.`

export type SummaryAi = (system: string, transcript: string) => Promise<{ summary: string; topics: string[] } | null>
export const geminiSummary: SummaryAi = async (system, transcript) => {
  const { askJson } = await import('./ai.ts')
  return askJson<{ summary: string; topics: string[] }>(system, [{ text: transcript.slice(0, 120_000) }], {
    type: 'object', required: ['summary', 'topics'], properties: { summary: { type: 'string' }, topics: { type: 'array', items: { type: 'string' } } } })
}

/** Writes sessions.study_summary once a transcript has been scanned (so contact details were already checked). */
export async function summarizeSessions(db: SupabaseClient, deps: { ai?: SummaryAi; limit?: number } = {}) {
  const ai = deps.ai ?? geminiSummary
  const { data: rows } = await db.from('session_transcripts').select('id, session_id, text').not('scanned_at', 'is', null).order('created_at').limit(25)
  let done = 0
  for (const row of rows ?? []) {
    if ((deps.limit ?? 2) <= done) break
    const { data: s } = await db.from('sessions').select('study_summary').eq('id', row.session_id).maybeSingle()
    if (!s || s.study_summary) continue
    const cues = parseVtt(row.text)
    const out = cues.length ? await ai(SUMMARY_RULES, cues.map((c) => `${c.speaker}: ${c.text}`).join('\n')).catch(() => null) : { summary: '', topics: [] }
    if (!out) continue
    await db.from('sessions').update({ study_summary: { summary: String(out.summary ?? '').slice(0, 900), topics: (out.topics ?? []).slice(0, 8).map((x) => String(x).slice(0, 80)) } }).eq('id', row.session_id)
    done++
  }
  return { done }
}
