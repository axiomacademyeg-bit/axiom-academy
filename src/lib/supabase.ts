import { createClient } from '@supabase/supabase-js'
import { Capacitor } from '@capacitor/core'
import { Browser } from '@capacitor/browser'
import type { Database } from './database.types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigured = Boolean(url && anonKey)

// Only the public anon key ever reaches the browser; RLS does the real access control.
export const supabase = createClient<Database>(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
})

export const MATERIALS_BUCKET = 'student-materials'
export const MAX_FILE_BYTES = 50 * 1024 * 1024

// Extension → MIME. Uploads outside this list are refused before they reach the server (and again by the DB).
export const ALLOWED_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  zip: 'application/zip',
}

/** Upload one file to Google Drive: the server opens an upload, the browser sends the bytes straight to Google,
 *  then the server verifies it and records the row. Nothing is stored in Supabase Storage. */
export async function uploadMaterial(file: File, _studentId: string, subjectId: string | null, sessionId: string | null = null, assignmentId: string | null = null, forStudent: string | null = null, folderId: string | null = null) {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!ALLOWED_TYPES[ext]) throw new Error('unsupported_type')
  if (file.size > MAX_FILE_BYTES) throw new Error('too_large')
  const { data: start, error } = await supabase.functions.invoke<{ uploadUrl: string; mime: string }>('materials', {
    body: { action: 'start', name: file.name, size: file.size, subject_id: subjectId, session_id: sessionId, assignment_id: assignmentId, student_id: forStudent, folder_id: folderId },
  })
  if (error || !start) throw new Error('upload_failed')
  const put = await fetch(start.uploadUrl, { method: 'PUT', headers: { 'Content-Type': start.mime }, body: file })
  const uploaded = put.ok ? await put.json().catch(() => null) as { id?: string } | null : null
  if (!uploaded?.id) throw new Error('upload_failed')
  const { data: fin, error: finErr } = await supabase.functions.invoke<{ file: { id: string } }>('materials', {
    body: { action: 'finish', drive_id: uploaded.id, subject_id: subjectId, session_id: sessionId, assignment_id: assignmentId, folder_id: folderId },
  })
  if (finErr || !fin) throw new Error('upload_failed')
  return fin.file.id
}

const onDrive = (f: { storage_path: string }) => f.storage_path.startsWith('drive:')

/** Save a file the user may see. Drive files stream through the server (it checks access); older files use a 60-second signed link. */
export async function downloadMaterial(f: { id: string; storage_path: string; original_name: string }) {
  if (!onDrive(f)) return startDownload(await signedDownloadUrl(f.storage_path, f.original_name))
  const { data: { session } } = await supabase.auth.getSession()
  const r = await fetch(`${url}/functions/v1/materials`, {
    method: 'POST', headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, apikey: anonKey ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'download', file_id: f.id }),
  })
  if (!r.ok) throw new Error('download_failed')
  const href = URL.createObjectURL(await r.blob())
  const a = Object.assign(document.createElement('a'), { href, download: f.original_name })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 60000)
}

/** Tutors have no table access: their files stream through the `tutor` function, which checks the session is theirs. */
export async function downloadTutorFile(sessionId: string, f: { id: string; name: string }) {
  const { data: { session } } = await supabase.auth.getSession()
  const ext = sessionId.startsWith('x:')
  let extKey = ''
  if (ext) {
    try { extKey = localStorage.getItem('ax.ext.k') ?? '' } catch { extKey = '' }
  }
  const r = await fetch(`${url}/functions/v1/tutor`, {
    method: 'POST', headers: { Authorization: `Bearer ${session?.access_token ?? ''}`, apikey: anonKey ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify(ext ? { action: 'ext_file', session_id: sessionId, file_id: f.id, key: extKey } : { action: 'file', session_id: sessionId, file_id: f.id }),
  })
  if (!r.ok || (ext && r.headers.get('content-type')?.includes('application/json'))) throw new Error('download_failed')
  const href = URL.createObjectURL(await r.blob())
  const a = Object.assign(document.createElement('a'), { href, download: f.name })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 60000)
}

/** Remove stored copies (Drive or old Storage) before their rows are deleted. */
export async function removeMaterials(files: { id: string; storage_path: string }[]) {
  const drive = files.filter(onDrive).map((f) => f.id)
  const storage = files.filter((f) => !onDrive(f)).map((f) => f.storage_path)
  await Promise.all([
    drive.length ? supabase.functions.invoke('materials', { body: { action: 'delete', file_ids: drive } }) : null,
    storage.length ? supabase.storage.from(MATERIALS_BUCKET).remove(storage) : null,
  ])
}

/** Files on a booking: uploaded with it, plus files reused from My materials (session_files). */
export function filesOfSession<F extends { id: string; session_id: string | null }>(files: F[], links: { session_id: string; file_id: string }[], sessionId: string): F[] {
  const reused = new Set(links.filter((l) => l.session_id === sessionId).map((l) => l.file_id))
  return files.filter((f) => f.session_id === sessionId || reused.has(f.id))
}

/** Start a browser download from a URL. In the app, the system browser handles it (WebViews can't download). */
export function startDownload(url: string) {
  if (Capacitor.isNativePlatform()) Browser.open({ url })
  else window.location.assign(url)
}

/** Short-lived download link (60s), named with the original filename. */
export async function signedDownloadUrl(storagePath: string, originalName: string) {
  const { data, error } = await supabase.storage.from(MATERIALS_BUCKET).createSignedUrl(storagePath, 60, { download: originalName })
  if (error) throw error
  return data.signedUrl
}
