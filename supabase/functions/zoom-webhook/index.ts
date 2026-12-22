import '../_shared/ops.ts'
// Zoom → us. Handles Zoom's endpoint check and live session participant events.
// Recordings are transferred Zoom → Drive by the axiom-media worker (no competing raw Zoom links here).
// Every call is verified with the app's Secret Token (x-zm-signature); anything else is refused.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { ingestZoom } from '../_shared/session-disruption.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

async function hmac(message: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env('ZOOM_WEBHOOK_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method !== 'POST' || !env('ZOOM_WEBHOOK_SECRET')) return json({ error: 'not_ready' }, 403)
  const raw = await req.text()
  const ts = req.headers.get('x-zm-request-timestamp') ?? ''
  const signed = `v0=${await hmac(`v0:${ts}:${raw}`)}`
  if (req.headers.get('x-zm-signature') !== signed || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return json({ error: 'bad_signature' }, 401)

  const evt = JSON.parse(raw)

  // Zoom checks the address when you add it (and every few days).
  if (evt.event === 'endpoint.url_validation') {
    const plainToken = evt.payload?.plainToken ?? ''
    return json({ plainToken, encryptedToken: await hmac(plainToken) })
  }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
  // Live meeting events: who is in, who left, early ends (see _shared/session-disruption.ts).
  if (['meeting.started', 'meeting.ended', 'meeting.participant_joined', 'meeting.participant_left'].includes(evt.event)) {
    const work = ingestZoom(db, evt).catch((e) => console.error('[zoom-webhook] ingest', e))
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime
    if (rt?.waitUntil) rt.waitUntil(work); else await work
    return json({ ok: true })
  }
  if (evt.event !== 'recording.completed') return json({ ok: true, ignored: evt.event })
  // Recordings are moved Zoom → Drive by the axiom-media worker and watched securely on axiomacademyeg.com.
  // Never send a competing raw Zoom link or expire/trash a recording from this legacy webhook path.
  return json({ ok: true, skipped: 'drive_managed' })
})
