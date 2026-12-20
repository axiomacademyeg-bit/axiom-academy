/* eslint-disable @typescript-eslint/no-explicit-any -- heterogeneous PostgREST fixture rows and API response assertions */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifySessionTutor } from '../functions/_shared/session-tutor.ts'
import { assignSessionTutor } from '../functions/_shared/sessions.ts'
Deno.env.set('OUTBOUND_REVIEW', 'off')
function assert(value: unknown, message: string) { if (!value) throw new Error(message) }
type Row = Record<string, any>
function fixture() {
  const session: Row = { id: 'session', student_id: 'student', tutor_id: 'tutor', subject_id: 'subject', status: 'requested', starts_at: new Date(Date.now() + 86400000).toISOString(), duration: 60, request_note: 'Axiom notes. Contact +201012345678', zoom_meeting_id: null, zoom_link: null }
  const student = { id: 'student', full_name: 'Sara Example', email: 'student@example.invalid', timezone: 'Asia/Qatar' }
  const tutor: Row = { id: 'tutor', role: 'tutor', full_name: 'Mohamed Tutor', phone: '+20 1012345678', email: null, timezone: 'Africa/Cairo' }
  const files = [{ id: 'file-1', session_id: 'session', original_name: 'Axiom brief.pdf', storage_path: 'drive:file-1', mime_type: 'application/pdf' }, { id: 'file-2', original_name: 'slides.pdf', storage_path: 'drive:file-2', mime_type: 'application/pdf' }]
  const notifications: Row[] = [], folders: Row[] = [], events: string[] = []
  let windowOpen = true
  const db = { rpc: () => Promise.resolve({ data: { ok: true }, error: null }), from(table: string) {
    let operation = 'select', payload: Row = {}
    const fields: Row = {}
    const execute = (single = false): { data: any; error: { code?: string; message?: string } | null } => {
      let rows: Row[] = []
      if (table === 'sessions') rows = [session]
      else if (table === 'profiles') rows = [student, tutor]
      else if (table === 'subjects') rows = [{ id: 'subject', title: 'Axiom Probability', course_code: 'MATH101' }]
      else if (table === 'files') rows = files
      else if (table === 'session_files') rows = [{ session_id: 'session', file_id: 'file-1' }, { session_id: 'session', file_id: 'file-2' }]
      else if (table === 'whatsapp_inbox') rows = windowOpen ? [{ id: 'incoming', from_number: '201012345678', phone_number_id: 'neutral-tutoring' }] : []
      else if (table === 'assistant_state') rows = [{ key: 'whatsapp_replies_paused', value: 'true' }]
      else if (table === 'session_tutor_notifications') rows = notifications
      else if (table === 'tutor_drive_folders') rows = folders
      else if (table === 'session_coordination') rows = [{ session_id: 'session', revision: 1 }]
      if (operation === 'insert') {
        if (table === 'session_tutor_notifications') {
          if (notifications.some(row => row.session_id === payload.session_id && row.tutor_id === payload.tutor_id && row.fingerprint === payload.fingerprint)) return { data: null, error: { code: '23505' } }
          const row = { id: `notification-${notifications.length}`, status: 'processing', folder_ready: false, files_count: 0, ...payload };notifications.push(row);return { data: row, error: null }
        }
        if (table === 'tutor_drive_folders') { const row = { id: `folder-record-${folders.length}`, deleted_at: null, ...payload };folders.push(row);return { data: row, error: null } }
      }
      rows = rows.filter(row => Object.entries(fields).every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value))
      if (operation === 'update') { rows.forEach(row => Object.assign(row, payload)); if (table === 'sessions') events.push('session-saved') }
      return { data: single ? rows[0] ?? null : rows, error: null }
    }
    const chain = {
      select: () => chain, eq: (key: string, value: unknown) => { fields[key] = value; return chain },
      in: (key: string, value: unknown[]) => { fields[key] = value; return chain },
      is: (key: string, value: unknown) => { fields[key] = value; return chain }, gte: () => chain, limit: () => chain,
      insert: (row: Row) => { operation = 'insert';payload = row;return chain },
      upsert: (row: Row) => { operation = 'upsert';payload = row;return chain },
      update: (row: Row) => { operation = 'update';payload = row;return chain },
      single: () => Promise.resolve(execute(true)), maybeSingle: () => Promise.resolve(execute(true)),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(execute()).then(resolve),
    }
    return chain
  } } as unknown as SupabaseClient
  return { db, session, tutor, notifications, folders, events, closeWindow: () => { windowOpen = false } }
}
for (const scenario of ['open window', 'closed window', 'duplicate', 'concurrent', 'rejected', 'retry rejected', 'uncertain', 'drive failure', 'no phone', 'changed time', 'confirmed booking', 'email failure'] as const) {
  Deno.test(`Session tutor notification: ${scenario}`, async () => {
    const f = fixture(), previousFetch = globalThis.fetch
    const keys = ['WHATSAPP_PHONE_ID', 'WHATSAPP_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY']
    const previous = keys.map(key => Deno.env.get(key))
    keys.forEach(key => Deno.env.set(key, key === 'WHATSAPP_PHONE_ID' ? 'neutral-tutoring' : key === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'test-only'))
    if (scenario === 'closed window') f.closeWindow()
    if (scenario === 'no phone') f.tutor.phone = null
    const whatsapp: Row[] = [], metadata: Row[] = []
    let copies = 0, folderCount = 0, emails = 0
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-drive' })
      if (url.includes('www.googleapis.com/')) {
        if (scenario === 'drive failure') return Response.json({ error: 'unavailable' }, { status: 503 })
        if (!init?.method || init.method === 'GET') return Response.json({ id: 'folder-1' })
        if (url.includes('/permissions')) return Response.json({ id: 'permission' })
        const body = JSON.parse(String(init?.body));metadata.push(body)
        if (url.includes('/copy')) { copies++;return Response.json({ id: `copy-${copies}` }) }
        folderCount++;return Response.json({ id: `folder-${folderCount}` })
      }
      if (url.includes('graph.facebook.com')) {
        assert(url.includes('/neutral-tutoring/messages'), 'only neutral Tutoring line used')
        const body = JSON.parse(String(init?.body));whatsapp.push(body);f.events.push('tutor-send')
        const content = body.type === 'text' ? body.text.body : JSON.stringify(body[body.type])
        if (body.type === 'text' || body.type === 'interactive') assert(/axiomacademyeg\.com\/tutor\/enter#[\w-]{43}/.test(content), 'the tutor gets a personal dashboard link')
        assert(!/axiom|201012345678/i.test(content.replace(/https:\/\/axiomacademyeg\.com\/tutor\S*/g, '')), 'no academy branding or student contact details in tutor content')
        if (scenario === 'uncertain') throw new Error('network dropped after request')
        if (scenario === 'rejected' || (scenario === 'retry rejected' && whatsapp.length === 1)) return Response.json({ error: { message: 'Template not approved' } }, { status: 400 })
        return Response.json({ messages: [{ id: `wamid-${whatsapp.length}` }] })
      }
      if (url.includes('/rest/v1/whatsapp_outbox')) return Response.json({})
      if (url === 'https://api.resend.com/emails') { emails++;f.events.push('student-email');return Response.json({}, { status: scenario === 'email failure' ? 503 : 200 }) }
      throw new Error(`Unexpected external request: ${url}`)
    }
    try {
      if (scenario === 'confirmed booking' || scenario === 'email failure') {
        const result = await assignSessionTutor(f.db, 'session', { tutorId: 'tutor', lang: 'ar' })
        assert(result.ok && result.tutor_notification?.ok && f.session.status === 'requested', 'Confirm automatically notifies assigned tutor')
        assert(f.events.indexOf('session-saved') < f.events.indexOf('tutor-send'), 'notification follows saved confirmation')
        assert(emails === 0 && result.emailed === false, 'final student email waits for tutor agreement')
      } else if (scenario === 'concurrent') {
        const results = await Promise.all([notifySessionTutor(f.db, 'session', 'tutor'), notifySessionTutor(f.db, 'session', 'tutor')])
        assert(whatsapp.length === 1 && results.some(result => result.ok), 'concurrent confirmations cannot send twice')
      } else {
        const result = await notifySessionTutor(f.db, 'session', 'tutor')
        if (scenario === 'rejected') {
          assert(!result.ok && f.notifications[0].status === 'failed', 'explicit rejection visible and retryable')
          assert(result.fallback_text && !/axiom|201012345678/i.test(result.fallback_text.replace(/https:\/\/axiomacademyeg\.com\/tutor\S*/g, '')), 'manual fallback contains only server-sanitized tutor details')
        }
        else if (scenario === 'retry rejected') {
          // Buttons refused by Meta → the same offer as plain text, in the same attempt.
          assert(result.ok && whatsapp.length === 2 && whatsapp[0].type === 'interactive' && whatsapp[1].type === 'text', 'interactive rejected → text fallback')
        } else if (scenario === 'uncertain') {
          assert(!result.ok && !result.fallback_text && result.error === 'delivery_uncertain' && f.notifications[0].status === 'uncertain', 'uncertain delivery never claimed as success')
          const retry = await notifySessionTutor(f.db, 'session', 'tutor')
          assert(!retry.ok && whatsapp.length === 1, 'uncertain delivery cannot be retried blindly')
        } else if (scenario === 'drive failure') assert(!result.ok && whatsapp.length === 0, 'no tutor message with missing materials')
        else if (scenario === 'no phone') assert(!result.ok && whatsapp.length === 0 && folderCount === 0, 'missing tutor phone gives explicit failure')
        else {
          assert(result.ok && result.files === 2, 'direct and reused materials are deduplicated')
          if (scenario === 'open window') assert(whatsapp[0].type === 'interactive' && whatsapp[0].interactive.action.buttons.map((b: any) => b.reply.id.split(':')[2]).join() === 'accept,suggest,decline', 'first offer to the tutor carries Accept / Suggest / Decline buttons')
          if (scenario === 'duplicate') {
            const again = await notifySessionTutor(f.db, 'session', 'tutor')
            assert(again.ok && again.already_sent && whatsapp.length === 1 && folderCount === 1, 'same confirmation reuses its sent receipt without copying/sending again')
          }
          if (scenario === 'changed time') {
            f.session.starts_at = new Date(Date.now() + 172800000).toISOString()
            await notifySessionTutor(f.db, 'session', 'tutor')
            assert(whatsapp.length === 2, 'changed appointment gets a new notification')
          }
          if (scenario === 'closed window') assert(whatsapp[0].type === 'template' && whatsapp[0].template.name === 'tutor_new_session_v2_btn', 'closed window uses the 3-button utility template first')
          else assert(whatsapp[0].type === 'interactive' && whatsapp[0].interactive.body.text.includes('Africa/Cairo') && whatsapp[0].interactive.body.text.includes('Sara') && whatsapp[0].interactive.body.text.includes('drive.google.com'), 'open window includes student, tutor-local time and material link')
        }
      }
      assert(metadata.every(row => !/axiom/i.test(row.name ?? '')), 'neutral Drive folder and copied filenames')
    } finally {
      globalThis.fetch = previousFetch
      keys.forEach((key, i) => previous[i] === undefined ? Deno.env.delete(key) : Deno.env.set(key, previous[i]!))
    }
  })
}
