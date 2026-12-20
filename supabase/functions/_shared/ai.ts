// AI helpers for assignments (Gemini Flash-Lite, same fallback chain as the message checker).
//   analyzeBrief   → neutral summary + facts from the student's details and files
//   suggestTutors  → best tutors for an assignment, with reasons
//   autoAnswer     → answers a tutor's question when the brief already says it
//   checkDelivery  → does the tutor's final file meet the brief? any contact details inside?
import { unzipSync, strFromU8 } from 'npm:fflate@0.8.2'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, MODELS, MIME_EXT, hardFilter, driveToken, driveDownload, claudeJson } from './relay.ts'

type Schema = Record<string, unknown>
type Part = Record<string, unknown>

export async function askJson<T>(system: string, parts: Part[], schema: Schema): Promise<T | null> {
  for (const [model, ms] of MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout(ms * 2),
        headers: { 'x-goog-api-key': env('GEMINI_API_KEY'), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0, thinkingConfig: { thinkingLevel: 'minimal' }, responseMimeType: 'application/json', responseSchema: schema },
        }),
      })
      const d = await r.json()
      const text = d.candidates?.[0]?.content?.parts?.find((p: { text?: string }) => p.text)?.text
      if (text) return JSON.parse(text) as T
      console.warn('[ai]', model, r.status, d.error?.message)
    } catch (e) {
      console.warn('[ai]', model, String((e as Error).message ?? e).slice(0, 120))
    }
  }
  return await claudeJson<T>(system, parts, schema)
}

function officeText(bytes: Uint8Array, ext: string) {
  try {
    const files = unzipSync(bytes)
    const parts = Object.keys(files).filter((n) =>
      ext === 'docx' ? /^word\/(document|footnotes)\.xml$/.test(n)
        : ext === 'pptx' ? /^ppt\/slides\/slide\d+\.xml$/.test(n)
          : /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(n))
    return parts.map((n) => strFromU8(files[n]).replace(/<\/w:p>|<\/a:p>/g, '\n').replace(/<[^>]+>/g, ' ')).join('\n').replace(/[ \t]+/g, ' ')
  } catch { return null }
}

/** A file as Gemini input: PDFs and images inline, Office files as their text. */
export function filePart(bytes: Uint8Array, mime: string, name: string, maxText = 60000): Part[] {
  const ext = MIME_EXT[mime] ?? name.split('.').pop()?.toLowerCase() ?? ''
  if ((mime === 'application/pdf' || mime.startsWith('image/')) && bytes.length <= 15 * 1024 * 1024) {
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return [{ text: `File: ${name}` }, { inline_data: { mime_type: mime, data: btoa(bin) } }]
  }
  if (['docx', 'pptx', 'xlsx'].includes(ext)) {
    const t = officeText(bytes, ext)
    if (t) return [{ text: `File "${name}" (text):\n${t.slice(0, maxText)}` }]
  }
  return [{ text: `File "${name}" (could not be read)` }]
}

/** The assignment's own files (student side), as Gemini parts. At most 5 files. */
async function briefFiles(db: SupabaseClient, assignmentId: string) {
  const { data: files } = await db.from('files').select('original_name, storage_path, mime_type, size').eq('assignment_id', assignmentId).eq('from_tutor', false).order('uploaded_at').limit(5)
  if (!files?.length) return []
  const token = await driveToken()
  const parts: Part[] = []
  for (const f of files) {
    if (!f.storage_path.startsWith('drive:') || f.size > 15 * 1024 * 1024) continue
    try { parts.push(...filePart(await driveDownload(token, f.storage_path.slice(6)), f.mime_type, f.original_name, 25000)) } catch { /* skip unreadable */ }
  }
  return parts
}

// ───────────── 1. Brief analysis ─────────────
export type Facts = { due: string | null; word_count: string | null; referencing: string | null; requirements: string[]; missing: string[] }

export async function analyzeBrief(db: SupabaseClient, a: { id: string; title: string; details: string | null; kind: string; due_at: string | null }, studentTz: string) {
  const out = await askJson<{ summary: string } & Facts>(
    `You prepare university assignment briefs for a freelance tutor. Read the student's request and attached files (brief, rubric, slides).
Write "summary": a clear brief for the tutor in English, max 120 words: what to produce, key requirements, format and grading criteria.
NEVER include the student's name, student ID, email, phone, university email, or the agency name "Axiom Academy". The university and course name are fine.
Facts: "due" the deadline exactly as written (or null), "word_count", "referencing" (e.g. APA 7, Harvard), "requirements" (short bullet strings, max 8),
"missing": important information a tutor would ask for that is NOT in the request or files (max 4, short questions). Today is ${new Date().toISOString().slice(0, 10)}; the student's time zone is ${studentTz}.`,
    [{ text: `Type: ${a.kind}\nTitle: ${a.title}\nStudent's details:\n${a.details ?? '(none)'}` }, ...(await briefFiles(db, a.id))],
    { type: 'object', required: ['summary', 'requirements', 'missing'], properties: {
      summary: { type: 'string' }, due: { type: 'string', nullable: true }, word_count: { type: 'string', nullable: true },
      referencing: { type: 'string', nullable: true }, requirements: { type: 'array', items: { type: 'string' } }, missing: { type: 'array', items: { type: 'string' } },
    } },
  )
  if (!out) return null
  const summary = hardFilter(out.summary).text                     // belt and braces: no contact details or academy name
  const facts: Facts = { due: out.due ?? null, word_count: out.word_count ?? null, referencing: out.referencing ?? null, requirements: out.requirements ?? [], missing: out.missing ?? [] }
  await db.from('assignments').update({ ai_summary: summary, ai_facts: facts }).eq('id', a.id)
  return { summary, facts }
}

// ───────────── 2. Tutor suggestions ─────────────
export async function suggestTutors(db: SupabaseClient, a: { id: string; title: string; details: string | null; ai_summary: string | null; subject_id: string | null; due_at: string | null }) {
  const [{ data: tutors }, { data: tasks }, { data: sessions }, { data: subjects }, { data: memories }] = await Promise.all([
    db.from('profiles').select('id, full_name, timezone, phone, major, university').eq('role', 'tutor'),
    db.from('assignments').select('tutor_id, title, status').not('tutor_id', 'is', null),
    db.from('sessions').select('tutor_id, subject_id, status').not('tutor_id', 'is', null).in('status', ['scheduled', 'completed']),
    db.from('subjects').select('id, title, course_code'),
    db.from('tutor_memory').select('tutor_id, approved'),
  ])
  if (!tutors?.length) return []
  const subj = new Map((subjects ?? []).map((x) => [x.id, `${x.title}${x.course_code ? ` (${x.course_code})` : ''}`]))
  const profiles = tutors.map((t) => {
    const mine = (tasks ?? []).filter((x) => x.tutor_id === t.id)
    const taught = [...new Set((sessions ?? []).filter((x) => x.tutor_id === t.id).map((x) => subj.get(x.subject_id) ?? '').filter(Boolean))]
    return {
      id: t.id, name: t.full_name ?? 'Tutor', has_whatsapp: Boolean(t.phone),
      field_of_study: t.major ?? null, university: t.university ?? null,
      owner_notes_about_tutor: String((memories ?? []).find((m) => m.tutor_id === t.id)?.approved ?? '').slice(0, 600) || null,
      open_assignments: mine.filter((x) => ['assigned', 'in_progress'].includes(x.status)).length,
      delivered: mine.filter((x) => x.status === 'delivered').length,
      past_assignment_titles: mine.slice(0, 15).map((x) => x.title), subjects_taught: taught.slice(0, 15),
    }
  })
  const out = await askJson<{ picks: { tutor_id: string; reason: string }[] }>(
    `You help an agency pick the best tutor for a request. Recommend a tutor ONLY if there is real evidence they can teach this subject:
their field of study, the owner's notes about them, or subjects they already taught. Never pick someone because of availability or a vague link;
a mechanical-engineering topic such as heat transfer needs an engineering or related background. Tutors without WhatsApp cannot be reached.
Return up to 3 picks, best first, each with a short reason that states the evidence. If nobody clearly matches, return an empty list. Only use ids from the list.`,
    [{ text: `Assignment: ${a.title}\nSubject: ${subj.get(a.subject_id ?? '') ?? 'unknown'}\nDeadline: ${a.due_at ?? 'not set'}\nBrief: ${a.ai_summary ?? a.details ?? ''}\n\nTutors (JSON):\n${JSON.stringify(profiles)}` }],
    { type: 'object', required: ['picks'], properties: { picks: { type: 'array', items: { type: 'object', required: ['tutor_id', 'reason'], properties: { tutor_id: { type: 'string' }, reason: { type: 'string' } } } } } },
  )
  const ids = new Set(tutors.map((t) => t.id))
  return (out?.picks ?? []).filter((p) => ids.has(p.tutor_id)).slice(0, 3)
}

// ───────────── 3. Auto-answer ─────────────
export async function autoAnswer(db: SupabaseClient, a: { id: string; title: string; details: string | null; ai_summary: string | null; ai_facts: unknown; due_at: string | null }, question: string) {
  const { data: thread } = await db.from('assignment_messages').select('sender, body').eq('assignment_id', a.id).not('body', 'is', null).order('created_at', { ascending: false }).limit(12)
  const out = await askJson<{ answerable: boolean; answer: string }>(
    `A freelance tutor working on a student's assignment sent a message. Decide whether it can be fully answered from the information below
(the student's brief, extracted facts, and earlier messages). Answer ONLY if the information explicitly states the answer — never guess, assume or give opinions.
If the message is not a question, asks for something new, needs the student's decision, or the answer isn't explicitly there: answerable=false.
If answerable: a short, friendly answer in the tutor's language, quoting the relevant requirement. Never include names, contact details or the agency name.`,
    [{ text: `Assignment: ${a.title}\nDeadline: ${a.due_at ?? 'not set'}\nStudent's details: ${a.details ?? '(none)'}\nBrief summary: ${a.ai_summary ?? '(none)'}\nFacts: ${JSON.stringify(a.ai_facts ?? {})}\n\nEarlier messages (newest first):\n${(thread ?? []).map((m) => `${m.sender}: ${m.body}`).join('\n')}\n\nTutor's new message:\n${question}` }],
    { type: 'object', required: ['answerable', 'answer'], properties: { answerable: { type: 'boolean' }, answer: { type: 'string' } } },
  )
  if (!out?.answerable || !out.answer?.trim()) return null
  return hardFilter(out.answer.trim()).text
}

// ───────────── 5. Delivery check ─────────────
export type DeliveryReport = { meets_brief: 'yes' | 'partly' | 'no'; word_count_estimate: string | null; referencing_ok: boolean | null; contact_details: boolean; issues: string[]; summary: string }

export async function checkDelivery(a: { title: string; details: string | null; ai_summary: string | null; ai_facts: unknown }, file: { bytes: Uint8Array; mime: string; name: string }) {
  return await askJson<DeliveryReport>(
    `You check a tutor's finished work before it is given to a university student. Compare the file to the brief.
"meets_brief": yes/partly/no. "word_count_estimate": approximate words of the main text. "referencing_ok": true/false (null if no style was required).
"contact_details": true if the file contains any phone number, email, social handle, personal name of the writer, or the agency name "Axiom Academy".
"issues": up to 6 short concrete problems (missing sections, wrong format, off-topic, unfinished, plagiarism signs like pasted web text). "summary": one sentence.`,
    [{ text: `Assignment: ${a.title}\nBrief: ${a.ai_summary ?? a.details ?? '(none)'}\nFacts: ${JSON.stringify(a.ai_facts ?? {})}` }, ...filePart(file.bytes, file.mime, file.name)],
    { type: 'object', required: ['meets_brief', 'contact_details', 'issues', 'summary'], properties: {
      meets_brief: { type: 'string', enum: ['yes', 'partly', 'no'] }, word_count_estimate: { type: 'string', nullable: true },
      referencing_ok: { type: 'boolean', nullable: true }, contact_details: { type: 'boolean' },
      issues: { type: 'array', items: { type: 'string' } }, summary: { type: 'string' },
    } },
  )
}
