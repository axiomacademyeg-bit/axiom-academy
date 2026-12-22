import { supabase } from '../../lib/supabase'
import { useI18n } from '../i18n'
import { TUTOR_STRINGS } from './strings'

export type State = keyof typeof TUTOR_STRINGS.en.state
export type Material = { id: string; name: string; size: number; attached: boolean; from_tutor?: boolean }
export type Item = {
  id: string
  code: string | null
  state: State
  student: string
  subject: string | null
  course_code: string | null
  at: string
  duration: number
  note: string | null
  is_group?: boolean
  seats?: number | null
  attendees?: string[]
  revision: number | null
  respond_by: string | null
  by_student: boolean
  can_suggest: boolean
  /** The tutor said they can't make it; a substitute is being looked for. */
  replacing?: boolean
  join_url: string | null
  notes?: string | null
  has_notes?: boolean
  files: Material[]
}
export type Tab = 'needs' | 'upcoming' | 'past'
export type Notice = { ok: boolean; text: string }

export const TAB_OF: Record<State, Tab> = {
  respond: 'needs',
  suggest: 'needs',
  waiting_student: 'upcoming',
  waiting_admin: 'upcoming',
  with_admin: 'upcoming',
  confirmed: 'upcoming',
  expired: 'past',
  past: 'past',
  cancelled: 'past',
}

export const useT = () => {
  const i = useI18n()
  return { ...i, s: TUTOR_STRINGS[i.lang], locale: i.lang === 'ar' ? 'ar-EG' : 'en-GB' }
}

export async function call<T>(body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase.functions.invoke('tutor', { body })
  if (!error) return { data: data as T, error: null }
  const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
  return { data: null, error: detail?.error ?? 'generic' }
}

export const pad = (n: number) => String(n).padStart(2, '0')
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const startOfWeek = (d: Date) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  // Saturday-first week for Egypt, matching Cairo working week.
  const shift = (x.getDay() + 1) % 7
  x.setDate(x.getDate() - shift)
  return x
}
export const addDays = (d: Date, n: number) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
  return x
}

export type DashboardNoteFields = { covered: string; practise: string; next: string }
const NOTE_MARKER = '[Dashboard]'
const NOTE_LABELS = { covered: 'Covered:', practise: 'Practise:', next: 'Next:' } as const

export function parseNotes(existing: string | null | undefined): DashboardNoteFields & { whatsapp: string } {
  const parts = String(existing ?? '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const wa: string[] = []
  const fields: DashboardNoteFields = { covered: '', practise: '', next: '' }
  for (const p of parts) {
    if (p.startsWith(NOTE_MARKER)) {
      const body = p.slice(NOTE_MARKER.length).trim()
      let current: keyof DashboardNoteFields | null = null
      for (const line of body.split('\n')) {
        const hit = (Object.keys(NOTE_LABELS) as (keyof DashboardNoteFields)[]).find((k) => line.startsWith(NOTE_LABELS[k]))
        if (hit) {
          current = hit
          fields[hit] = line.slice(NOTE_LABELS[hit].length).trim()
        } else if (current) {
          fields[current] = [fields[current], line].filter(Boolean).join('\n')
        }
      }
    } else {
      wa.push(p)
    }
  }
  return { ...fields, whatsapp: wa.join('\n\n') }
}

export const TUTOR_ACCEPT = '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.gif,.heic'
export const TUTOR_MAX_BYTES = 20 * 1024 * 1024

export async function uploadTutorFile(sessionId: string, file: File): Promise<{ ok: boolean; error?: string }> {
  if (file.size <= 0 || file.size > TUTOR_MAX_BYTES) return { ok: false, error: 'too_large' }
  const { data: start, error } = await call<{ uploadUrl: string; mime: string }>({
    action: 'upload_start',
    session_id: sessionId,
    name: file.name,
    size: file.size,
  })
  if (error || !start?.uploadUrl) return { ok: false, error: error ?? 'upload_failed' }
  const put = await fetch(start.uploadUrl, { method: 'PUT', headers: { 'Content-Type': start.mime }, body: file })
  const uploaded = put.ok ? await put.json().catch(() => null) as { id?: string } | null : null
  if (!uploaded?.id) return { ok: false, error: 'upload_failed' }
  const { error: finErr } = await call({ action: 'upload_finish', session_id: sessionId, drive_id: uploaded.id })
  if (finErr) return { ok: false, error: finErr }
  return { ok: true }
}
