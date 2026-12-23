/* eslint-disable react-refresh/only-export-components -- provider + hooks live together */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabase'
import type {
  Assignment, AssignmentAlert, AssignmentAuditLog, AssignmentFile, AssignmentFinancialEvent,
  AssignmentMessage, AssignmentPaymentProof, Exam, FileRow, FollowUp, Lead, MessageReview, Payment,
  Profile, Session, SessionFile, StaffInvite, Subject, TutorPayout, TutorSettings, TutorStudent,
} from '../../lib/database.types'
import { useI18n } from '../i18n'
import { STRINGS } from './strings'

export type Data = {
  leads: Lead[]; profiles: Profile[]; subjects: Subject[]; files: FileRow[]; sessions: Session[]
  payments: Payment[]; followUps: FollowUp[]; assignments: TutorStudent[]; invites: StaffInvite[]; links: SessionFile[]
  /** Assignments & capstones (the "assignments" key above is tutor ⇄ student pairing). */
  tasks: Assignment[]; messages: AssignmentMessage[]; reviews: MessageReview[]
  assignmentFiles: AssignmentFile[]; paymentProofs: AssignmentPaymentProof[]; tutorPayouts: TutorPayout[]
  financialEvents: AssignmentFinancialEvent[]; assignmentAlerts: AssignmentAlert[]; assignmentAuditLogs: AssignmentAuditLog[]
  exams: Exam[]
  tutorSettings: TutorSettings[]
  /** Time negotiations: the time on the table and who agreed to it. */
  agreements: Agreement[]
}

export type Agreement = {
  session_id: string; tutor_id: string; proposed_at: string; expected_party: 'student' | 'tutor'; revision: number; state: 'open' | 'agreed' | 'needs_admin' | 'applying' | 'done'
  student_consented: boolean; agreed_at: string | null; review_reason: 'time_passed' | 'clash' | 'too_many_rounds' | 'finish_failed' | null
}

const EMPTY: Data = {
  leads: [], profiles: [], subjects: [], files: [], sessions: [], payments: [], followUps: [],
  assignments: [], invites: [], links: [], tasks: [], messages: [], reviews: [],
  assignmentFiles: [], paymentProofs: [], tutorPayouts: [], financialEvents: [], assignmentAlerts: [], assignmentAuditLogs: [],
  exams: [], tutorSettings: [], agreements: [],
}

async function fetchAll(): Promise<Data> {
  const [
    leads, profiles, subjects, files, sessions, payments, followUps, assignments, invites, links,
    reviews, tutorPayouts, exams, tutorSettings, agreements,
  ] = await Promise.all([
    supabase.from('leads').select('*').order('created_at', { ascending: false }),
    supabase.from('profiles').select('*').order('created_at', { ascending: false }),
    supabase.from('subjects').select('*').order('created_at'),
    supabase.from('files').select('*').order('uploaded_at', { ascending: false }),
    supabase.from('sessions').select('*').order('starts_at'),
    supabase.from('payments').select('*').order('created_at', { ascending: false }),
    supabase.from('follow_ups').select('*').order('due_at'),
    supabase.from('tutor_students').select('*'),
    supabase.from('staff_invites').select('*').order('created_at', { ascending: false }),
    supabase.from('session_files').select('*'),
    supabase.from('message_reviews').select('*'),
    supabase.from('tutor_payouts').select('*').order('created_at', { ascending: false }),
    supabase.from('exams').select('*').order('exam_date'),
    supabase.from('tutors').select('*'),
    supabase.from('session_coordination').select('session_id, tutor_id, proposed_at, expected_party, revision, state, student_consented, agreed_at, review_reason').neq('state', 'done'),
  ])
  return {
    leads: leads.data ?? [], profiles: profiles.data ?? [], subjects: subjects.data ?? [], files: files.data ?? [],
    sessions: sessions.data ?? [], payments: payments.data ?? [], followUps: followUps.data ?? [],
    assignments: assignments.data ?? [], invites: invites.data ?? [], links: links.data ?? [],
    // Axiom has no assignments/capstones: those collections stay empty.
    tasks: [], messages: [], reviews: reviews.data ?? [],
    assignmentFiles: [], paymentProofs: [],
    tutorPayouts: tutorPayouts.data ?? [], financialEvents: [],
    assignmentAlerts: [], assignmentAuditLogs: [],
    exams: exams.data ?? [],
    tutorSettings: tutorSettings.data ?? [],
    agreements: (agreements.data ?? []) as Agreement[],
  }
}

type Ctx = {
  data: Data
  loaded: boolean
  reload: () => Promise<void>
  /** Run a write, then refresh. Returns the error (if any) so forms can show it. */
  run: (fn: () => PromiseLike<{ error: unknown }>) => Promise<boolean>
  nameOf: (id: string | null) => string
}

const CrmContext = createContext<Ctx | null>(null)

export function CrmProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data>(EMPTY)
  const [loaded, setLoaded] = useState(false)

  const reload = useCallback(() => fetchAll().then((d) => { setData(d); setLoaded(true) }), [])
  useEffect(() => { reload() }, [reload])

  const run = useCallback(async (fn: () => PromiseLike<{ error: unknown }>) => {
    const { error } = await fn()
    if (error) console.error('[crm]', error)
    await reload()
    return !error
  }, [reload])

  const nameOf = useMemo(() => {
    const m = new Map(data.profiles.map((p) => [p.id, p.full_name || p.email || p.id.slice(0, 8)]))
    return (id: string | null) => (id ? m.get(id) ?? '—' : '—')
  }, [data.profiles])

  return <CrmContext.Provider value={{ data, loaded, reload, run, nameOf }}>{children}</CrmContext.Provider>
}

export function useCrm() {
  const ctx = useContext(CrmContext)
  if (!ctx) throw new Error('useCrm outside CrmProvider')
  return ctx
}

/** Admin strings + shared i18n helpers in one hook. */
export function useS() {
  const i = useI18n()
  return { ...i, s: STRINGS[i.lang] }
}

export const fold = (v: string | null | undefined) => (v ?? '').toLocaleLowerCase()
export const matches = (q: string, ...fields: (string | null | undefined)[]) => !q || fields.some((f) => fold(f).includes(fold(q)))
export const DAY = 864e5
export const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

// Lead ↔ student: no DB link exists, so the same person is matched by the last 10 phone digits or the email.
export const phoneKey = (p?: string | null) => { const d = (p ?? '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-10) : '' }
export const mailKey = (e?: string | null) => (e ?? '').trim().toLowerCase()
export type Journey = { studentFor: (phone?: string | null, email?: string | null) => Profile | null; studentOf: (l: Lead) => Profile | null; leadOf: (p: Profile) => Lead | null; booked: (id?: string | null) => boolean; paid: (id?: string | null) => boolean }
/** Where each lead got to: signed up (a matching student), booked a real class, paid. Used by Overview and Leads. */
export function useJourney(): Journey {
  const { data } = useCrm()
  return useMemo(() => {
    const students = data.profiles.filter((p) => p.role === 'student')
    const byPhone = new Map<string, Profile>(), byMail = new Map<string, Profile>()
    for (const p of students) { const k = phoneKey(p.phone); if (k && !byPhone.has(k)) byPhone.set(k, p); const e = mailKey(p.email); if (e && !byMail.has(e)) byMail.set(e, p) }
    const leadPhone = new Map<string, Lead>(), leadMail = new Map<string, Lead>()
    for (const l of [...data.leads].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      const k = phoneKey(l.phone); if (k && !leadPhone.has(k)) leadPhone.set(k, l)
      const e = mailKey(l.email); if (e && !leadMail.has(e)) leadMail.set(e, l)
    }
    const booked = new Set(data.sessions.filter((x) => !x.is_test).map((x) => x.student_id))
    const paid = new Set<string>([...data.payments.filter((p) => p.status === 'paid').map((p) => p.student_id), ...data.sessions.filter((x) => !x.is_test && x.payment_state === 'paid').map((x) => x.student_id)])
    const studentFor = (phone?: string | null, email?: string | null) => byPhone.get(phoneKey(phone)) ?? byMail.get(mailKey(email)) ?? null
    return {
      studentFor,
      studentOf: (l: Lead) => studentFor(l.phone, l.email),
      leadOf: (p: Profile) => leadPhone.get(phoneKey(p.phone)) ?? leadMail.get(mailKey(p.email)) ?? null,
      booked: (id?: string | null) => Boolean(id && booked.has(id)),
      paid: (id?: string | null) => Boolean(id && paid.has(id)),
    }
  }, [data.profiles, data.leads, data.sessions, data.payments])
}
