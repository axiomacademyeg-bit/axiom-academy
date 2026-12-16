/* eslint-disable react-refresh/only-export-components -- provider + hooks live together */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabase'
import type {
  Assignment, AssignmentAlert, AssignmentAuditLog, AssignmentFile, AssignmentFinancialEvent,
  AssignmentMessage, AssignmentPaymentProof, Exam, FileRow, FollowUp, Lead, MessageReview, Payment,
  Profile, Session, SessionFile, StaffInvite, Subject, TutorPayout, TutorStudent,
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
}

const EMPTY: Data = {
  leads: [], profiles: [], subjects: [], files: [], sessions: [], payments: [], followUps: [],
  assignments: [], invites: [], links: [], tasks: [], messages: [], reviews: [],
  assignmentFiles: [], paymentProofs: [], tutorPayouts: [], financialEvents: [], assignmentAlerts: [], assignmentAuditLogs: [],
  exams: [],
}

async function fetchAll(): Promise<Data> {
  const [
    leads, profiles, subjects, files, sessions, payments, followUps, assignments, invites, links,
    tasks, messages, reviews, assignmentFiles, paymentProofs, tutorPayouts, financialEvents, assignmentAlerts, assignmentAuditLogs, exams,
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
    supabase.from('assignments').select('*, assignment_financials(*)').order('created_at', { ascending: false }),
    supabase.from('assignment_messages').select('*').order('created_at'),
    supabase.from('message_reviews').select('*'),
    supabase.from('assignment_files').select('*').order('created_at', { ascending: false }),
    supabase.from('assignment_payment_proofs').select('*').order('created_at', { ascending: false }),
    supabase.from('tutor_payouts').select('*').order('created_at', { ascending: false }),
    supabase.from('assignment_financial_events').select('*').order('created_at', { ascending: false }),
    supabase.from('assignment_alerts').select('*').order('created_at', { ascending: false }),
    supabase.from('assignment_audit_logs').select('*').order('created_at', { ascending: false }).limit(500),
    supabase.from('exams').select('*').order('exam_date'),
  ])
  return {
    leads: leads.data ?? [], profiles: profiles.data ?? [], subjects: subjects.data ?? [], files: files.data ?? [],
    sessions: sessions.data ?? [], payments: payments.data ?? [], followUps: followUps.data ?? [],
    assignments: assignments.data ?? [], invites: invites.data ?? [], links: links.data ?? [],
    tasks: (tasks.data ?? []).map((raw) => {
      const t = raw as Assignment & { assignment_financials?: { tutor_cost_agreed?: number | null; tutor_price_proposed?: number | null; gross_margin?: number | null } | Array<{ tutor_cost_agreed?: number | null; tutor_price_proposed?: number | null; gross_margin?: number | null }> }
      const fin = Array.isArray(t.assignment_financials) ? t.assignment_financials[0] : t.assignment_financials
      return {
        ...t,
        tutor_cost_agreed: fin?.tutor_cost_agreed ?? t.tutor_cost_agreed ?? null,
        tutor_price_proposed: fin?.tutor_price_proposed ?? t.tutor_price_proposed ?? null,
        gross_margin: fin?.gross_margin ?? null,
      } as Assignment
    }), messages: messages.data ?? [], reviews: reviews.data ?? [],
    assignmentFiles: assignmentFiles.data ?? [], paymentProofs: paymentProofs.data ?? [],
    tutorPayouts: tutorPayouts.data ?? [], financialEvents: financialEvents.data ?? [],
    assignmentAlerts: assignmentAlerts.data ?? [], assignmentAuditLogs: assignmentAuditLogs.data ?? [],
    exams: exams.data ?? [],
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
