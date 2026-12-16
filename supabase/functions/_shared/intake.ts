import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { digits, driveToken, driveUpload, MIME_EXT, notifyAdmin } from './relay.ts'
import { downloadMedia } from './voice.ts'

/** Private CRM intake, including callers who have not registered in the app yet. */
export async function saveIntake(db: SupabaseClient, number: string, note: string, name?: string | null, subject?: string | null) {
  const phone = digits(number)
  const { data: leads, error: lookupError } = await db.from('leads').select('id, phone, notes, name, subject').not('phone', 'is', null).order('created_at', { ascending: false }).limit(1000)
  if (lookupError) throw new Error('intake lookup failed')
  const lead = (leads ?? []).find(l => digits(l.phone) === phone)
  const entry = `[${new Date().toISOString()}] ${note}`
  const notes = [lead?.notes, entry].filter(Boolean).join('\n\n')
  const fields = { notes, ...(name?.trim() ? { name: name.trim().slice(0, 200) } : {}), ...(subject?.trim() ? { subject: subject.trim().slice(0, 300) } : {}) }
  const result = lead
    ? await db.from('leads').update(fields).eq('id', lead.id)
    : await db.from('leads').insert({ name: name?.trim().slice(0, 200) || `WhatsApp +${phone}`, phone: `+${phone}`, source: 'whatsapp', status: 'new', ...fields })
  if (result.error) throw new Error('intake save failed')
}

const OPEN_REQUEST_MS = 6 * 3600_000
const ALERT_QUIET_MS = 8000
export const UNSORTED = 'غير مصنف - Unsorted'
const folderKey = (number: string, sub?: string) => `brief_folder:${number}${sub ? `:${sub}` : ''}`

async function driveApi(token: string, path: string, init?: RequestInit) {
  return await fetch(`https://www.googleapis.com/drive/v3/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
}

/** One Drive folder per key, even when several files arrive at the same moment. */
async function ensureFolder(db: SupabaseClient, token: string, key: string, name: string, parent?: string): Promise<string> {
  const read = async () => (await db.from('assistant_state').select('value').eq('key', key).maybeSingle()).data
  const current = await read()
  if (current) return String(current.value)
  const r = await driveApi(token, 'files?fields=id', { method: 'POST', body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }) })
  const id = (await r.json()).id as string | undefined
  if (!id) throw new Error('drive_folder')
  // Only the first folder is kept; a run that lost the race deletes its own empty one.
  await db.from('assistant_state').upsert({ key, value: id, updated_at: new Date().toISOString() }, { onConflict: 'key', ignoreDuplicates: true })
  const winner = await read()
  if (winner && String(winner.value) !== id) {
    await driveApi(token, `files/${id}`, { method: 'DELETE' }).catch(() => {})
    return String(winner.value)
  }
  return id
}

/** Inside the student's private main folder: one subfolder per request code, plus Unsorted. */
export async function requestFolder(db: SupabaseClient, token: string, number: string, sub: string, name?: string | null) {
  const root = await ensureFolder(db, token, folderKey(number), `${name?.trim() || 'WhatsApp'} · +${number}`)
  return await ensureFolder(db, token, folderKey(number, sub), sub, root)
}

export async function requestFolderId(db: SupabaseClient, number: string, sub: string) {
  const { data } = await db.from('assistant_state').select('value').eq('key', folderKey(number, sub)).maybeSingle()
  return data ? String(data.value) : null
}

/** Move a file that waited in Unsorted into its request's folder. */
export async function moveToFolder(token: string, fileId: string, folderId: string) {
  const meta = await (await driveApi(token, `files/${fileId}?fields=parents`)).json()
  const remove = (meta.parents ?? []).join(',')
  const r = await driveApi(token, `files/${fileId}?addParents=${folderId}${remove ? `&removeParents=${remove}` : ''}&fields=id`, { method: 'PATCH', body: '{}' })
  if (!r.ok) throw new Error(`drive_move: ${r.status}`)
}

type Open = { id: string; code: string; kind: 'assignment' | 'session'; subject_id: string | null; created_at: string }

/** Which open request a file belongs to: a code in the caption, otherwise the newest. */
export function pickRequest(open: Open[], caption?: string | null) {
  const asked = /\b([AS])\s*-?\s*(\d{2,6})\b/i.exec(caption ?? '')
  if (asked) {
    const digitsOnly = asked[2]
    const hit = open.find((o) => o.code[0] === asked[1].toUpperCase() && (o.code.slice(2) === digitsOnly || o.code.endsWith(digitsOnly.padStart(3, '0'))))
    if (hit) return hit
  }
  return [...open].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
}

async function openRequests(db: SupabaseClient, number: string) {
  const { data: people } = await db.from('profiles').select('id, phone').eq('role', 'student').not('phone', 'is', null)
  const student = (people ?? []).find((p: { phone: string | null }) => digits(p.phone) === digits(number))
  if (!student) return { studentId: null, open: [] as Open[] }
  const since = new Date(Date.now() - OPEN_REQUEST_MS).toISOString()
  const [{ data: tasks }, { data: sessions }] = await Promise.all([
    db.from('assignments').select('id, a_code, ref, subject_id, created_at').eq('student_id', student.id).eq('status', 'requested').gte('created_at', since),
    db.from('sessions').select('id, ref, subject_id, created_at').eq('student_id', student.id).eq('status', 'requested').gte('created_at', since),
  ])
  const open: Open[] = [
    ...(tasks ?? []).map((t: any) => ({ id: t.id, code: t.a_code || `A-${t.ref}`, kind: 'assignment' as const, subject_id: t.subject_id, created_at: t.created_at })),
    ...(sessions ?? []).map((x: any) => ({ id: x.id, code: `S-${x.ref}`, kind: 'session' as const, subject_id: x.subject_id, created_at: x.created_at })),
  ]
  return { studentId: student.id as string, open }
}

/** One alert per burst: only the run for the last file sent, after a quiet moment, tells the admin. */
export function alertFolderOnce(db: SupabaseClient, o: { number: string; messageId: string; line: 'tutoring' | 'academy'; label: string; folderId: string | null; fallbackLink: string; code?: string | null }) {
  const work = (async () => {
    await new Promise((resolve) => setTimeout(resolve, ALERT_QUIET_MS))
    const newer = o.line === 'academy'
      ? await db.from('academy_messages').select('id, created_at').eq('number', o.number).eq('direction', 'in').in('kind', ['document', 'image']).order('created_at', { ascending: false }).limit(1)
      : await db.from('whatsapp_inbox').select('id, wa_message_id').eq('from_number', o.number).in('kind', ['document', 'image']).order('received_at', { ascending: false }).limit(1)
    const { data: mine } = o.line === 'academy'
      ? await db.from('academy_messages').select('id').eq('wa_message_id', o.messageId).maybeSingle()
      : await db.from('whatsapp_inbox').select('id').eq('wa_message_id', o.messageId).maybeSingle()
    if (mine && newer.data?.[0] && newer.data[0].id !== mine.id) return
    let count = ''
    if (o.folderId) {
      const r = await driveApi(await driveToken(), `files?q=${encodeURIComponent(`'${o.folderId}' in parents and trashed=false`)}&fields=files(id)&pageSize=200`)
      const n = (await r.json().catch(() => ({}))).files?.length
      if (n) count = ` ${n} file(s)`
    }
    const link = o.folderId ? `https://drive.google.com/drive/folders/${o.folderId}` : o.fallbackLink
    await notifyAdmin(db, `📥 ${o.line === 'academy' ? 'Axiom' : 'Tutoring'}:${count} from ${o.label}${o.code ? ` for *${o.code}*` : ' (no request yet, in Unsorted)'}\n${link}\nNo tutor has been contacted.`)
  })().catch((e) => console.error('[intake] folder alert', e))
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(work)
}

/** Receive a brief in chat without creating an auth account or exposing it to tutors. */
export async function receiveBrief(db: SupabaseClient, m: any, name?: string | null, line: 'tutoring' | 'academy' = 'tutoring') {
  const media = m[m.type]
  const mime = String(media?.mime_type ?? '').split(';')[0].trim()
  const ext = MIME_EXT[mime]
  if (!ext || !['document', 'image'].includes(m.type)) throw new Error('unsupported brief')
  const filename = String(media.filename ?? `brief-${m.id.slice(-8)}.${ext}`).replace(/[\r\n]/g, ' ').slice(0, 255)
  const bytes = await downloadMedia(media.id)
  if (!bytes.length) throw new Error('empty brief')
  const token = await driveToken()
  const { studentId, open } = await openRequests(db, String(m.from)).catch(() => ({ studentId: null, open: [] as Open[] }))
  const target = pickRequest(open, media.caption)
  const folderId = await requestFolder(db, token, String(m.from), target?.code ?? UNSORTED, name).catch((e) => { console.error('[intake] folder', e); return null })
  const driveId = await driveUpload(token, bytes, filename, mime, folderId ?? undefined)
  const link = `https://drive.google.com/file/d/${driveId}/view`
  const body = `[Received brief: ${filename}]\n${media.caption ?? ''}\nPrivate file: ${link}`
  // No Drive sharing permissions are created; only the owner/admin can open this file.
  const { error } = line === 'academy'
    ? await db.from('academy_messages').update({ body }).eq('wa_message_id', m.id)
    : await db.from('whatsapp_inbox').update({ body }).eq('wa_message_id', m.id)
  if (error) throw new Error('brief log failed')
  await saveIntake(db, String(m.from), body, name)
  if (target && studentId) {
    const { error: fileError } = await db.from('files').insert({ student_id: studentId, subject_id: target.subject_id, ...(target.kind === 'assignment' ? { assignment_id: target.id } : { session_id: target.id }), original_name: filename, storage_path: `drive:${driveId}`, mime_type: mime, size: bytes.length })
    if (fileError) console.error('[intake] attach', fileError.message)
  }
  return { filename, link, body, folderId, code: target?.code ?? null }
}
