import '../_shared/ops.ts'
// Dry-run test bench for the assistant (brain.ts): decides on a real chat, sends and changes nothing.
// Protected by the BRAIN_EVAL_TOKEN secret. Body: { number, line, text? , image_b64?, image_mime?, before? }
import { createClient } from 'npm:@supabase/supabase-js@2'
import { brain } from '../_shared/brain.ts'
Deno.serve(async (req) => {
  const token = Deno.env.get('BRAIN_EVAL_TOKEN')
  if (req.method !== 'POST' || !token || req.headers.get('x-eval-token') !== token) return new Response('forbidden', { status: 403 })
  const b = await req.json().catch(() => null)
  if (!b?.number || !['tutoring', 'academy'].includes(b.line)) return Response.json({ error: 'number and line required' }, { status: 400 })
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const m = b.image_b64
    ? { id: `eval-${Date.now()}`, from: b.number, type: 'image', image: { _b64: b.image_b64, mime_type: b.image_mime ?? 'image/png', caption: b.text ?? undefined } }
    : { id: `eval-${Date.now()}`, from: b.number, type: 'text', text: { body: String(b.text ?? '') } }
  const started = Date.now()
  const res = await brain(db, m, b.line, { dryRun: true, beforeIso: b.before, model: b.model })
  return Response.json({ ms: Date.now() - started, ...res })
})
