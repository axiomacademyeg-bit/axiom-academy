// New booking → read the student's files, sort them, summarise the need and suggest tutors, then alert the owner once.
// Photos are listed, not read (the owner forwards them with the materials as they are).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { askJson, filePart, suggestTutors } from './ai.ts'
import { extBusy, hasExtOverlap } from './ext-feed.ts'
import { driveToken, driveDownload, notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { adminCard, type CardRow } from './admin-card.ts'

type Part = Record<string, unknown>
type FileRow = { original_name: string; storage_path: string; mime_type: string; size: number }
export type Brief = {
  summary: string; topics: string[]; level: string | null; looks_like_assignment: boolean
  files: { name: string; category: string; topics: string }[]; photos: string[]
  picks: { tutor_id: string; name: string; reason: string }[]
}
const CATEGORY: Record<string, string> = { lecture_slides: 'lecture slides', past_paper: 'past paper', assignment_brief: 'assignment brief', notes: 'notes', textbook: 'textbook', other: 'other' }

async function bookingFiles(db: SupabaseClient, sessionId: string): Promise<FileRow[]> {
  const cols = 'original_name, storage_path, mime_type, size'
  const [{ data: own }, { data: links }] = await Promise.all([
    db.from('files').select(cols).eq('session_id', sessionId).eq('from_tutor', false),
    db.from('session_files').select('file_id').eq('session_id', sessionId),
  ])
  const ids = (links ?? []).map((l) => l.file_id)
  const { data: reused } = ids.length ? await db.from('files').select(cols).in('id', ids) : { data: [] }
  return [...(own ?? []), ...(reused ?? [])].slice(0, 12)
}

async function download(db: SupabaseClient, token: () => Promise<string>, f: FileRow) {
  if (f.storage_path.startsWith('drive:')) return await driveDownload(await token(), f.storage_path.slice(6))
  const { data } = await db.storage.from('student-materials').download(f.storage_path)
  return data ? new Uint8Array(await data.arrayBuffer()) : null
}

export async function prepareSessionRequest(db: SupabaseClient, sessionId: string): Promise<Brief | null> {
  const { data: s } = await db.from('sessions').select('id, subject_id, request_note, starts_at, duration, preferred_tutor_id').eq('id', sessionId).single()
  if (!s) return null
  const { data: subject } = s.subject_id ? await db.from('subjects').select('title, course_code').eq('id', s.subject_id).single() : { data: null }
  const files = await bookingFiles(db, sessionId)
  const photos = files.filter((f) => f.mime_type.startsWith('image/')).map((f) => f.original_name)
  let cached: string | null = null
  const token = async () => (cached ??= await driveToken())
  const parts: Part[] = []
  for (const f of files.filter((f) => !f.mime_type.startsWith('image/') && f.size <= 15 * 1024 * 1024).slice(0, 6)) {
    try { const bytes = await download(db, token, f); if (bytes) parts.push(...filePart(bytes, f.mime_type, f.original_name, 20000)) }
    catch { parts.push({ text: `File "${f.original_name}" (could not be downloaded)` }) }
  }
  const read = await askJson<Omit<Brief, 'photos' | 'picks'>>(
    `You prepare a tutoring booking for the agency owner, who will choose the tutor. Read the student's note and files.
"summary": what the student needs from this live session, in English, max 40 words.
"topics": the specific topics covered (max 6). "level": e.g. "Year 2 undergraduate" or null if unclear.
"files": one entry per file read: its exact name, a category (${Object.keys(CATEGORY).join(', ')}) and its topics in a few words.
"looks_like_assignment": true only if the student mainly wants a graded piece of work done or written (not taught live).
Be plain and faithful: never invent topics. If the note and files say nothing specific, summary = "No details given." and topics = [].`,
    [{ text: `Subject: ${subject?.title ?? 'not set'}${subject?.course_code ? ` (${subject.course_code})` : ''}\nDuration: ${s.duration} min\nStudent's note: ${s.request_note ?? '(none)'}\nFiles attached: ${files.length} (${photos.length} photos, not shown)` }, ...parts],
    { type: 'object', required: ['summary', 'topics', 'files', 'looks_like_assignment'], properties: {
      summary: { type: 'string' }, topics: { type: 'array', items: { type: 'string' } }, level: { type: 'string', nullable: true }, looks_like_assignment: { type: 'boolean' },
      files: { type: 'array', items: { type: 'object', required: ['name', 'category', 'topics'], properties: { name: { type: 'string' }, category: { type: 'string', enum: Object.keys(CATEGORY) }, topics: { type: 'string' } } } },
    } },
  )
  // Tutors already teaching at that time are left out of the suggestions.
  const end = new Date(Date.parse(s.starts_at) + s.duration * 60000).toISOString()
  const { data: clashes } = await db.from('sessions').select('tutor_id, starts_at, duration').eq('status', 'scheduled').not('tutor_id', 'is', null).lt('starts_at', end).gte('starts_at', new Date(Date.parse(s.starts_at) - 4 * 3600e3).toISOString())
  const busy = new Set((clashes ?? []).filter((x) => Date.parse(x.starts_at) + x.duration * 60000 > Date.parse(s.starts_at)).map((x) => x.tutor_id))
  const rawPicks = await suggestTutors(db, { id: s.id, title: subject?.title ?? 'Tutoring session', details: s.request_note, ai_summary: read ? `${read.summary ?? ''} Topics: ${(read.topics ?? []).join(', ')}` : null, subject_id: s.subject_id, due_at: s.starts_at }).catch(() => [])
  const checkIds = [...new Set([...rawPicks.map((p) => p.tutor_id), ...(s.preferred_tutor_id ? [s.preferred_tutor_id] : [])])]
  const { data: checkTutors } = checkIds.length ? await db.from('profiles').select('id, phone').in('id', checkIds) : { data: [] }
  if ((checkTutors ?? []).length) {
    const extMap = await extBusy((checkTutors ?? []).map((t) => t.phone), s.starts_at, end)
    for (const t of checkTutors ?? []) if (hasExtOverlap(extMap, t.phone, Date.parse(s.starts_at), s.duration ?? 60)) busy.add(t.id)
  }
  const picks = rawPicks.filter((p) => !busy.has(p.tutor_id))
  // Scenario 46: the student asked for the same tutor again → first in the list when free (never a test tutor).
  if (s.preferred_tutor_id && !busy.has(s.preferred_tutor_id)) {
    const { data: tp } = await db.from('tutor_profile').select('is_test').eq('tutor_id', s.preferred_tutor_id).maybeSingle()
    if (!tp?.is_test) picks.splice(0, picks.length, { tutor_id: s.preferred_tutor_id, reason: 'The student asked for this tutor again' } as typeof picks[number], ...picks.filter((p) => p.tutor_id !== s.preferred_tutor_id))
  }
  const { data: tutors } = picks.length ? await db.from('profiles').select('id, full_name').in('id', picks.map((p) => p.tutor_id)) : { data: [] }
  const brief: Brief = {
    summary: read?.summary ?? '', topics: read?.topics ?? [], level: read?.level ?? null, looks_like_assignment: Boolean(read?.looks_like_assignment),
    files: read?.files ?? [], photos,
    picks: picks.slice(0, 3).map((p) => ({ ...p, name: tutors?.find((t) => t.id === p.tutor_id)?.full_name ?? 'Tutor' })),
  }
  await db.from('sessions').update({ ai_brief: brief, lifecycle_state: 'AWAITING_ADMIN_ASSIGNMENT' }).eq('id', sessionId)
  return brief
}

/** "📂 2 lecture slides (entropy) · 1 past paper · 📷 2 photos" */
export function materialsLine(b: Brief) {
  const groups = new Map<string, string[]>()
  for (const f of b.files) groups.set(f.category, [...(groups.get(f.category) ?? []), f.topics])
  const parts = [...groups].map(([c, t]) => `${t.length} ${CATEGORY[c] ?? c}${t.filter(Boolean).length ? ` (${t.filter(Boolean).join('; ').slice(0, 80)})` : ''}`)
  if (b.photos.length) parts.push(`📷 ${b.photos.length} photo${b.photos.length > 1 ? 's' : ''}`)
  return parts.length ? parts.join(' · ') : 'none attached'
}

export const URGENT_MIN = 180
/** One alert per new request, after its uploads have had time to finish. */
// Scenario 56 (exam-season bursts): up to 20 per minute, briefed 5 at a time, within a 35 s budget (the cron allows 55 s).
const ALERT_BATCH = 20, ALERT_PARALLEL = 5, ALERT_BUDGET_MS = 35000
export async function alertNewRequests(db: SupabaseClient, fmt: (iso: string) => string) {
  const started = Date.now()
  const { data: due } = await db.from('sessions').select('id, ref, student_id, subject_id, starts_at, duration, request_note')
    .eq('status', 'requested').is('request_alerted_at', null).lte('created_at', new Date(Date.now() - 60000).toISOString()).order('starts_at').limit(ALERT_BATCH)
  const list = due ?? []
  for (let i = 0; i < list.length && Date.now() - started < ALERT_BUDGET_MS; i += ALERT_PARALLEL) {
    await Promise.all(list.slice(i, i + ALERT_PARALLEL).map((s) => alertOne(db, s, fmt).catch((e) => console.error('[intake] alert', s.id, e))))
  }
}
// deno-lint-ignore no-explicit-any
async function alertOne(db: SupabaseClient, s: any, fmt: (iso: string) => string) {
  {
    const { data: claimed } = await db.from('sessions').update({ request_alerted_at: new Date().toISOString(), lifecycle_state: 'AWAITING_ADMIN_ASSIGNMENT' }).eq('id', s.id).is('request_alerted_at', null).select('id')
    if (!claimed?.length) return
    const [{ data: student }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, phone').eq('id', s.student_id).single(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).single() : Promise.resolve({ data: null }),
    ])
    const b = await prepareSessionRequest(db, s.id).catch((e) => { console.error('[intake]', e); return null })
    // Zoom capacity at this time (scenario 59): one licensed Zoom user runs one meeting at a time.
    const z = s.is_test ? null : await (async () => { const m = await import('./zoom-capacity.ts'); return m.loadLine(await m.slotLoad(db, s.id, s.starts_at, s.duration ?? 60)) })().catch(() => null)
    const rows: CardRow[] = [
      ['الطالب', `${student?.full_name ?? 'طالب'}${student?.phone ? ` (+${String(student.phone).replace(/\D/g, '')})` : ''}`],
      ['المادة', subject?.title ?? 'حصة'],
      ['الميعاد', `${fmt(s.starts_at)} (القاهرة)`],
      ['المدة', `${s.duration} دقيقة`],
      ['ملاحظة الطالب', s.request_note ? `"${s.request_note.slice(0, 100)}"` : null],
      ['ملخص', b?.summary ? String(b.summary).slice(0, 150) : null],
      ['الملفات', b ? materialsLine(b) : null],
      ['تنبيه', b?.looks_like_assignment ? 'شكله واجب مش حصة' : null],
      ['المدرّسين المقترحين', b?.picks.length ? b.picks.map((p, i) => `${i + 1}. ${p.name}`).join('  ') : 'مفيش مدرّس متاح أو مناسب'],
      ['طلب الطالب', b?.picks[0]?.reason === 'The student asked for this tutor again' ? `نفس المدرّس اللي درّسه قبل كده (${b.picks[0].name})` : null],
      ['زوم', z],
    ]
    // Scenario 2: a class under 3 hours away is flagged urgent so the admin picks a tutor first.
    const left = Math.round((new Date(s.starts_at).getTime() - Date.now()) / 60000)
    const urgent = left < URGENT_MIN
    if (urgent) rows.unshift(['فاضل على الحصة', left >= 60 ? `${Math.floor(left / 60)} ساعة${left % 60 ? ` و${left % 60} دقيقة` : ''}` : `${Math.max(left, 0)} دقيقة`])
    // Urgent: offer it now to the matching free tutors; the admin still approves the agreed time and the payment.
    const auto = urgent ? await (await import('./substitute.ts')).autoOfferUrgent(db, s.id).catch(() => null) : null
    if (auto?.ok) rows.push(['اتعرضت تلقائي على', auto.offered.join('، ')])
    const ask = auto?.ok ? 'أول مدرّس يقبل هياخدها؛ هتوصلك للموافقة' : urgent ? 'اختار مدرّس متاح دلوقتي، أو كلّم الطالب لميعاد تاني' : b?.picks.length ? 'ابعت رقم المدرّس أو اسمه' : 'ابعت اسم المدرّس'
    const lines = [adminCard({ icon: urgent ? '🚨' : '📅', title: urgent ? 'حجز عاجل (أقل من 3 ساعات)' : 'حجز جديد', code: `S-${s.ref}`, rows, ask })]
    await notifyAdmin(db, lines.join('\n'))
  }
}

/** Scenario 6: a student changed a booking that is still waiting for approval → the admin hears, and the tutor if one is attached. */
export async function requestEdited(db: SupabaseClient, sessionId: string, studentId: string): Promise<'sent' | 'skipped'> {
  const { data: s } = await db.from('sessions').select('id, ref, student_id, tutor_id, status, starts_at, duration, subject:subjects(title)').eq('id', sessionId).eq('student_id', studentId).maybeSingle()
  if (!s || s.status !== 'requested') return 'skipped'
  const { data: st } = await db.from('profiles').select('full_name').eq('id', studentId).maybeSingle()
  const title = (s as any).subject?.title ?? 'session'
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(s.starts_at)) + ' Cairo'
  await notifyAdmin(db, `✏️ *S-${s.ref}* · ${String(st?.full_name ?? 'The student').split(' ')[0]} edited a booking that is still waiting for approval: ${title}, now ${when}, ${s.duration} min.\nhttps://axiomacademyeg.com/admin/sessions?open=${s.id}`).catch(() => {})
  if (s.tutor_id) {
    const { data: t } = await db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle()
    const to = waNumber(t?.phone)
    const msg = `✏️ الطالب عدّل طلب حصة ${title} (S-${s.ref}). الميعاد المطلوب دلوقتي: ${when}. هنأكد لك بعد مراجعة الإدارة.`
    if (to) await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch(() => ({ id: null }))
  }
  return 'sent'
}
