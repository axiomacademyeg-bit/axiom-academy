/* eslint-disable react-refresh/only-export-components -- provider + hooks live together */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Capacitor } from '@capacitor/core'
import { supabase, uploadMaterial, removeMaterials } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { isNative } from '../../lib/native'
import { consumePendingReferralCode, requestTrackingAfterAuth, setAnalyticsOptOut } from '../../lib/analytics'
import type { Assignment, AssignmentMessage, Exam, FileRow, MaterialFolder, Payment, Profile, Session, SessionFile, Subject } from '../../lib/database.types'
import { useI18n } from '../i18n'
import { STUDENT_STRINGS } from './strings'
import { deviceTimeZone } from '../../lib/time'

export type StudentData = {
  subjects: Subject[]; files: FileRow[]; folders: MaterialFolder[]; sessions: Session[]; payments: Payment[]; links: SessionFile[]
  tasks: Assignment[]; messages: AssignmentMessage[]; exams: Exam[]
}
const EMPTY: StudentData = { subjects: [], files: [], folders: [], sessions: [], payments: [], links: [], tasks: [], messages: [], exams: [] }

async function fetchMine(me: string): Promise<StudentData> {
  // RLS already scopes everything to this student; eq() keeps a tutor/admin's own view personal too.
  // Group sessions a friend invited me to count as mine too (RLS lets members read them).
  const { data: seats } = await supabase.from('session_participants').select('session_id').eq('student_id', me)
  const memberIds = (seats ?? []).map((x) => x.session_id).filter((x) => /^[0-9a-f-]{36}$/.test(x))
  const [subjects, files, folders, sessions, payments, links, exams] = await Promise.all([
    supabase.from('subjects').select('*').eq('student_id', me).order('created_at'),
    supabase.from('files').select('*').eq('student_id', me).order('uploaded_at', { ascending: false }),
    supabase.from('material_folders').select('*').eq('student_id', me).order('name'),
    supabase.from('sessions').select('*').or(memberIds.length ? `student_id.eq.${me},id.in.(${memberIds.join(',')})` : `student_id.eq.${me}`).order('starts_at'),
    supabase.from('payments').select('*').eq('student_id', me).order('created_at', { ascending: false }),
    supabase.from('session_files').select('*'),
    supabase.from('exams').select('*').eq('student_id', me).order('exam_date'),
  ])
  // Subjects of the group sessions I joined (the organizer owns them), so the session shows its title.
  const extra = [...new Set((sessions.data ?? []).filter((x) => x.student_id !== me && x.subject_id).map((x) => x.subject_id as string))]
  const joined = extra.length ? (await supabase.from('subjects').select('*').in('id', extra)).data ?? [] : []
  return {
    subjects: [...(subjects.data ?? []), ...joined], files: files.data ?? [], folders: folders.data ?? [], sessions: sessions.data ?? [], payments: payments.data ?? [],
    links: links.data ?? [], tasks: [], messages: [], exams: exams.data ?? [],
  }
}

/** A time the tutor suggested that this student has not answered yet. */
export type Waiting = { session_id: string; proposed_at: string; revision: number }

type Ctx = {
  waiting: Waiting[]
  me: Profile
  data: StudentData
  loaded: boolean
  reload: () => Promise<void>
  /** Upload several files; returns the names that failed with a short reason. */
  uploadAll: (files: File[], subjectId: string, sessionId?: string | null, folderId?: string | null) => Promise<{ name: string; reason: string }[]>
  /** Remove a subject: its stored files first (storage has no cascade), then the row (files rows cascade). */
  deleteSubject: (id: string) => Promise<boolean>
}

const StudentContext = createContext<Ctx | null>(null)

export function StudentProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth()
  const me = profile!
  const [data, setData] = useState<StudentData>(EMPTY)
  const [loaded, setLoaded] = useState(false)
  const [waiting, setWaiting] = useState<Waiting[]>([])

  const reload = useCallback(() => Promise.all([
    fetchMine(me.id),
    supabase.functions.invoke<{ waiting: Waiting[] }>('session-coordination', { body: { action: 'mine' } }),
  ]).then(([d, w]) => {
    setData(d); setLoaded(true)
    if (w.data?.waiting) setWaiting(w.data.waiting)
  }), [me.id])
  useEffect(() => { reload() }, [reload])
  // In-app notice of a tutor's answer: checked every minute and when the student returns to the app.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') void reload() }
    const id = setInterval(tick, 60000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [reload])
  useEffect(() => {
    setAnalyticsOptOut(Boolean(me.analytics_opt_out))
    void requestTrackingAfterAuth()
    void consumePendingReferralCode()
    const tz = deviceTimeZone()
    const platform = isNative ? (Capacitor.getPlatform() === 'ios' ? 'ios' : 'android') : 'web'
    const updates: { last_active_at: string; timezone?: string; signup_source?: 'web' | 'ios' | 'android' } = { last_active_at: new Date().toISOString() }
    if (me.timezone !== tz) updates.timezone = tz
    if (!me.signup_source || (me.signup_source === 'web' && isNative)) updates.signup_source = platform
    supabase.from('profiles').update(updates).eq('id', me.id).then(() => {})
  }, [me.id, me.timezone, me.analytics_opt_out, me.signup_source])

  const uploadAll = async (files: File[], subjectId: string, sessionId: string | null = null, folderId: string | null = null) => {
    const failed: { name: string; reason: string }[] = []
    for (const f of files) {
      try { await uploadMaterial(f, me.id, subjectId, sessionId, null, null, folderId) } catch (e) { failed.push({ name: f.name, reason: (e as Error).message }) }
    }
    await reload()
    return failed
  }

  const deleteSubject = async (id: string) => {
    await removeMaterials(data.files.filter((f) => f.subject_id === id))
    const { error } = await supabase.from('subjects').delete().eq('id', id)
    await reload()
    return !error
  }

  return <StudentContext.Provider value={{ me, data, waiting, loaded, reload, uploadAll, deleteSubject }}>{children}</StudentContext.Provider>
}

export function useStudent() {
  const ctx = useContext(StudentContext)
  if (!ctx) throw new Error('useStudent outside StudentProvider')
  return ctx
}

export function useT() {
  const i = useI18n()
  return { ...i, s: STUDENT_STRINGS[i.lang] }
}

export const sizeLabel = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`)
