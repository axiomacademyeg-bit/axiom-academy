import { supabase } from '../../lib/supabase'
import { useI18n } from '../i18n'
import { TUTOR_STRINGS } from './strings'

export type State = keyof typeof TUTOR_STRINGS.en.state
export type Material = { id: string; name: string; size: number; attached: boolean }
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
  revision: number | null
  respond_by: string | null
  by_student: boolean
  can_suggest: boolean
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
