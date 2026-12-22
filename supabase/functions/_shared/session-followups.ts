// Follow-ups after and before a class: tutor notes reminders (owner's schedule) and the pre-start unpaid alert.
// Run every minute from session-reminders.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { sessionCard } from './admin-card.ts'
/** Owner's schedule: notes reminders 15, 30 and 60 minutes after the ask, then every 10 minutes, for up to 3 hours.
 *  The admin hears about it once, at 60 minutes. Stops as soon as notes arrive. */
export const NOTES_REMINDER_MIN = (k: number) => k < 3 ? [15, 30, 60][k] : 60 + 10 * (k - 2)
const NOTES_REMINDER_STOP_MIN = 180
export async function notesReminders(db: SupabaseClient, now: number) {
  const { data } = await db.from('sessions').select('id, ref, tutor_id, subject_id, notes_asked_at, notes_reminders')
    .not('notes_asked_at', 'is', null).is('notes_received_at', null).not('finished_at', 'is', null).eq('status', 'completed')
    .gte('notes_asked_at', new Date(now - (NOTES_REMINDER_STOP_MIN + 15) * 60000).toISOString()).limit(50)
  for (const s of data ?? []) {
    const k = Number(s.notes_reminders ?? 0)
    const dueMin = NOTES_REMINDER_MIN(k)
    if (dueMin > NOTES_REMINDER_STOP_MIN || now < Date.parse(s.notes_asked_at!) + dueMin * 60000) continue
    const { data: claimed } = await db.from('sessions').update({ notes_reminders: k + 1, notes_reminded_at: new Date(now).toISOString() })
      .eq('id', s.id).eq('notes_reminders', k).is('notes_received_at', null).select('id')
    if (!claimed?.length || !s.tutor_id) continue
    const [{ data: tutor }, { data: subject }] = await Promise.all([
      db.from('profiles').select('phone').eq('id', s.tutor_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const title = subject?.title ?? 'tutoring'
    const code = s.ref ? `S-${s.ref}` : 'the session'
    const to = waNumber(tutor?.phone ?? null)
    const msg = `📝 تذكير: لسه ما وصلتناش ملاحظات حصة ${title} (${code}). ابعتها هنا (نص أو صور أو ملفات) أو من صفحة الحصة في حسابك.`
    if (to) await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch((e) => console.error('[notes reminder]', e))
    if (dueMin === 60) await notifyAdmin(db, await sessionCard(db, s.id, { icon: '📝', title: 'المدرّس ما بعتش ملاحظات الحصة بعد ساعة', extra: [['التذكيرات', `${k + 1} لحد دلوقتي، وهتكمل كل 10 دقايق لحد 3 ساعات`]], ask: 'كلّم المدرّس' })).catch(() => {})
  }
}

/** A class that is not paid (or not even priced) 2 hours before it starts: one admin alert. Never cancels it. */
export async function unpaidBeforeStart(db: SupabaseClient, now: number) {
  const { data } = await db.from('sessions').select('id, payment_state, payment_amount')
    .in('status', ['requested', 'scheduled']).is('payment_prestart_alerted_at', null)
    .in('payment_state', ['awaiting_price', 'link_sent', 'proof_submitted', 'rejected'])
    .gt('starts_at', new Date(now).toISOString()).lte('starts_at', new Date(now + 2 * 3600e3).toISOString()).limit(50)
  for (const s of data ?? []) {
    const { data: claimed } = await db.from('sessions').update({ payment_prestart_alerted_at: new Date(now).toISOString() }).eq('id', s.id).is('payment_prestart_alerted_at', null).select('id')
    if (!claimed?.length) continue
    const state = ({ awaiting_price: 'لسه ما اتحددش السعر / طريقة الدفع', link_sent: 'بعتنا بيانات الدفع والطالب ما دفعش', proof_submitted: 'الطالب رفع إيصال ومستني مراجعتك', rejected: 'الإيصال اترفض والطالب ما رفعش غيره' } as Record<string, string>)[s.payment_state]
    await notifyAdmin(db, await sessionCard(db, s.id, { icon: '💳', title: 'الحصة بعد أقل من ساعتين والدفع لسه ما خلصش', extra: [['الحالة', state], ['المبلغ', s.payment_amount ? `${s.payment_amount} EGP` : null], ['الحصة', 'ما اتلغتش تلقائي']], ask: 'كلّم الطالب أو أكّد الدفع' })).catch(() => {})
  }
}
