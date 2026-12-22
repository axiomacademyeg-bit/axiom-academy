import '../_shared/ops.ts'
// Assignments & capstones. Admin: send to tutor, review held messages, write to either side, deliver.
// Student (from the app): send a message or file to the tutor — checked and relayed like WhatsApp messages.
// Also keeps the WhatsApp templates this feature needs submitted to Meta (action "templates").
import { afterTransition, askAdminToVerify, sendReceiptToAdmin } from '../_shared/assignment-flow.ts'
import { announceNewAssignment } from '../_shared/chat-assignment.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  env, GRAPH, first, oneLine, refLabel, waNumber, waTemplate, windowOpen, waText, driveToken, driveDownload,
  forward, relay, emailDelivered, notifyAdmin, type Assignment,
} from '../_shared/relay.ts'
import { analyzeBrief, suggestTutors, checkDelivery } from '../_shared/ai.ts'
import { sendToTutor, post, review, deliver } from '../_shared/actions.ts'
import {
  authorizeAssignmentFileAccess,
  executeBulkAssignmentAction,
  getAssignmentForTutor,
  notifyAdminPaymentScreenshot,
  resolveActorRole,
  runAssignmentOutboxWorker,
  sanitizeAssignmentUpload,
  sha256Hex,
  transitionAssignment,
  type TransitionAction,
} from '../_shared/assignment-state.ts'
import { askChoices } from '../_shared/session-buttons.ts'
import { academyPhoneId } from '../_shared/academy.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const TEMPLATES = [
  {
    name: 'tutor_new_assignment', category: 'UTILITY', language: 'en',
    components: [
      { type: 'BODY', text: 'Hi {{1}}, there is a new {{2}} for you.\n\n📘 Title: {{3}} (#{{4}})\n⏰ Deadline: {{5}} (your time)\n📝 Details: {{6}}\n📎 Files: {{7}}\n\nCan you take it? Reply to this message with Yes, or with any questions — we will pass them on and send you the answers here.',
        example: { body_text: [['Omar', 'assignment', 'Marketing plan for a café', 'A12', 'Sun 9 Nov, 11:59 PM', '2,000 words, APA 7, Harvard case attached', '3']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open files', url: 'https://drive.google.com/drive/folders/{{1}}', example: ['1AbCdEfGhIjKlMnOpQrStUvWxYz'] }] },
    ],
  },
  {
    name: 'admin_alert', category: 'UTILITY', language: 'en',
    components: [
      { type: 'BODY', text: 'Update from your assistant:\n\n{{1}}\n\nReply to this message to continue.',
        example: { body_text: [['New assignment #A14 from Kaza: Marketing plan for a café, due Sun 9 Nov. Suggested tutor: Talha.']] } },
    ],
  },
  {
    name: 'assignment_relay', category: 'UTILITY', language: 'en',
    components: [
      { type: 'BODY', text: 'New message about {{1}} (#{{2}}) from your {{3}}:\n\n{{4}}\n\nReply to this message to answer.',
        example: { body_text: [['Marketing plan for a café', 'A12', 'tutor', 'Which referencing style does your professor want?']] } },
    ],
  },
]

async function templates() {
  const W = env('WHATSAPP_WABA_ID')
  const auth = { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}` }
  const list = await (await fetch(`${GRAPH}/${W}/message_templates?fields=name,language,status,category&limit=100`, { headers: auth })).json()
  const have = new Map<string, { status: string; category: string }>((list.data ?? []).map((t: { name: string; language: string; status: string; category: string }) => [`${t.name}:${t.language}`, t]))
  for (const t of TEMPLATES) {
    if (have.has(`${t.name}:${t.language}`)) continue
    const r = await (await fetch(`${GRAPH}/${W}/message_templates`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(t) })).json()
    have.set(`${t.name}:${t.language}`, { status: r.status ?? (r.error ? `ERROR: ${r.error.error_user_msg ?? r.error.message}` : 'PENDING'), category: r.category ?? t.category })
  }
  const NAMES = ['admin_alert', 'tutor_new_session', 'tutor_session_starting', 'student_session_starting', 'tutor_session_notes', ...TEMPLATES.map((t) => t.name)]
  return [...have.entries()].filter(([k]) => NAMES.includes(k.split(':')[0])).map(([k, v]) => ({ name: k.split(':')[0], language: k.split(':')[1], ...v }))
}

function when(iso: string | null, tz: string) {
  if (!iso) return 'Not set'
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const url = env('SUPABASE_URL')
  const asUser = createClient(url, env('SUPABASE_ANON_KEY'), { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user } } = await asUser.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)
  const { data: isAdmin } = await asUser.rpc('is_admin')
  const db = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'))
  const body = await req.json().catch(() => ({}))

  try {
    // ── Student: message the tutor from the app ──
    if (body.action === 'student_send') {
      const { data: a } = await asUser.from('assignments').select('*').eq('id', body.assignment_id).eq('student_id', user.id).maybeSingle()
      if (!a) return json({ error: 'not_found' }, 404)
      if (!['assigned', 'in_progress', 'delivered'].includes(a.status)) return json({ error: 'not_started' }, 400)
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 3000) : ''
      let file: { bytes: Uint8Array; mime: string; name: string } | undefined
      if (body.file_id) {
        const { data: f } = await asUser.from('files').select('id, storage_path, mime_type, original_name').eq('id', body.file_id).eq('student_id', user.id).maybeSingle()
        if (!f?.storage_path.startsWith('drive:')) return json({ error: 'file_not_found' }, 404)
        file = { bytes: await driveDownload(await driveToken(), f.storage_path.slice(6)), mime: f.mime_type, name: f.original_name }
      }
      if (!text && !file) return json({ error: 'empty' }, 400)
      const r = await relay(db, a as Assignment, { sender: 'student', text: text || null, file, existingFileId: body.file_id ?? null })
      return json({ ok: true, ...r })
    }

    // ── AI reads the request + files: neutral brief for the tutor, facts, missing info (student owner or admin) ──
    if (body.action === 'analyze') {
      const { data: a } = await asUser.from('assignments').select('id, title, details, kind, due_at, student_id').eq('id', body.assignment_id).maybeSingle()
      if (!a) return json({ error: 'not_found' }, 404)
      const { data: st } = await db.from('profiles').select('timezone').eq('id', a.student_id).maybeSingle()
      const r = await analyzeBrief(db, a, st?.timezone ?? 'Africa/Cairo')
      // A student's new request: tell the admin's assistant, with the AI's tutor suggestion.
      if (a.student_id === user.id && body.notify !== false) {
        const { data: full } = await db.from('assignments').select('*').eq('id', a.id).single()
        await announceNewAssignment(db, full, r)
      }
      return r ? json({ ok: true, ...r }) : json({ ok: false, error: 'ai_unavailable' }, 503)
    }

    // ── Tutor: strictly allowlisted JSON view (403 on unassigned A-code) ──
    if (body.action === 'tutor_get') {
      const r = await getAssignmentForTutor(db, String(body.assignment_id ?? body.a_code ?? ''), user.id)
      return json(r, r.status)
    }

    // ── Role-checked file access gate (403 on ORIGINAL_PRIVATE / PAYMENT_RECEIPT_PRIVATE for unauthorized roles) ──
    if (body.action === 'file_access') {
      const r = await authorizeAssignmentFileAccess(db, String(body.file_id ?? ''), user.id)
      return json(r, r.status)
    }

    // ── Student: upload Ziina payment screenshot from Portal ──
    if (body.action === 'student_upload_payment_proof') {
      const { data: a } = await db.from('assignments').select('*').eq('id', body.assignment_id ?? '').eq('student_id', user.id).maybeSingle()
      if (!a) return json({ error: 'not_found' }, 404)
      const hash = typeof body.sha256_hash === 'string' && body.sha256_hash.trim()
        ? body.sha256_hash.trim()
        : await sha256Hex(String(body.storage_key ?? body.file_id ?? `${a.id}:${Date.now()}`))
      const res = await transitionAssignment(db, {
        assignmentId: a.id,
        expectedVersion: Number(body.expected_version ?? a.version ?? 1),
        action: 'STUDENT_UPLOAD_PAYMENT_PROOF',
        actorId: user.id,
        actorRole: 'STUDENT',
        idempotencyKey: body.idempotency_key ?? null,
        payload: {
          file_id: body.file_id ?? null,
          storage_key: body.storage_key ?? null,
          sha256_hash: hash,
          original_file_name: body.original_file_name ?? 'ziina_receipt.png',
          mime_type: body.mime_type ?? 'image/png',
          size_bytes: Number(body.size_bytes ?? 0),
          ocr_report: body.ocr_report ?? {},
        },
      })
      if (res.ok) {
        await sendReceiptToAdmin(db, a, { fileId: body.file_id })
        const asked = await askAdminToVerify(db, a.id)
        if (!asked || res.duplicate_proof_id) await notifyAdminPaymentScreenshot(db, {
          aCode: a.a_code,
          assignmentId: a.id,
          expectedAmount: Number(a.student_price_final ?? 0),
          currency: a.currency ?? 'GBP',
          duplicateDetected: Boolean(res.duplicate_proof_id),
        })
      }
      return json(res, res.ok ? 200 : 400)
    }

    // ── Centralized State Transition endpoint (used by Admin, Tutor, Student with server-side RBAC) ──
    if (body.action === 'transition') {
      const actorRole = await resolveActorRole(db, user.id)
      const res = await transitionAssignment(db, {
        assignmentId: String(body.assignment_id ?? ''),
        expectedVersion: Number(body.expected_version ?? 1),
        action: String(body.transition_action ?? '') as TransitionAction,
        actorId: user.id,
        actorRole,
        idempotencyKey: body.idempotency_key ?? null,
        payload: body.payload ?? {},
      })
      if (!res.ok) {
        return json(res, res.error === 'forbidden_role' ? 403 : res.error === 'version_conflict' ? 409 : 400)
      }

      if (!res.idempotent_replay) await afterTransition(db, String(body.transition_action), res.assignment_id!, { reason: body.payload?.rejection_reason })

      return json(res, 200)
    }

    if (isAdmin !== true) return json({ error: 'forbidden' }, 403)

    if (body.action === 'bulk_action') {
      const actorRole = await resolveActorRole(db, user.id)
      const res = await executeBulkAssignmentAction(db, {
        action: String(body.bulk_action ?? ''),
        actorId: user.id,
        actorRole,
        items: Array.isArray(body.items) ? body.items : [],
      })
      return json(res, res.error === 'bulk_action_forbidden' ? 400 : res.error === 'forbidden_role' ? 403 : 200)
    }

    if (body.action === 'sanitize_upload') {
      const res = await sanitizeAssignmentUpload(db, {
        assignmentId: String(body.assignment_id ?? ''),
        uploadedById: user.id,
        uploadedByRole: 'ADMIN',
        originalFileName: String(body.original_file_name ?? 'document.pdf'),
        mimeType: String(body.mime_type ?? 'application/pdf'),
        extractedText: String(body.extracted_text ?? ''),
        studentName: body.student_name ?? null,
        studentEmail: body.student_email ?? null,
        studentPhone: body.student_phone ?? null,
      })
      return json(res, res.ok ? 200 : 400)
    }

    if (body.action === 'ziina_links_get') {
      const { data: row } = await db.from('assistant_state').select('value').eq('key', 'ziina_payment_links').maybeSingle()
      let links = []
      try { links = row?.value ? JSON.parse(row.value) : [] } catch { links = [] }
      return json({ ok: true, links })
    }

    if (body.action === 'ziina_links_save') {
      const links = Array.isArray(body.links) ? body.links : []
      await db.from('assistant_state').upsert({
        key: 'ziina_payment_links',
        value: JSON.stringify(links),
        updated_at: new Date().toISOString(),
      })
      return json({ ok: true, links })
    }

    if (body.action === 'run_outbox') {
      return json(await runAssignmentOutboxWorker(db))
    }

    if (body.action === 'suggest_tutor') {
      const { data: a } = await db.from('assignments').select('*').eq('id', body.assignment_id ?? '').maybeSingle()
      if (!a) return json({ error: 'not_found' }, 404)
      return json({ ok: true, picks: await suggestTutors(db, a) })
    }

    // Re-run the delivery check on a held tutor file.
    if (body.action === 'check_file') {
      const { data: review } = await db.from('message_reviews').select('message_id, drive_id, mime_type').eq('message_id', body.message_id ?? '').maybeSingle()
      const { data: m } = await db.from('assignment_messages').select('assignment_id, file_name').eq('id', body.message_id ?? '').maybeSingle()
      if (!review?.drive_id || !m) return json({ error: 'not_found' }, 404)
      const { data: a } = await db.from('assignments').select('title, details, ai_summary, ai_facts').eq('id', m.assignment_id).single()
      const bytes = await driveDownload(await driveToken(), review.drive_id)
      const report = await checkDelivery(a!, { bytes, mime: review.mime_type ?? 'application/pdf', name: m.file_name ?? 'file' })
      await db.from('message_reviews').update({ ai_report: report }).eq('message_id', review.message_id)
      return json({ ok: Boolean(report), report })
    }

    if (body.action === 'templates') return json({ ok: true, templates: await templates() })

    const { data: a } = await db.from('assignments').select('*').eq('id', body.assignment_id ?? '').maybeSingle()

    if (body.action === 'send_to_tutor') {
      if (!a) return json({ error: 'not_found' }, 404)
      const r = await sendToTutor(db, a, body.tutor_id)
      return json(r, r.ok ? 200 : r.error === 'whatsapp' ? 502 : 400)
    }
    if (body.action === 'post') {
      if (!a) return json({ error: 'not_found' }, 404)
      return json(await post(db, a, body.to === 'tutor' ? 'tutor' : 'student', String(body.text ?? '')))
    }
    if (body.action === 'approve' || body.action === 'block') {
      const r = await review(db, body.message_id ?? '', body.action, typeof body.text === 'string' ? body.text : undefined)
      return json(r, r.ok ? 200 : 404)
    }
    if (body.action === 'deliver') {
      if (!a) return json({ error: 'not_found' }, 404)
      return json(await deliver(db, a as Assignment))
    }

    return json({ error: 'unknown_action' }, 400)
  } catch (e) {
    console.error('[assignments]', e)
    return json({ error: String((e as Error).message ?? e) }, 500)
  }
})
