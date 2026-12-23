// Automatic substitute tutors (migration 125).
// When the tutor of a confirmed class cancels (dashboard) or is removed from the platform, the class is offered
// to up to 6 other tutors who teach the same course and are free at that time; the first to accept takes it
// (emergencyReassignTutor: same time, same Zoom meeting for the student, new personal link for the tutor).
// No taker by the deadline → the class is cancelled with reason "tutor": the student gets a credit (if paid)
// and an apology through handleCancellations. The admin is told at each step but does not have to act.
// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from './relay.ts'
import { sendSessionUpdate } from './session-messaging.ts'
import { sessionCard } from './admin-card.ts'
import { availabilityStatus, type TutorAvailability } from './tutor-view.ts'
import { extBusy, hasExtOverlap } from './ext-feed.ts'

const MIN = 60_000
const MAX_OFFERS = 6
const SEARCH_MIN = 60          // longest search
const CUTOFF_MIN = 20          // stop searching this long before the start
const DASHBOARD = 'https://axiomacademyeg.com/tutor'

export type SubReason = 'tutor_cancelled' | 'tutor_removed'
type Tutor = { id: string; full_name: string | null; phone: string | null; timezone: string | null }

/** "Thermo", "THERMO" and "Thermodynamics" match; "Physics" and "Chemistry" don't. */
export const courseKey = (t: string | null | undefined) => (t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') || null
export function coursesMatch(a: string | null | undefined, b: string | null | undefined) {
  const x = courseKey(a), y = courseKey(b)
  if (!x || !y) return false
  return x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)))
}

const when = (iso: string, tz: string | null | undefined) =>
  new Intl.DateTimeFormat('ar-EG', { timeZone: tz || 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
const flat = (t: string) => t.replace(/\s*\n+\s*/g, ' · ')
const code = (s: any) => (s.ref ? `S-${s.ref}` : 'S-?')

async function courseOf(db: SupabaseClient, subjectId: string | null) {
  if (!subjectId) return { label: null as string | null, title: 'الحصة' }
  const { data } = await db.from('subjects').select('title, course_code').eq('id', subjectId).maybeSingle()
  return { label: (data?.course_code || data?.title || null) as string | null, title: (data?.title || data?.course_code || 'الحصة') as string }
}

/** Tutors who teach this course, are free then, and are not excluded (a test class only goes to the test tutor, a real one never does). Best first: free by their hours, taught this student, least busy that day. */
export async function candidateTutors(db: SupabaseClient, s: any, exclude: string[], limit = MAX_OFFERS): Promise<Tutor[]> {
  const { label } = await courseOf(db, s.subject_id)
  if (!label) return []
  const { data: profiles } = await db.from('tutor_profile').select('tutor_id, courses, is_test').eq('accepts_substitutes', true)
  const ids = (profiles ?? [])
    .filter((p: any) => Boolean(s.is_test) === Boolean(p.is_test) && !exclude.includes(p.tutor_id) && (p.courses ?? []).some((c: string) => coursesMatch(c, label)))
    .map((p: any) => p.tutor_id as string)
  if (!ids.length) return []
  const start = new Date(s.starts_at).getTime(), end = start + (s.duration ?? 60) * MIN
  const [{ data: tutors }, { data: avail }, { data: busy }, { data: taught }] = await Promise.all([
    db.from('profiles').select('id, full_name, phone, timezone, role').in('id', ids),
    db.from('tutor_availability').select('tutor_id, timezone, weekly, days_off').in('tutor_id', ids),
    db.from('sessions').select('tutor_id, starts_at, duration').in('tutor_id', ids).eq('status', 'scheduled')
      .gte('starts_at', new Date(start - 24 * 60 * MIN).toISOString()).lte('starts_at', new Date(start + 24 * 60 * MIN).toISOString()),
    db.from('sessions').select('tutor_id').in('tutor_id', ids).eq('student_id', s.student_id).eq('status', 'completed'),
  ])
  const extMap = !s.is_test && (tutors ?? []).length
    ? await extBusy((tutors ?? []).map((t: any) => t.phone), new Date(start).toISOString(), new Date(end).toISOString())
    : {}
  const sameDay = (t: string) => (busy ?? []).filter((b: any) => b.tutor_id === t).length
  const clash = (t: any) =>
    (busy ?? []).some((b: any) => b.tutor_id === t.id && Date.parse(b.starts_at) < end && Date.parse(b.starts_at) + (b.duration ?? 60) * MIN > start) ||
    hasExtOverlap(extMap, t.phone, start, s.duration ?? 60)
  const knows = new Set((taught ?? []).map((x: any) => x.tutor_id))
  const ranked = (tutors ?? [])
    .filter((t: any) => t.role === 'tutor' && waNumber(t.phone) && !clash(t))
    .map((t: any) => {
      const a = (avail ?? []).find((x: any) => x.tutor_id === t.id) as TutorAvailability | undefined
      return { t, hint: availabilityStatus(a, new Date(start).toISOString(), s.duration ?? 60) }
    })
    .filter((x) => x.hint !== 'busy')
    .sort((a, b) => (a.hint === 'free' ? 0 : 1) - (b.hint === 'free' ? 0 : 1) || (knows.has(a.t.id) ? 0 : 1) - (knows.has(b.t.id) ? 0 : 1) || sameDay(a.t.id) - sameDay(b.t.id))
  return ranked.slice(0, limit).map((x) => ({ id: x.t.id, full_name: x.t.full_name, phone: x.t.phone, timezone: x.t.timezone }))
}

async function offer(db: SupabaseClient, s: any, t: Tutor, title: string, deadline: number) {
  const to = waNumber(t.phone)
  if (!to) return
  const left = Math.max(5, Math.round((deadline - Date.now()) / MIN))
  const body = `🚨 حصة بديلة عاجلة (${code(s)})\n${title} · ${when(s.starts_at, t.timezone)} · ${s.duration ?? 60} دقيقة\nالمدرّس الأساسي اعتذر. أول مدرّس يقبل ياخد الحصة (العرض متاح ${left} دقيقة).`
  const { askChoices } = await import('./session-buttons.ts')
  const r = await askChoices(db, { to, party: 'tutor', kind: 'sub_offer', body, sessionId: s.id, ref: { tutor_id: t.id }, expiresMin: left }).catch(() => ({ id: null }))
  if (!r.id) {
    const msg = `${body}\nاقبلها من صفحتك: ${DASHBOARD}`
    await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, flat(msg)] }]).catch((e) => console.error('[sub] offer', e))
  }
}

/** Start looking for a substitute. Too close to the start → cancel now (credit + apology). */
export async function startSubstitute(db: SupabaseClient, sessionId: string, reason: SubReason, note: string | null = null, now = Date.now()) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  if (!s || s.status !== 'scheduled' || s.admin_approval_status !== 'APPROVED' || s.finished_at) return { ok: false, error: 'not_confirmed' }
  if (s.sub_state === 'searching') return { ok: true, already: true }
  const start = Date.parse(s.starts_at)
  const oldTutor = s.tutor_id ?? s.sub_old_tutor ?? null
  const { title } = await courseOf(db, s.subject_id)
  if (start - now < CUTOFF_MIN * MIN) {
    await db.from('sessions').update({ sub_state: 'failed', sub_reason: reason, sub_note: note, sub_old_tutor: oldTutor, sub_started_at: new Date(now).toISOString() }).eq('id', s.id)
    await cancelForTutor(db, s.id)
    return { ok: true, cancelled: true }
  }
  const deadline = Math.min(now + SEARCH_MIN * MIN, start - CUTOFF_MIN * MIN)
  const cands = await candidateTutors(db, s, [oldTutor].filter(Boolean) as string[])
  const { data: started } = await db.from('sessions').update({
    sub_state: 'searching', sub_reason: reason, sub_note: note, sub_started_at: new Date(now).toISOString(), sub_deadline: new Date(deadline).toISOString(),
    sub_candidates: cands.map((t) => t.id), sub_declined: [], sub_old_tutor: oldTutor,
  }).eq('id', s.id).or('sub_state.is.null,sub_state.neq.searching').select('id')
  if (!started?.length) return { ok: true, already: true }
  for (const t of cands) await offer(db, s, t, title, deadline)
  const why = reason === 'tutor_removed' ? 'المدرّس اتشال من المنصة' : `المدرّس اعتذر${note ? `: "${note.slice(0, 160)}"` : ''}`
  await notifyAdmin(db, await sessionCard(db, s.id, {
    icon: '🔁', title: cands.length ? 'بندوّر على مدرّس بديل تلقائي' : 'مفيش مدرّس بديل مناسب',
    extra: [['السبب', why], ['اتعرضت على', cands.length ? `${cands.length} مدرّس` : 'محدش (مفيش مدرّس متسجل للمادة دي وفاضي)'], ['لو محدش قبل', `الحصة هتتلغي ${when(new Date(deadline).toISOString(), 'Africa/Cairo')} والطالب ياخد رصيد`]],
    ask: cands.length ? null : 'تقدر تختار بديل بنفسك من صفحة الحصة قبل الميعاد ده',
  })).catch(() => {})
  return { ok: true, offered: cands.length }
}

async function systemAdmin(db: SupabaseClient) {
  const { data } = await db.from('profiles').select('id').eq('role', 'admin').order('created_at', { ascending: true }).limit(1).maybeSingle()
  return data?.id as string | undefined
}

/** A tutor accepted. First one wins. */
export async function acceptSubstitute(db: SupabaseClient, sessionId: string, tutorId: string) {
  const { data: won } = await db.rpc('claim_substitute', { p_session: sessionId, p_tutor: tutorId })
  if (won !== true) return { ok: false, error: 'taken' }
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  const { emergencyReassignTutor } = await import('./sessions.ts')
  const r = await emergencyReassignTutor(db, sessionId, tutorId, await systemAdmin(db))
  if (!r.ok) {
    await db.from('sessions').update({ sub_state: 'searching', sub_declined: [...(s?.sub_declined ?? []), tutorId] }).eq('id', sessionId)
    await notifyAdmin(db, await sessionCard(db, sessionId, { icon: '⚠️', title: 'مدرّس بديل قبل بس التحويل فشل', extra: [['الخطأ', String(r.error)]], ask: 'لسه بندوّر على غيره' })).catch(() => {})
    return { ok: false, error: String(r.error) }
  }
  const { title } = await courseOf(db, s.subject_id)
  const ids = [...new Set([...(s.sub_candidates ?? []), s.sub_old_tutor].filter(Boolean))] as string[]
  const { data: people } = await db.from('profiles').select('id, phone, timezone').in('id', [...ids, s.student_id])
  const person = (id: string) => (people ?? []).find((p: any) => p.id === id)
  const me = person(tutorId)
  const meTo = waNumber(me?.phone)
  if (meTo && !s.is_test) {
    const msg = `✅ حصة ${title} (${code(s)}) بقت معاك: ${when(s.starts_at, me?.timezone)}، ${s.duration ?? 60} دقيقة. الماتيريال على صفحتك (${DASHBOARD})، ورابط Zoom هيوصلك قبلها بـ5 دقايق.`
    await sendSessionUpdate(db, meTo, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch(() => {})
  }
  for (const id of (s.sub_candidates ?? []) as string[]) {
    if (id === tutorId || (s.sub_declined ?? []).includes(id)) continue
    const to = waNumber(person(id)?.phone)
    if (to && !s.is_test) await sendSessionUpdate(db, to, 'tutor', `👍 الحصة البديلة (${code(s)}) اتاخدت. شكرًا!`, [{ name: 'session_live_update', params: [title, `الحصة البديلة (${code(s)}) اتاخدت. شكرًا!`] }]).catch(() => {})
  }
  const st = person(s.student_id)
  const stTo = waNumber(st?.phone)
  if (stTo && !s.is_test) {
    const msg = `ℹ️ حصة ${title} (${when(s.starts_at, s.student_timezone ?? st?.timezone)}) في ميعادها زي ما هي، بس مع مدرّس تاني لأن المدرّس الأساسي اعتذر. رابط Zoom هو نفسه وهيوصلك قبلها بـ5 دقايق.`
    await sendSessionUpdate(db, stTo, 'student', msg, [{ name: 'session_live_update', params: [title, flat(msg)] }]).catch(() => {})
  }
  await tellOldTutor(db, s, true)
  await notifyAdmin(db, await sessionCard(db, sessionId, { icon: '✅', title: 'لقينا مدرّس بديل تلقائي', extra: [['المدرّس الجديد', 'قبل الحصة من العرض العاجل']] })).catch(() => {})
  return { ok: true }
}

/** A tutor said no. Everyone offered said no → offer the next ones. */
export async function declineSubstitute(db: SupabaseClient, sessionId: string, tutorId: string) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  if (!s || s.sub_state !== 'searching' || !(s.sub_candidates ?? []).includes(tutorId)) return { ok: false }
  const declined = [...new Set([...(s.sub_declined ?? []), tutorId])]
  await db.from('sessions').update({ sub_declined: declined }).eq('id', sessionId).eq('sub_state', 'searching')
  const open = (s.sub_candidates as string[]).filter((id) => !declined.includes(id))
  if (!open.length && Date.parse(s.sub_deadline) - Date.now() > 10 * MIN) {
    const more = await candidateTutors(db, s, [...s.sub_candidates, s.sub_old_tutor].filter(Boolean))
    if (more.length) {
      await db.from('sessions').update({ sub_candidates: [...s.sub_candidates, ...more.map((t) => t.id)] }).eq('id', sessionId).eq('sub_state', 'searching')
      const { title } = await courseOf(db, s.subject_id)
      for (const t of more) await offer(db, s, t, title, Date.parse(s.sub_deadline))
    }
  }
  return { ok: true }
}

/** The tutor who dropped out hears how it ended (a removed tutor has no account left to tell). */
async function tellOldTutor(db: SupabaseClient, s: any, found: boolean) {
  if (s.is_test || s.sub_reason === 'tutor_removed' || !s.sub_old_tutor) return
  const { data: p } = await db.from('profiles').select('phone').eq('id', s.sub_old_tutor).maybeSingle()
  const to = waNumber(p?.phone)
  if (!to) return
  const { title } = await courseOf(db, s.subject_id)
  const msg = found ? `👍 لقينا مدرّس بديل لحصة ${title} (${code(s)}). مش مطلوب منك حاجة، والحصة اتشالت من جدولك.`
    : `ℹ️ ما لقيناش مدرّس بديل لحصة ${title} (${code(s)})، فالحصة اتلغت والطالب اتبلغ. مش مطلوب منك حاجة.`
  await sendSessionUpdate(db, to, 'tutor', msg, [{ name: 'session_live_update', params: [title, msg] }]).catch(() => {})
}

async function cancelForTutor(db: SupabaseClient, sessionId: string) {
  const { data } = await db.from('sessions').update({ status: 'cancelled', cancel_reason: 'tutor', lifecycle_state: 'CANCELLED' }).eq('id', sessionId).eq('status', 'scheduled').select('*')
  if (data?.[0]) await tellOldTutor(db, data[0], false)
}

/** Every minute: searches that ran out of time end in a cancellation with a credit. */
export async function substituteTick(db: SupabaseClient, now = Date.now()) {
  const { data } = await db.from('sessions').select('id').eq('sub_state', 'searching').lte('sub_deadline', new Date(now).toISOString()).limit(20)
  for (const s of data ?? []) {
    const { data: done } = await db.from('sessions').update({ sub_state: 'failed' }).eq('id', s.id).eq('sub_state', 'searching').select('id')
    if (done?.length) await cancelForTutor(db, s.id)
  }
  return (data ?? []).length
}

/** Open substitute offers for one tutor (dashboard). */
export async function openOffersFor(db: SupabaseClient, tutorId: string) {
  const { data } = await db.from('sessions').select('id, ref, starts_at, duration, subject_id, sub_deadline, sub_declined').eq('sub_state', 'searching').contains('sub_candidates', [tutorId])
  const out = []
  for (const s of data ?? []) {
    if ((s.sub_declined ?? []).includes(tutorId)) continue
    out.push({ id: s.id, code: code(s), starts_at: s.starts_at, duration: s.duration, title: (await courseOf(db, s.subject_id)).title, deadline: s.sub_deadline })
  }
  return out
}

const AUTO_ROUNDS = 2                 // automatic re-offers before the admin has to pick
const AUTO_MIN_LEAD_MIN = 3 * 60      // time still needed for agreeing, approval and payment

/** Scenario 9: an offer expired with no answer → offer the request to the next matching free tutors who were never offered it. */
export async function widenExpiredOffer(db: SupabaseClient, sessionId: string, now = Date.now()) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  if (!s || s.lifecycle_state !== 'OFFER_EXPIRED' || !['requested', 'scheduled'].includes(s.status) || s.admin_approval_status === 'APPROVED') return { ok: false as const, why: 'not_expired' }
  const rounds = Number(s.auto_offer_rounds ?? 0)
  if (rounds >= AUTO_ROUNDS) return { ok: false as const, why: 'rounds_used', rounds }
  if (new Date(s.starts_at).getTime() - now < AUTO_MIN_LEAD_MIN * MIN) return { ok: false as const, why: 'too_close', rounds }
  const exclude = [...new Set([...(s.offered_tutor_ids ?? []), ...(s.candidate_tutor_ids ?? []), s.tutor_id].filter(Boolean))] as string[]
  const cands = await candidateTutors(db, s, exclude)
  if (!cands.length) return { ok: false as const, why: 'nobody', rounds }
  const { data: claimed } = await db.from('sessions').update({ auto_offer_rounds: rounds + 1 }).eq('id', sessionId).eq('auto_offer_rounds', rounds).eq('lifecycle_state', 'OFFER_EXPIRED').select('id')
  if (!claimed?.length) return { ok: false as const, why: 'raced', rounds }
  const { assignSessionTutor } = await import('./sessions.ts')
  const r = await assignSessionTutor(db, sessionId, { tutorIds: cands.map((t) => t.id), nowMs: now })
  if (!r.ok) {
    await db.from('sessions').update({ auto_offer_rounds: rounds }).eq('id', sessionId).eq('auto_offer_rounds', rounds + 1)
    return { ok: false as const, why: String((r as any).error ?? 'assign_failed'), rounds }
  }
  return { ok: true as const, round: rounds + 1, of: AUTO_ROUNDS, offered: cands.map((t) => t.full_name ?? '—') }
}

/** Scenarios 10/11: the tutor stopped answering about the time → hand the request to other matching free tutors (the current one is left out). */
export async function reofferStalled(db: SupabaseClient, sessionId: string, now = Date.now()) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  if (!s || !['requested', 'scheduled'].includes(s.status) || s.admin_approval_status === 'APPROVED' || s.is_test) return { ok: false as const, why: 'not_open' }
  if (new Date(s.starts_at).getTime() - now < AUTO_MIN_LEAD_MIN * MIN) return { ok: false as const, why: 'too_close' }
  const exclude = [...new Set([...(s.offered_tutor_ids ?? []), ...(s.candidate_tutor_ids ?? []), s.tutor_id].filter(Boolean))] as string[]
  const cands = await candidateTutors(db, s, exclude)
  if (!cands.length) return { ok: false as const, why: 'nobody' }
  const { assignSessionTutor } = await import('./sessions.ts')
  const r = await assignSessionTutor(db, sessionId, { tutorIds: cands.map((t) => t.id), nowMs: now })
  if (!r.ok) return { ok: false as const, why: String((r as any).error ?? 'assign_failed') }
  return { ok: true as const, offered: cands.map((t) => t.full_name ?? '—'), oldTutor: s.tutor_id as string | null }
}

/** Scenario 2: a booking under 3 h away is offered right away to the matching free tutors (first to accept takes it). */
export const URGENT_OFFER_MIN_LEAD = 45
export async function autoOfferUrgent(db: SupabaseClient, sessionId: string, now = Date.now()) {
  const { data: s } = await db.from('sessions').select('*').eq('id', sessionId).maybeSingle()
  if (!s || s.status !== 'requested' || s.tutor_id || s.is_test) return { ok: false as const, why: 'not_open' }
  if (new Date(s.starts_at).getTime() - now < URGENT_OFFER_MIN_LEAD * MIN) return { ok: false as const, why: 'too_close' }
  const cands = await candidateTutors(db, s, [])
  if (!cands.length) return { ok: false as const, why: 'nobody' }
  const { assignSessionTutor } = await import('./sessions.ts')
  const r = await assignSessionTutor(db, sessionId, { tutorIds: cands.map((t) => t.id), nowMs: now })
  if (!r.ok) return { ok: false as const, why: String((r as any).error ?? 'assign_failed') }
  return { ok: true as const, offered: cands.map((t) => t.full_name ?? '—') }
}
