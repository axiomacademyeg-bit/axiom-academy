// Session Notebook: a 30-page branded A4 PDF (cover + ruled pages) generated when a session is confirmed.
// The tutor gets it in the session's files (dashboard), a push, and (inside the WhatsApp window) a document message.
// English-only layout; a student's first name may still be Arabic and is shaped by the certificate helpers.
import { PDFDocument, rgb } from 'npm:pdf-lib@1.17.1'
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { visualOrder } from './course-certificate-pdf.ts'
import { getAmiriBoldBytes } from './fonts/amiri-bold.ts'
import { AXIOM_LOGO_PNG_BASE64 } from './notebook-logo.ts'
import { env, hardFilter, waNumber, waPost, GRAPH, driveDownload } from './relay.ts'
import { pushUser } from './push.ts'
import { whatsAppRepliesPaused } from './whatsapp-control.ts'

export const NOTEBOOK_PAGES = 30
export interface NotebookInput { student: string; subject: string; tutor: string; date: string; time: string; sessionId?: string }
export const NOTEBOOK_TAG = 'axiom-notebook:'

const W = 595, H = 842
const bg = rgb(0.11, 0.11, 0.11), lime = rgb(0.776, 0.957, 0.196)
const paper = rgb(0.985, 0.985, 0.972), rule = rgb(0.80, 0.81, 0.77), ink = rgb(0.11, 0.11, 0.11), mute = rgb(0.45, 0.45, 0.42)
const offWhite = rgb(0.949, 0.949, 0.925), cmute = rgb(0.72, 0.72, 0.69)

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const clip = (s: string, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n) || '—'

export async function buildNotebookPdf(input: NotebookInput): Promise<Uint8Array> {
  const i = { student: clip(input.student, 40), subject: clip(input.subject, 48), tutor: clip(input.tutor, 40), date: clip(input.date, 32), time: clip(input.time, 48) }
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle('Axiom Academy Session Notebook')
  doc.setProducer('Axiom Academy')
  if (input.sessionId) doc.setKeywords([`${NOTEBOOK_TAG}${input.sessionId}`])
  const font = await doc.embedFont(getAmiriBoldBytes(), { subset: false })
  const logo = await doc.embedPng(b64(AXIOM_LOGO_PNG_BASE64))
  // deno-lint-ignore no-explicit-any
  const T = (p: any, s: string, x: number, y: number, size: number, color: any, right = false) => {
    const t = visualOrder(s), w = font.widthOfTextAtSize(t, size)
    p.drawText(t, { x: right ? x - w : x, y, size, font, color })
  }
  // Cover: dark with a lime spine, big logo, paper label.
  const c = doc.addPage([W, H])
  c.drawRectangle({ x: 0, y: 0, width: W, height: H, color: bg })
  c.drawRectangle({ x: 0, y: 0, width: 34, height: H, color: lime })
  for (let sy = 70; sy < H - 40; sy += 56) c.drawCircle({ x: 17, y: sy, size: 5, color: bg })
  c.drawImage(logo, { x: 74 + (W - 74 - 190) / 2, y: H - 270, width: 190, height: 190 })
  const cx = 74 + (W - 74) / 2
  const TC = (s: string, y: number, size: number, color: ReturnType<typeof rgb>) => { const t = visualOrder(s); c.drawText(t, { x: cx - font.widthOfTextAtSize(t, size) / 2, y, size, font, color }) }
  TC('AXIOM ACADEMY', H - 318, 20, offWhite)
  TC('SESSION NOTEBOOK', H - 366, 30, lime)
  const lx = 104, lw = W - 74 - 60, ly = 96, lh = 320
  c.drawRectangle({ x: lx, y: ly, width: lw, height: lh, color: paper })
  c.drawRectangle({ x: lx, y: ly + lh - 6, width: lw, height: 6, color: lime })
  const rows: [string, string][] = [['Student', i.student], ['Subject', i.subject], ['Tutor', i.tutor], ['Date', i.date], ['Time', i.time]]
  let y = ly + lh - 52
  for (const [label, v] of rows) {
    T(c, label, lx + 20, y + 22, 9, mute)
    let size = 17
    while (size > 10 && font.widthOfTextAtSize(visualOrder(v), size) > lw - 40) size -= 1
    T(c, v, lx + 20, y, size, ink)
    c.drawLine({ start: { x: lx + 20, y: y - 10 }, end: { x: lx + lw - 20, y: y - 10 }, thickness: 0.6, color: rule })
    y -= 56
  }
  T(c, 'axiomacademyeg.com', lx, 56, 10, cmute)
  // Ruled pages.
  for (let n = 2; n <= NOTEBOOK_PAGES; n++) {
    const p = doc.addPage([W, H])
    p.drawRectangle({ x: 0, y: 0, width: W, height: H, color: paper })
    p.drawImage(logo, { x: 40, y: H - 62, width: 24, height: 24 })
    T(p, 'AXIOM ACADEMY', 72, H - 53, 11, ink)
    T(p, `${i.student}  ·  ${i.date}`, W - 40, H - 53, 10, mute, true)
    p.drawRectangle({ x: 40, y: H - 72, width: 36, height: 2.5, color: lime })
    p.drawLine({ start: { x: 40, y: H - 74 }, end: { x: W - 40, y: H - 74 }, thickness: 0.5, color: rule })
    const top = H - 104, bottom = 62
    for (let ly2 = top; ly2 >= bottom; ly2 -= 26) p.drawLine({ start: { x: 40, y: ly2 }, end: { x: W - 40, y: ly2 }, thickness: 0.5, color: rule })
    p.drawLine({ start: { x: 74, y: H - 80 }, end: { x: 74, y: bottom - 4 }, thickness: 0.6, color: rgb(0.86, 0.72, 0.72) })
    p.drawLine({ start: { x: 40, y: 46 }, end: { x: W - 40, y: 46 }, thickness: 0.5, color: rule })
    T(p, 'Axiom Academy · axiomacademyeg.com', 40, 30, 8.5, mute)
    T(p, `${n} / ${NOTEBOOK_PAGES}`, W - 40, 30, 9, mute, true)
  }
  return await doc.save({ useObjectStreams: false })
}

async function driveToken() {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('GOOGLE_DRIVE_CLIENT_ID'), client_secret: env('GOOGLE_DRIVE_CLIENT_SECRET'), refresh_token: env('GOOGLE_DRIVE_REFRESH_TOKEN'), grant_type: 'refresh_token' }),
  })
  const d = await r.json()
  if (!d.access_token) throw new Error('drive_auth')
  return d.access_token as string
}

/** Same layout as tutor uploads: "Axiom Academy" root, one folder per student id. */
async function studentFolder(token: string, studentId: string) {
  const find = async (q: string) => {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`, { headers: { Authorization: `Bearer ${token}` } })
    return (await r.json()).files?.[0]?.id as string | undefined
  }
  const make = async (name: string, parent?: string) => {
    const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }),
    })
    return (await r.json()).id as string
  }
  const folder = "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
  const root = (await find(`name = 'Axiom Academy' and 'root' in parents and ${folder}`)) ?? (await make('Axiom Academy'))
  return (await find(`name = '${studentId}' and '${root}' in parents and ${folder}`)) ?? (await make(studentId, root))
}

async function uploadToDrive(studentId: string, sessionId: string, name: string, bytes: Uint8Array) {
  const token = await driveToken()
  const parent = await studentFolder(token, studentId)
  const boundary = 'nb' + crypto.randomUUID()
  const meta = JSON.stringify({ name, parents: [parent], appProperties: { student: studentId, session: sessionId, kind: 'notebook' } })
  const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`)
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`)
  const body = new Uint8Array(head.length + bytes.length + tail.length)
  body.set(head); body.set(bytes, head.length); body.set(tail, head.length + bytes.length)
  const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  })
  const id = (await r.json().catch(() => ({})))?.id as string | undefined
  if (!r.ok || !id) throw new Error(`drive_upload_${r.status}`)
  return id
}

/** Inside the 24h window only; outside it Meta refuses, and the dashboard + push still carry the file. */
async function sendWhatsAppDocument(to: string, name: string, bytes: Uint8Array, caption: string) {
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', 'application/pdf')
  form.append('file', new Blob([bytes as BlobPart], { type: 'application/pdf' }), name)
  const up = await fetch(`${GRAPH}/${env('WHATSAPP_PHONE_ID')}/media`, { method: 'POST', headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` }, body: form })
  const mediaId = (await up.json().catch(() => ({})))?.id as string | undefined
  if (!mediaId) return { id: null as string | null, error: 'media_upload_failed' }
  return await waPost({ to, type: 'document', document: { id: mediaId, filename: name, caption } })
}

const whenIn = (iso: string, tz: string) => ({
  date: new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)),
  time: `${new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso))} (${tz.split('/').pop()?.replace(/_/g, ' ')})`,
})

export type NotebookResult = { ok: boolean; skipped?: string; error?: string; file_id?: string }

/** Idempotent: one notebook per session. Never throws into the confirmation flow. */
export async function createSessionNotebook(db: SupabaseClient, sessionId: string): Promise<NotebookResult> {
  try {
    const { data: s } = await db.from('sessions').select('id, ref, student_id, tutor_id, subject_id, starts_at, is_test, status, schedule_state, is_group').eq('id', sessionId).maybeSingle()
    if (!s || !s.tutor_id) return { ok: false, skipped: 'no_tutor' }
    if (s.is_test) return { ok: true, skipped: 'test_session' }
    if (s.status === 'cancelled') return { ok: true, skipped: 'cancelled' }
    const claim = await db.from('session_notebooks').insert({ session_id: sessionId }).select('session_id').maybeSingle()
    if (claim.error) return claim.error.code === '23505' ? { ok: true, skipped: 'already_created' } : { ok: false, error: 'claim_failed' }
    const [{ data: student }, { data: tutor }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name').eq('id', s.student_id).maybeSingle(),
      db.from('profiles').select('full_name, phone, timezone').eq('id', s.tutor_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const tz = tutor?.timezone || 'Africa/Cairo'
    const first = (n: string | null | undefined, f: string) => hardFilter(String(n ?? '').split(' ')[0]).text.trim() || f
    const when = whenIn(s.starts_at, tz)
    const pdf = await buildNotebookPdf({ student: first(student?.full_name, 'Student') + (s.is_group ? ' & friends' : ''), subject: hardFilter(subject?.title ?? 'Session').text.trim() || 'Session', tutor: first(tutor?.full_name, 'Tutor'), date: when.date, time: when.time, sessionId })
    const name = `Session Notebook - ${first(student?.full_name, 'Student')} - ${s.starts_at.slice(0, 10)}.pdf`
    const driveId = await uploadToDrive(s.student_id, sessionId, name, pdf)
    const { data: file, error: fileError } = await db.from('files').insert({
      subject_id: s.subject_id || null, student_id: s.student_id, session_id: sessionId, from_tutor: false,
      original_name: name, storage_path: `drive:${driveId}`, mime_type: 'application/pdf', size: pdf.length,
    }).select('id').single()
    if (fileError || !file) { await db.from('session_notebooks').delete().eq('session_id', sessionId); return { ok: false, error: 'file_row_failed' } }
    await db.from('session_notebooks').update({ file_id: file.id }).eq('session_id', sessionId)
    await pushUser(db, s.tutor_id, { url: '/tutor', en: { title: 'Session notebook ready', body: `${first(student?.full_name, 'Student')} · ${when.date}. Open the session to download it.` }, ar: { title: 'كشكول الحصة جاهز', body: 'افتح الحصة وحمّله قبل الشرح.' } }).catch(() => 0)
    const to = waNumber(tutor?.phone)
    if (to && !(await whatsAppRepliesPaused(db))) {
      const sent = await sendWhatsAppDocument(to, name, pdf, `Notebook for your session on ${when.date}, ${when.time}. Fill it in during the session and send it back here afterwards.`)
      await db.from('session_notebooks').update({ wa_message_id: sent.id, wa_error: sent.id ? null : String(sent.error ?? 'not_sent').slice(0, 300) }).eq('session_id', sessionId)
    }
    return { ok: true, file_id: file.id }
  } catch (e) {
    console.error('[notebook]', e)
    await db.from('session_notebooks').delete().eq('session_id', sessionId).is('file_id', null)
    return { ok: false, error: String(e instanceof Error ? e.message : e).slice(0, 200) }
  }
}

export type NotebookVerdict = { ok: true } | { ok: false; reason: string }

/** Pure check of a PDF a tutor sent back: is it really THIS session's notebook, and a sane PDF? Other PDFs pass untouched. */
export async function inspectReturnedPdf(bytes: Uint8Array, sessionId: string, fileName: string, expectedName: string | null): Promise<NotebookVerdict> {
  const looksLikeNotebook = /^session notebook\b/i.test(fileName.trim())
  let tag: string | null = null
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    tag = (doc.getKeywords() ?? '').split(/\s+/).find((k) => k.startsWith(NOTEBOOK_TAG))?.slice(NOTEBOOK_TAG.length) ?? null
  } catch {
    return looksLikeNotebook ? { ok: false, reason: 'unreadable_pdf' } : { ok: true }
  }
  if (tag) return tag === sessionId ? { ok: true } : { ok: false, reason: 'notebook_of_another_session' }
  if (!looksLikeNotebook) return { ok: true }
  // Some PDF apps drop the metadata when saving: accept only the exact original file name.
  return expectedName && fileName.trim() === expectedName ? { ok: true } : { ok: false, reason: 'notebook_not_verifiable' }
}

/** Files a tutor sent for a session, minus any notebook that fails the check. Failures are returned so the admin can be told. */
export async function vetTutorFiles<T extends { original_name: string; storage_path: string; mime_type?: string | null; size?: number | null }>(db: SupabaseClient, sessionId: string, files: T[]) {
  const pass: T[] = [], held: { file: T; reason: string }[] = []
  const { data: nb } = await db.from('session_notebooks').select('file_id').eq('session_id', sessionId).maybeSingle()
  const { data: orig } = nb?.file_id ? await db.from('files').select('original_name').eq('id', nb.file_id).maybeSingle() : { data: null }
  let token: string | null = null
  for (const f of files) {
    if (!/pdf/i.test(String(f.mime_type ?? '')) && !/\.pdf$/i.test(f.original_name)) { pass.push(f); continue }
    try {
      token ??= await driveToken()
      const v = await inspectReturnedPdf(await driveDownload(token, f.storage_path.replace(/^drive:/, '')), sessionId, f.original_name, orig?.original_name ?? null)
      if (v.ok) pass.push(f); else held.push({ file: f, reason: v.reason })
    } catch (e) {
      held.push({ file: f, reason: `check_failed:${String(e instanceof Error ? e.message : e).slice(0, 60)}` })
    }
  }
  return { pass, held }
}
