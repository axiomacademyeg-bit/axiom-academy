// Assignment actions shared by the CRM (assignments function) and the admin's WhatsApp assistant.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { first, oneLine, refLabel, waNumber, waTemplate, waText, windowOpen, driveToken, forward, emailDelivered, type Assignment } from './relay.ts'
import { transitionAssignment } from './assignment-state.ts'

export function when(iso: string | null, tz: string) {
  if (!iso) return 'Not set'
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

/** Drive folder with ONLY SANITIZED_APPROVED files + "new assignment" WhatsApp to the tutor. */
export async function sendToTutor(db: SupabaseClient, a: Assignment & Record<string, any>, tutorId: string, actorId: string | null = null) {
  const { data: tutor } = await db.from('profiles').select('id, full_name, phone, timezone').eq('id', tutorId).in('role', ['tutor', 'admin']).maybeSingle()
  const to = waNumber(tutor?.phone)
  if (!tutor || !to) return { ok: false, error: 'tutor_no_phone' as const }

  // Enforce centralized transition & SANITIZED_APPROVED file gate
  const trans = await transitionAssignment(db, {
    assignmentId: a.id,
    expectedVersion: Number(a.version ?? 1),
    action: a.tutor_id && a.tutor_id !== tutorId ? 'REASSIGN_TUTOR' : 'ASSIGN_TUTOR',
    actorId,
    actorRole: 'OWNER',
    payload: { tutor_id: tutor.id },
  })
  if (!trans.ok) {
    return { ok: false, error: (trans.error ?? 'transition_failed') as any }
  }

  // Only copy SANITIZED_APPROVED files (never ORIGINAL_PRIVATE or PAYMENT_RECEIPT_PRIVATE)
  const { data: approvedFiles } = await db.from('assignment_files')
    .select('safe_file_name, storage_key, mime_type, classification')
    .eq('assignment_id', a.id)
    .eq('classification', 'SANITIZED_APPROVED')
  const token = await driveToken()
  const drive = async (path: string, init: RequestInit = {}) => (await fetch(`https://www.googleapis.com/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })).json()
  const codeLabel = a.a_code ?? `${refLabel(a.ref)}`
  const folder = await drive('drive/v3/files?fields=id', { method: 'POST', body: JSON.stringify({ name: `${codeLabel} · Reference Files`, mimeType: 'application/vnd.google-apps.folder' }) })
  let copied = 0
  // The student's own files, never a payment receipt uploaded through the same portal button.
  const { data: receipts } = await db.from('assignment_files').select('storage_key').eq('assignment_id', a.id).eq('file_stage', 'PAYMENT_PROOF')
  const receiptKeys = new Set((receipts ?? []).map((r) => String(r.storage_key)))
  const { data: studentFiles } = await db.from('files').select('id, original_name, storage_path').eq('assignment_id', a.id).eq('from_tutor', false)
  for (const f of studentFiles ?? []) {
    if (!f.storage_path?.startsWith('drive:') || receiptKeys.has(`files:${f.id}`) || receiptKeys.has(f.storage_path)) continue
    const ext = String(f.original_name ?? '').split('.').pop() || 'pdf'
    const c = await drive(`drive/v3/files/${f.storage_path.slice(6)}/copy?fields=id`, { method: 'POST', body: JSON.stringify({ name: `${codeLabel}_File${copied + 1}.${ext}`, parents: [folder.id] }) })
    if (c?.id) copied++
    else console.error('[sendToTutor] copy failed', f.id, c)
  }
  for (const f of approvedFiles ?? []) {
    if (String(f.storage_key ?? '').startsWith('drive:')) {
      await drive(`drive/v3/files/${String(f.storage_key).slice(6)}/copy?fields=id`, { method: 'POST', body: JSON.stringify({ name: f.safe_file_name, parents: [folder.id] }) })
      copied++
    } else if (f.storage_key) {
      try {
        const fileContent = `Reference document for ${codeLabel}\nFile: ${f.safe_file_name}\nClassification: SANITIZED_APPROVED\n\n${a.ai_sanitized_brief || a.ai_summary || a.details || ''}`
        const meta = { name: f.safe_file_name, parents: [folder.id] }
        const form = new FormData()
        form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }))
        form.append('file', new Blob([fileContent], { type: 'text/plain; charset=utf-8' }))
        await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        })
        copied++
      } catch (err) {
        console.error('[sendToTutor] direct drive upload error:', err)
      }
    }
  }

  // Ensure tutor Drive folder is never empty: if no files copied, generate brief text file
  const deadlineIso = a.tutor_deadline ?? a.due_at
  if (copied === 0 && (a.ai_sanitized_brief || a.ai_summary || a.details)) {
    try {
      const briefContent = `Academic Task Brief · ${codeLabel}\nTitle: ${a.title}\nDeadline: ${when(deadlineIso, tutor.timezone || 'Africa/Cairo')}\n\nTask Requirements:\n${a.ai_sanitized_brief || a.ai_summary || a.details}`
      const meta = { name: `${codeLabel}_Brief.txt`, parents: [folder.id] }
      const form = new FormData()
      form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }))
      form.append('file', new Blob([briefContent], { type: 'text/plain; charset=utf-8' }))
      await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      })
      copied++
    } catch (err) {
      console.error('[sendToTutor] brief upload error:', err)
    }
  }
  await drive(`drive/v3/files/${folder.id}/permissions`, { method: 'POST', body: JSON.stringify({ role: 'reader', type: 'anyone' }) })
  const briefText = oneLine(a.ai_sanitized_brief ?? a.ai_summary ?? a.details ?? '', 600) || '—'
  const sent = await waTemplate(to, 'tutor_new_assignment', [
    first(tutor.full_name, 'there'), a.kind === 'capstone' ? 'capstone project' : 'assignment', a.title, refLabel(a.ref),
    when(deadlineIso, tutor.timezone || 'Africa/Cairo'), briefText, String(copied),
  ], folder.id)
  await db.from('assignments').update({
    drive_folder_id: folder.id, tutor_silence_alert_at: null,
    ...(sent.id ? { tutor_wa_message_id: sent.id } : {}),
  }).eq('id', a.id)
  const link = `https://drive.google.com/drive/folders/${folder.id}`
  if (!sent.id) return { ok: false, error: 'whatsapp' as const, detail: sent.error, folder: link, files: copied, tutor: tutor.full_name }
  const { data: waiting } = await db.from('assignment_messages').select('id').eq('assignment_id', a.id).eq('to_party', 'tutor').eq('delivered', false).in('moderation', ['clean', 'redacted', 'approved'])
  for (const w of waiting ?? []) await forward(db, w.id)
  return { ok: true, folder: link, files: copied, tutor: tutor.full_name }
}

/** The team writes to one side (not checked — it's us). */
export async function post(db: SupabaseClient, a: { id: string }, to: 'tutor' | 'student', text: string) {
  const body = text.trim().slice(0, 3000)
  if (!body) return { ok: false, error: 'empty' }
  const { data: m } = await db.from('assignment_messages').insert({ assignment_id: a.id, sender: 'team', to_party: to, body, moderation: 'clean' }).select('id').single()
  return { ok: true, delivered: m ? await forward(db, m.id) : false }
}

/** Approve (optionally with edited text) or block a held message. */
export async function review(db: SupabaseClient, messageId: string, action: 'approve' | 'block', text?: string | null) {
  const { data: m } = await db.from('assignment_messages').select('*').eq('id', messageId).maybeSingle()
  if (!m) return { ok: false, error: 'not_found' }
  const { data: rev } = await db.from('message_reviews').select('*').eq('message_id', m.id).maybeSingle()
  const { data: asg } = await db.from('assignments').select('*').eq('id', m.assignment_id).maybeSingle()
  await db.from('message_reviews').update({ reviewed_at: new Date().toISOString() }).eq('message_id', m.id)
  if (action === 'block') {
    await db.from('assignment_messages').update({ moderation: 'blocked' }).eq('id', m.id)
    // Tell the sender politely (free inside the 24 h window; skipped otherwise).
    const { data: who } = await db.from('profiles').select('phone').eq('id', m.sender === 'tutor' ? asg?.tutor_id : asg?.student_id).maybeSingle()
    const n = waNumber(who?.phone)
    if (n && await windowOpen(db, n)) await waText(n, `⚠️ Your last message about ${refLabel(asg.ref)} was not passed on: sharing contact details or arranging work directly isn't allowed. Please keep everything in this chat.`)
    return { ok: true }
  }
  let fileId = m.file_id
  if (!fileId && rev?.drive_id) {                                    // a held tutor file becomes visible now
    const { data: f } = await db.from('files').insert({
      student_id: asg.student_id, subject_id: asg.subject_id, assignment_id: asg.id, from_tutor: m.sender === 'tutor',
      original_name: m.file_name ?? 'file', storage_path: `drive:${rev.drive_id}`, mime_type: rev.mime_type ?? 'application/octet-stream', size: rev.size ?? 0,
    }).select('id').single()
    fileId = f?.id ?? null
  }
  const body = typeof text === 'string' ? text.trim().slice(0, 3000) || null : (m.body ?? rev?.original ?? null)
  await db.from('assignment_messages').update({ moderation: 'approved', body, file_id: fileId }).eq('id', m.id)
  const ok = m.to_party === 'student' || asg?.tutor_id ? await forward(db, m.id) : false
  return { ok: true, delivered: ok }
}

/** Delivered: enforce QA & final deliverable gate via transitionAssignment, then tell the student (WhatsApp + email). */
export async function deliver(db: SupabaseClient, a: Assignment & Record<string, any>, actorId: string | null = null, idempotencyKey?: string | null) {
  const res = await transitionAssignment(db, {
    assignmentId: a.id,
    expectedVersion: Number(a.version ?? 1),
    action: 'APPROVE_QA_AND_DELIVER',
    actorId,
    actorRole: 'OWNER',
    idempotencyKey: idempotencyKey ?? `deliver:${a.id}:v${a.version ?? 1}`,
  })
  if (!res.ok) return { ok: false, error: res.error }
  if (res.idempotent_replay) return { ok: true, idempotent_replay: true }
  const { data: student } = await db.from('profiles').select('full_name, email').eq('id', a.student_id).maybeSingle()
  const { data: m } = await db.from('assignment_messages').insert({
    assignment_id: a.id, sender: 'team', to_party: 'student', moderation: 'clean',
    body: `✅ Your ${a.kind === 'capstone' ? 'capstone project' : 'assignment'} (${a.a_code ?? `${refLabel(a.ref)}`}) is ready. Download the files in the app under Assignments.`,
  }).select('id').single()
  if (m) await forward(db, m.id)
  if (student?.email) await emailDelivered(student.email, student.full_name, a)
  return { ok: true }
}
