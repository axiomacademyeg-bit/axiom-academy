import { createClient } from 'npm:@supabase/supabase-js@2'
import { CORS, reply, uuid } from '../_shared/course-api.ts'

const PUBLIC_EVENTS = new Set(['course_view', 'preview_play'])

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const input = await req.json().catch(() => ({}))
  const eventName = String(input.event_name ?? '')
  if (!uuid(input.course_id) || !PUBLIC_EVENTS.has(eventName)) return reply({ error: 'invalid_input' }, 400)

  const url = Deno.env.get('SUPABASE_URL')!
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: course } = await db.from('courses').select('id,status').eq('id', input.course_id).maybeSingle()
  if (!course || course.status !== 'published') return reply({ error: 'not_found' }, 404)

  let userId: string | null = null
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (token) {
    const anon = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!)
    const { data: { user } } = await anon.auth.getUser(token)
    userId = user?.id ?? null
  }
  const sessionKey = typeof input.session_key === 'string' ? input.session_key.replace(/[^\w-]/g, '').slice(0, 64) : null
  const meta: Record<string, unknown> = {}
  if (uuid(input.lecture_id)) meta.lecture_id = input.lecture_id
  if (typeof input.ref === 'string' && input.ref.trim()) meta.ref = input.ref.trim().slice(0, 32)

  const { error } = await db.from('course_events').insert({
    course_id: course.id,
    user_id: userId,
    session_key: sessionKey || null,
    event_name: eventName,
    meta,
  })
  if (error) return reply({ error: 'log_failed' }, 500)
  return reply({ ok: true })
})
