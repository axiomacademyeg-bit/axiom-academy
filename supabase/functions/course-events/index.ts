import '../_shared/ops.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { handleCourseEvent, type RecordEventOutcome } from '../_shared/course-events-handler.ts'

Deno.serve(async (req) => {
  const url = Deno.env.get('SUPABASE_URL')!
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  return await handleCourseEvent(req, {
    recordEvent: async (args) => {
      const { data, error } = await db.rpc('record_public_course_event', args)
      return { data: (data as RecordEventOutcome | null) ?? null, error }
    },
    getUserId: async (token) => {
      const anon = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!)
      const { data: { user } } = await anon.auth.getUser(token)
      return user?.id ?? null
    },
  })
})
