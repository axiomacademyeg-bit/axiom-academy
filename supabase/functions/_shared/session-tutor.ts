import { offerTutorChoices } from './buttons.ts'
import { tutorLanguage } from './tutor-time-picker.ts'
import { registerSent } from './whatsapp-delivery.ts'
import { tutorLink } from './tutor-access.ts'
import { pushUser } from './push.ts'
import { computeOfferSla, logSessionAudit } from './session-sla.ts'
// Operational tutor brief delivery. Independent of the conversational AI pause.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { env, hardFilter, oneLine, waPost } from './relay.ts'
const neutral = (text: string | null | undefined, fallback: string) => hardFilter(String(text ?? '')).text.trim() || fallback
export type TutorNotificationResult = { ok: boolean; error?: string; detail?: string; folder?: string; files?: number; message_id?: string; already_sent?: boolean; fallback_text?: string }
async function driveToken() {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('GOOGLE_DRIVE_CLIENT_ID'), client_secret: env('GOOGLE_DRIVE_CLIENT_SECRET'), refresh_token: env('GOOGLE_DRIVE_REFRESH_TOKEN'), grant_type: 'refresh_token' }),
  })
  const d = await r.json()
  if (!d.access_token) throw new Error(`drive_auth: ${d.error ?? r.status}`)
  return d.access_token as string
}

async function drive(token: string, path: string, init: RequestInit = {}) {
  const r = await fetch(`https://www.googleapis.com/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } })
  if (!r.ok) throw new Error(`drive ${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`)
  return r.status === 204 ? null : r.json()
}

function when(iso: string, tz: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

export async function notifySessionTutor(db: SupabaseClient, session_id: string, tutor_id: string, lang?: 'ar' | 'en'): Promise<TutorNotificationResult> {
  const { data: s } = await db.from('sessions').select('*').eq('id', session_id).maybeSingle()
  const { data: tutor } = await db.from('profiles').select('id, full_name, phone, timezone, role').eq('id', tutor_id).maybeSingle()
  if (!s || !tutor) return { ok: false, error: 'not_found' }
  if (!tutor.phone) return { ok: false, error: 'tutor_no_phone' }
  lang = lang ?? await tutorLanguage(db, String(tutor.phone).replace(/\D/g, ''))
  const [{ data: student, error: studentError }, { data: subject, error: subjectError }, { data: own, error: ownError }, { data: links, error: linksError }] = await Promise.all([
    db.from('profiles').select('full_name').eq('id', s.student_id).maybeSingle(),
    s.subject_id ? db.from('subjects').select('title, course_code').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    db.from('files').select('id, original_name, storage_path, mime_type').eq('session_id', session_id),
    db.from('session_files').select('file_id').eq('session_id', session_id),
  ])
  if (studentError || subjectError || ownError || linksError) return { ok: false, error: 'brief_lookup_failed' }
  if (!['tutor', 'admin'].includes(tutor.role)) return { ok: false, error: 'invalid_tutor' }
  const reusedIds = (links ?? []).map((l) => l.file_id)
  const { data: reused, error: reusedError } = reusedIds.length ? await db.from('files').select('id, original_name, storage_path, mime_type').in('id', reusedIds) : { data: [], error: null }
  if (reusedError) return { ok: false, error: 'brief_lookup_failed' }
  const files = [...new Map([...(own ?? []), ...(reused ?? [])].map(file => [file.id, file])).values()]
  if (Date.parse(s.starts_at) + s.duration * 60000 < Date.now()) return { ok: false, error: 'session_ended' }

  const studentFirst = neutral((student?.full_name ?? '').split(' ')[0], 'Student')
  const tz = tutor.timezone || 'Africa/Cairo'
  const subjectLabel = neutral(`${subject?.title ?? 'Session'}${subject?.course_code ? ` (${subject.course_code})` : ''}`, 'Session')
  const sla = computeOfferSla(s.starts_at, Date.now(), s.offer_sla_label ?? null, tz)
  const offerExpiresAt: string = s.offer_expires_at || sla.expiresAt
  const deadlineLabel = `${when(offerExpiresAt, tz, lang)} (${tz})`
  const expiresMin = Math.max(1, Math.round((Date.parse(offerExpiresAt) - Date.now()) / 60000))

  if (s.is_test) {
    const note = neutral(s.request_note, '—').replace(/\s+/g, ' ').slice(0, 300)
    const simFolder = 'https://drive.google.com/drive/folders/sandbox-materials'
    const simMsg = lang === 'ar'
      ? `طلب جلسة\nالطالب: ${studentFirst}\nالمادة: ${subjectLabel}\nالموعد: ${when(s.starts_at, tz, lang)} (${tz})\nالمدة: ${s.duration} دقيقة\nالمطلوب: ${note}\nالماتريال (${files.length}): ${simFolder}\n⏳ مهلة الرد حتى: ${deadlineLabel}\nهل يناسبك؟ رد على هذه الرسالة بنعم أو بموعد بديل واضح.`
      : `Session request\nStudent: ${studentFirst}\nSubject: ${subjectLabel}\nWhen: ${when(s.starts_at, tz, lang)} (${tz})\nDuration: ${s.duration} min\nBrief: ${note}\nMaterials (${files.length}): ${simFolder}\n⏳ Respond by: ${deadlineLabel}\nDoes this time work? Reply to this message with Yes or suggest another date and time.`
    const simId = `sim-tutor-offer-${tutor_id.slice(0, 8)}-${Date.now()}`
    await logSessionAudit(db, {
      session_id,
      event: 'SIMULATOR_MESSAGE',
      to_state: s.lifecycle_state ?? 'TUTOR_OFFERED',
      actor_id: tutor_id,
      detail: { party: 'tutor', tutor_id, tutor_name: tutor.full_name, body: simMsg, buttons: ['Accept Slot', 'Suggest Another Time'], offer_expires_at: offerExpiresAt },
    })
    return { ok: true, folder: simFolder, files: files.length, message_id: simId }
  }


  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ starts_at: s.starts_at, duration: s.duration, note: s.request_note, subject: subjectLabel, student: studentFirst, files: files.map(f => [f.id, f.storage_path]).sort() })))
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  let { data: claim, error: claimError } = await db.from('session_tutor_notifications').insert({ session_id, tutor_id, fingerprint }).select('*').single()
  if (claimError?.code === '23505') {
    const existing = await db.from('session_tutor_notifications').select('*').eq('session_id', session_id).eq('tutor_id', tutor_id).eq('fingerprint', fingerprint).maybeSingle()
    if (existing.error || !existing.data) return { ok: false, error: 'notification_lookup_failed' }
    if (existing.data.status === 'sent') return { ok: true, already_sent: true, folder: existing.data.folder_url, files: existing.data.files_count, message_id: existing.data.wa_message_id }
    if (existing.data.status !== 'failed') return { ok: false, error: existing.data.status === 'uncertain' ? 'delivery_uncertain' : 'notification_in_progress', folder: existing.data.folder_url ?? undefined }
    const retry = await db.from('session_tutor_notifications').update({ status: 'processing', error: null, updated_at: new Date().toISOString() }).eq('id', existing.data.id).eq('status', 'failed').select('*').maybeSingle()
    if (retry.error || !retry.data) return { ok: false, error: 'notification_in_progress' }
    claim = retry.data; claimError = null
  }
  if (claimError || !claim) return { ok: false, error: 'notification_claim_failed' }
  const updateClaim = async (fields: Record<string, unknown>) => {
    const { error } = await db.from('session_tutor_notifications').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', claim.id)
    if (error) throw new Error('notification_status_failed')
  }
  let sending = false
  try {
  const token = await driveToken()
  let folderId = '', folderUrl = '', copied = 0
  if (claim.folder_ready && claim.folder_url) {
    const existingId = String(claim.folder_url).match(/\/folders\/([^/?]+)/)?.[1]
    if (existingId) {
      try {
        const existingFolder = await drive(token, `drive/v3/files/${existingId}?fields=id`)
        if (existingFolder?.id) { folderId = existingId; folderUrl = claim.folder_url; copied = claim.files_count }
      } catch (error) { if (!String(error).includes(': 404')) throw error }
    }
  }
  if (!folderId) {
  // 1) Drive folder with the files, shared view-only by link.
  const folder = await drive(token, 'drive/v3/files?fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `${subjectLabel} · ${studentFirst} · ${when(s.starts_at, tz, 'en')}`, mimeType: 'application/vnd.google-apps.folder' }),
  })
  if (!folder?.id) throw new Error('drive_folder_failed')
  folderId = folder.id as string
  folderUrl = `https://drive.google.com/drive/folders/${folderId}`
  const tracked = await db.from('tutor_drive_folders').insert({ session_id, tutor_id, folder_id: folderId }).select('id').single()
  if (tracked.error || !tracked.data) throw new Error('folder_tracking_failed')
  await updateClaim({ folder_url: folderUrl })
  copied = 0
  for (const f of files) {
    if (f.storage_path.startsWith('drive:')) {                // already in Drive: copy server-side, no re-upload
      await drive(token, `drive/v3/files/${f.storage_path.slice(6)}/copy?fields=id`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: neutral(f.original_name, 'Material'), parents: [folderId] }),
      })
      copied++
      continue
    }
    const { data: blob } = await db.storage.from('student-materials').download(f.storage_path)
    if (!blob) throw new Error('material_download_failed')
    const boundary = 'pa' + crypto.randomUUID()
    const meta = JSON.stringify({ name: neutral(f.original_name, 'Material'), parents: [folderId] })
    const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${f.mime_type}\r\n\r\n`)
    const tail = new TextEncoder().encode(`\r\n--${boundary}--`)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const payload = new Uint8Array(head.length + bytes.length + tail.length)
    payload.set(head); payload.set(bytes, head.length); payload.set(tail, head.length + bytes.length)
    await drive(token, 'upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: payload })
    copied++
  }
  await drive(token, `drive/v3/files/${folderId}/permissions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone' }),
  })


  }
  await updateClaim({ folder_url: folderUrl, files_count: copied, folder_ready: true })
  const note = neutral(s.request_note, '—').replace(/\s+/g, ' ').slice(0, 300)
  const dashboard = await tutorLink(db, tutor_id)
  const message = lang === 'ar'
    ? `طلب جلسة\nالطالب: ${studentFirst}\nالمادة: ${subjectLabel}\nالموعد: ${when(s.starts_at, tz, lang)} (${tz})\nالمدة: ${s.duration} دقيقة\nالمطلوب: ${note}\nالماتريال (${copied}): ${folderUrl}\nوافق أو غيّر الميعاد من الداشبورد: ${dashboard}\n⏳ مهلة الرد حتى: ${deadlineLabel}\nهل يناسبك؟ رد على هذه الرسالة بنعم أو بموعد بديل واضح.`
    : `Session request\nStudent: ${studentFirst}\nSubject: ${subjectLabel}\nWhen: ${when(s.starts_at, tz, lang)} (${tz})\nDuration: ${s.duration} min\nBrief: ${note}\nMaterials (${copied}): ${folderUrl}\nAccept or change the time on your dashboard: ${dashboard}\n⏳ Respond by: ${deadlineLabel}\nDoes this time work? Reply to this message with Yes or suggest another date and time.`
  const to = tutor.phone.replace(/\D/g, '')
  await pushUser(db, tutor_id, { url: '/tutor', en: { title: 'New session request', body: `${subjectLabel} · ${when(s.starts_at, tz, 'en')}` }, ar: { title: 'طلب حصة جديد', body: `${subjectLabel} · ${when(s.starts_at, tz, 'ar')}` } })
  // A failed/uncertain network attempt is never silently repeated through another route.
  sending = true
  // Inside the window: Accept / Suggest another time buttons (falling back to this same wording as text).
  // Outside it: the quick-reply template (Accept / Suggest another time); the old URL-button template only if that isn't approved yet.
  const { data: thread } = await db.from('session_coordination').select('revision').eq('session_id', session_id).maybeSingle()
  const offer = await (await import('./session-buttons.ts')).askChoices(db, { to, party: 'tutor', kind: 'offer_tutor', body: message.slice(0, 1000), fallbackText: message.slice(0, 4000),
    sessionId: session_id, ref: { revision: thread?.revision ?? 1, offer_expires_at: offerExpiresAt, lang }, expiresMin, lang, choices: offerTutorChoices(lang), template: 'tutor_new_session_v2_btn',
    templateFallbacks: [{ name: 'tutor_new_session_btn', choices: offerTutorChoices(lang).slice(0, 2) }],
    templateParams: [neutral((tutor.full_name ?? '').split(' ')[0], 'Tutor'), subjectLabel, studentFirst, `${when(s.starts_at, tz, lang)} (${tz})`, String(s.duration), note, String(copied), `${folderUrl} · Dashboard: ${dashboard}`] })
  const result = offer.id ? offer
    : !offer.error || !offer.via?.startsWith('template_') ? offer
    : await waPost({ to, type: 'template', template: { name: 'tutor_new_session', language: { code: lang }, components: [
      { type: 'body', parameters: [neutral((tutor.full_name ?? '').split(' ')[0], 'Tutor'), subjectLabel, studentFirst, when(s.starts_at, tz, lang), String(s.duration), note, String(copied)].map(text => ({ type: 'text', text: oneLine(text, 900) || '—' })) },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: folderId }] },
    ] } })
  if (!result.id) {
    await updateClaim({ status: result.error ? 'failed' : 'uncertain', error: result.error ?? 'whatsapp_response_uncertain' })
    return { ok: false, error: result.error ? 'whatsapp' : 'delivery_uncertain', detail: result.error, folder: folderUrl, files: copied, ...(result.error ? { fallback_text: message } : {}) }
  }
  if (!offer.id) await registerSent(db, result.id, 'operational', to, 'Tutor first offer (legacy template)').catch((e) => console.error('[tutor] delivery registration', e))
  await updateClaim({ status: 'sent', wa_message_id: result.id, error: null })
  await db.from('tutor_drive_folders').update({ wa_message_id: result.id }).eq('folder_id', folderId)
  return { ok: true, folder: folderUrl, files: copied, message_id: result.id }
  } catch (error) {
    const detail = String(error instanceof Error ? error.message : error).slice(0, 300)
    try { await updateClaim({ status: sending ? 'uncertain' : 'failed', error: detail }) } catch { /* retain processing to prevent a duplicate send */ }
    return { ok: false, error: sending ? 'delivery_uncertain' : 'materials_failed', detail }
  }
}
