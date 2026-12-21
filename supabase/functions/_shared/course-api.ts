import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const CORS = { 'Access-Control-Allow-Origin': 'https://axiomacademyeg.com', 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
export const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
export const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

export async function courseRequest(req: Request): Promise<{ db: SupabaseClient; userId: string; role: string } | Response> {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const url = Deno.env.get('SUPABASE_URL')!
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) return reply({ error: 'unauthorized' }, 401)
  const client = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!)
  const { data: { user }, error } = await client.auth.getUser(token)
  if (error || !user) return reply({ error: 'unauthorized' }, 401)
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle()
  if (!profile) return reply({ error: 'profile_missing' }, 403)
  return { db, userId: user.id, role: profile.role }
}
