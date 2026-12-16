/* eslint-disable @typescript-eslint/no-explicit-any -- Zoom account settings vary by plan and API response */
import { requireAdminApproval } from './session-approval.ts'
// Personal Zoom links: the tutor and the student are registered on the meeting, each gets their own join link,
// and Zoom's participant events carry the registrant id — so we know who joined without guessing from names.
// Needs a licensed Zoom host. If registration fails, the meeting goes back to one shared link (no registration page).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

type Person = { id: string; full_name: string | null; email: string | null } | null
export type Links = { tutor: string | null; student: string | null }

const api = (token: string, path: string, method = 'GET', body?: unknown) =>
  fetch(`https://api.zoom.us/v2${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })

/** Lets viewers download a cloud recording from its share page. A failure never holds the link back. */
export async function allowRecordingDownload(token: string, meetingUuid: string, fetcher: typeof fetch = fetch) {
  // Zoom needs a UUID that starts with "/" or contains "//" encoded twice.
  const id = meetingUuid.startsWith('/') || meetingUuid.includes('//') ? encodeURIComponent(encodeURIComponent(meetingUuid)) : encodeURIComponent(meetingUuid)
  try {
    const r = await fetcher(`https://api.zoom.us/v2/meetings/${id}/recordings/settings`, {
      method: 'PATCH', signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ viewer_download: true }),
    })
    if (!r.ok) console.warn('[zoom] download setting', r.status, (await r.text()).slice(0, 160))
    return r.ok
  } catch (e) {
    console.warn('[zoom] download setting', String((e as Error).message ?? e).slice(0, 120))
    return false
  }
}

const status = (db: SupabaseClient, value: string) =>
  db.from('assistant_state').upsert({ key: 'zoom_personal_links', value: value.slice(0, 500), updated_at: new Date().toISOString() })

export async function personalLinks(db: SupabaseClient, token: string, meetingId: string, sessionId: string, part: number, generic: string | null, tutor: Person, student: Person): Promise<Links> {
  await requireAdminApproval(db, sessionId)
  const { data: have } = await db.from('session_meetings').select('tutor_join_url, student_join_url').eq('meeting_id', meetingId).maybeSingle()
  if (have?.tutor_join_url && have?.student_join_url) return { tutor: have.tutor_join_url, student: have.student_join_url }
  if (!tutor || !student) return { tutor: null, student: null }
  const on = await api(token, `/meetings/${meetingId}`, 'PATCH', { settings: NO_REGISTRANT_EMAILS })
  if (!on.ok) { await status(db, `unsupported ${on.status}: ${(await on.json().catch(() => ({}))).message ?? ''}`); return { tutor: null, student: null } }
  const register = async (p: NonNullable<Person>, role: 'tutor' | 'student') => {
    // First name only; never a real email (Zoom could write to it) and never our domain (a tutor could see it).
    const r = await api(token, `/meetings/${meetingId}/registrants`, 'POST', {
      email: registrantEmail(role, p.id), first_name: firstName(p.full_name, role), last_name: '.',
    })
    const d = await r.json().catch(() => ({}))
    if (!d.join_url) throw new Error(`registrant ${r.status}: ${d.message ?? ''}`)
    return { url: String(d.join_url), id: String(d.registrant_id ?? d.id) }
  }
  try {
    const [t, s] = [await register(tutor, 'tutor'), await register(student, 'student')]
    await db.from('session_meetings').upsert({ meeting_id: meetingId, session_id: sessionId, part, join_url: generic, tutor_join_url: t.url, student_join_url: s.url, tutor_registrant_id: t.id, student_registrant_id: s.id }, { onConflict: 'meeting_id' })
    await status(db, `ok ${new Date().toISOString()}`)
    return { tutor: t.url, student: s.url }
  } catch (e) {
    // Back to one shared link with no registration page.
    await api(token, `/meetings/${meetingId}`, 'PATCH', { settings: { approval_type: 2 } }).catch(() => {})
    await status(db, `failed: ${String((e as Error).message ?? e)}`)
    return { tutor: null, student: null }
  }
}

/** Registration on, every Zoom email to registrants off (confirmation, approval/cancel notices, reminders). */
export const NO_REGISTRANT_EMAILS = { approval_type: 0, registration_type: 1, registrants_confirmation_email: false, registrants_email_notification: false, close_registration: false }
/** A reserved, never-delivered address (RFC 2606): unique per person, reveals nothing. */
export const registrantEmail = (role: 'tutor' | 'student', id: string) => `${role}-${id.replace(/-/g, '').slice(0, 12)}@example.com`
export const firstName = (full: string | null, role: 'tutor' | 'student') =>
  (full ?? '').trim().split(/\s+/)[0]?.replace(/[^\p{L}\p{N}'-]/gu, '') || (role === 'tutor' ? 'Tutor' : 'Student')
/** The meeting title everyone sees: the subject only — no names, no academy. */
export const meetingTopic = (subject: string | null) => {
  const t = (subject ?? '').replace(/axiom\s*academy|axiom|أكسيوم|اكسيوم/gi, '').replace(/\s+/g, ' ').trim()
  return (t ? `${t} session` : 'Tutoring session').slice(0, 190)
}

/** The tutor's link. A shared link may be used as a fallback, but never the student's personal one (it would log them in as the student). */
export const tutorJoinUrl = (s: { tutor_join_url?: string | null; tutor_zoom_link?: string | null; zoom_link?: string | null } | null | undefined) =>
  s?.tutor_join_url ?? s?.tutor_zoom_link ?? (s?.zoom_link && !/[?&]tk=/.test(s.zoom_link) ? s.zoom_link : null)

/** Template button suffix for https://zoom.us/j/{{1}} — personal links (/w/ID?tk=…) keep their token. */
export const zoomButton = (link: string | null) => link?.match(/zoom\.us\/[jw]\/([^#\s]+)/)?.[1] ?? null

/** Is the meeting still open in Zoom? */
export async function meetingLive(token: string, meetingId: string) {
  const r = await api(token, `/meetings/${meetingId}`)
  if (!r.ok) return false
  return (await r.json().catch(() => ({}))).status === 'started'
}

export async function endMeeting(token: string, meetingId: string) {
  const r = await api(token, `/meetings/${meetingId}/status`, 'PUT', { action: 'end' })
  return r.ok || r.status === 204
}

/** What a tutor needs when joining as a normal participant (no host present), from the account's settings. */
export function participantReadiness(u: any, st: any) {
  const m = st?.in_meeting ?? {}, rec = st?.recording ?? {}, sch = st?.schedule_meeting ?? {}
  const problems: string[] = []
  if (u?.type !== undefined && u.type < 2) problems.push('Zoom user is Basic (free): no cloud recording, registration or long meetings')
  if (m.screen_sharing === false) problems.push('Screen sharing is turned off')
  if (m.who_can_share_screen && m.who_can_share_screen !== 'all') problems.push('Only the host can share the screen — set "Who can share" to All participants')
  if (m.annotation === false) problems.push('Annotation is turned off')
  if (m.waiting_room === true) problems.push('Waiting room is on by default (each meeting turns it off, unless the account locks it)')
  if (sch.join_before_host === false) problems.push('Join before host is off by default (each meeting turns it on, unless the account locks it)')
  if (rec.cloud_recording === false) problems.push('Cloud recording is turned off')
  return problems
}

/** Once a day: the Zoom plan and the settings tutors rely on; one admin alert if something would block a session. */
export async function zoomPlanCheck(db: SupabaseClient, token: () => Promise<string>, notify?: (t: string) => Promise<unknown>) {
  const day = new Date().toISOString().slice(0, 10)
  const { data } = await db.from('assistant_state').select('value').eq('key', 'zoom_plan').maybeSingle()
  if (data?.value?.startsWith(day)) return
  try {
    const r = await api(await token(), '/users/me')
    const u = await r.json()
    if (!u.type) {
      await db.from('assistant_state').upsert({ key: 'zoom_plan', value: `${day} unknown: ${r.status} ${u.code ?? ''} ${u.message ?? ''}`.slice(0, 400), updated_at: new Date().toISOString() })
      return
    }
    const st = await (await api(await token(), '/users/me/settings')).json().catch(() => ({}))
    const problems = participantReadiness(u, st)
    await db.from('assistant_state').upsert({ key: 'zoom_plan', updated_at: new Date().toISOString(),
      value: `${day} type=${u.type} share=${st?.in_meeting?.who_can_share_screen ?? '?'} annotation=${st?.in_meeting?.annotation ?? '?'} waiting_room=${st?.in_meeting?.waiting_room ?? '?'} cloud=${st?.recording?.cloud_recording ?? '?'}${problems.length ? ` PROBLEMS: ${problems.join('; ')}` : ' ok'}`.slice(0, 600) })
    if (problems.length && notify) await notify(`⚠️ Zoom settings that would affect tutors' sessions:\n• ${problems.join('\n• ')}\nChange them in Zoom → Settings (web).`)
  } catch (e) { await db.from('assistant_state').upsert({ key: 'zoom_plan', value: `${day} check failed: ${String(e)}`.slice(0, 300), updated_at: new Date().toISOString() }) }
}
