import { alertNewRequests, materialsLine } from '../functions/_shared/session-intake.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
function assert(value: unknown, message = 'assertion failed') { if (!value) throw new Error(message) }

/* eslint-disable @typescript-eslint/no-explicit-any -- small PostgREST adapter */
function fixture() {
  const updates: any[] = [], alerts: string[] = [], ai: string[] = []
  let alerted = false
  const rows: Record<string, any[]> = {
    sessions: [{ id: 'sess', ref: 1005, student_id: 'stu', subject_id: 'sub', starts_at: '2026-11-06T14:00:00Z', duration: 60, request_note: 'Exam on Rankine cycles', status: 'requested' }],
    profiles: [{ id: 'stu', full_name: 'Yasmine' }, { id: 'tA', full_name: 'Ahmed', role: 'tutor', phone: '20100' }, { id: 'tB', full_name: 'Sara', role: 'tutor', phone: '20111' }],
    subjects: [{ id: 'sub', title: 'Thermo', course_code: null }],
    files: [{ original_name: 'slides.pptx', storage_path: 'x/slides.pptx', mime_type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 10 },
      { original_name: 'board.jpg', storage_path: 'x/board.jpg', mime_type: 'image/jpeg', size: 10 }],
    session_files: [], assignments: [], assistant_state: [],
  }
  const db: any = {
    storage: { from: () => ({ download: (path: string) => { assert(!path.endsWith('.jpg'), 'photos must not be read'); return Promise.resolve({ data: new Blob([new Uint8Array([1, 2])]) }) } }) },
    from(table: string) {
      let op = 'select', patch: any
      const filters: Record<string, any> = {}
      const run = (single = false) => {
        if (op === 'update') {
          updates.push({ table, patch, filters })
          if (table === 'sessions' && patch.request_alerted_at) { if (alerted) return { data: [], error: null }; alerted = true; return { data: [{ id: 'sess' }], error: null } }
          return { data: [], error: null }
        }
        if (op === 'insert') { if (table === 'assistant_log') alerts.push(patch.body); return { data: null, error: null } }
        let data = rows[table] ?? []
        if (table === 'sessions' && filters.status === 'scheduled') data = [{ tutor_id: 'tA', starts_at: '2026-11-06T13:30:00Z', duration: 60 }]
        else if (table === 'sessions' && alerted && filters.request_alerted_at === null) data = []
        if (table === 'profiles' && filters.id) data = data.filter((p) => p.id === filters.id || (Array.isArray(filters.id) && filters.id.includes(p.id)))
        if (table === 'profiles' && filters.role) data = data.filter((p) => p.role === filters.role)
        return { data: single ? data[0] ?? null : data, error: null }
      }
      const q: any = { select: () => q, eq: (k: string, v: any) => { filters[k] = v; return q }, is: (k: string, v: any) => { filters[k] = v; return q }, in: (k: string, v: any) => { filters[k] = v; return q },
        not: () => q, lt: () => q, lte: () => q, gte: () => q, gt: () => q, order: () => q, limit: () => q,
        update: (v: any) => { op = 'update'; patch = v; return q }, insert: (v: any) => { op = 'insert'; patch = v; return q }, upsert: () => { op = 'insert'; return q },
        single: () => Promise.resolve(run(true)), maybeSingle: () => Promise.resolve(run(true)), then: (r: any) => Promise.resolve(run()).then(r) }
      return q
    },
  }
  return { db: db as SupabaseClient, updates, alerts, ai }
}

Deno.test('Booking intake: reads documents only, sorts them, skips busy tutors, alerts once with the code', async () => {
  const { db, updates, alerts, ai } = fixture()
  const prev = globalThis.fetch
  Deno.env.set('GEMINI_API_KEY', 'k'); Deno.env.set('WHATSAPP_TOKEN', 't'); Deno.env.set('WHATSAPP_PHONE_ID', 'p')
  globalThis.fetch = async (url, init) => {
    const u = String(url), body = String(init?.body ?? '')
    if (u.includes('generativelanguage')) {
      ai.push(body)
      const out = body.includes('pick the best freelance tutor')
        ? { picks: [{ tutor_id: 'tA', reason: 'taught Thermo' }, { tutor_id: 'tB', reason: 'free and strong in cycles' }] }
        : { summary: 'Exam prep on Rankine cycles', topics: ['Rankine'], level: 'Year 2', looks_like_assignment: false, files: [{ name: 'slides.pptx', category: 'lecture_slides', topics: 'Rankine cycle' }] }
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] })
    }
    return Response.json({})
  }
  try {
    const fmt = () => 'Fri 6 Nov, 4:00 pm'
    await alertNewRequests(db, fmt)
    await alertNewRequests(db, fmt)
    const text = alerts.join('\n')
    assert(alerts.length === 1, `one alert, got ${alerts.length}`)
    assert(text.includes('S-1005'), 'alert carries the code')
    assert(text.includes('lecture slides') && text.includes('photo'), 'materials sorted and photos counted')
    assert(text.includes('Sara') && !text.includes('Ahmed —'), 'busy tutor left out')
    assert(!ai.some((b) => b.includes('image/jpeg')), 'photos never sent to the model')
    assert(updates.some((u) => u.patch.ai_brief?.picks?.length === 1), 'brief saved on the booking')
  } finally { globalThis.fetch = prev }
})

Deno.test('Booking intake: materials line handles no files', () => {
  assert(materialsLine({ summary: '', topics: [], level: null, looks_like_assignment: false, files: [], photos: [], picks: [] }) === 'none attached')
})
