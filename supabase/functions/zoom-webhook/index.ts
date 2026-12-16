// Zoom → us. Handles Zoom's endpoint check and "recording.completed":
// saves the share link (passcode included) on the session, marks it completed, emails the student.
// Every call is verified with the app's Secret Token (x-zm-signature); anything else is refused.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { sendSessionUpdate } from '../_shared/session-messaging.ts'
import { waNumber, notifyAdmin } from '../_shared/relay.ts'
import { deliverRecordings, ingestZoom } from '../_shared/session-disruption.ts'
import { zoomToken } from '../_shared/sessions.ts'
import { allowRecordingDownload } from '../_shared/zoom-links.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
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

  const obj = evt.payload?.object ?? {}
  // A booking can have several meetings (replacement links): find it through any of them.
  const { data: part } = await db.from('session_meetings').select('session_id').eq('meeting_id', String(obj.id)).maybeSingle()
  const { data: s } = part
    ? await db.from('sessions').select('*').eq('id', part.session_id).maybeSingle()
    : await db.from('sessions').select('*').eq('zoom_meeting_id', String(obj.id)).maybeSingle()
  if (!s || !obj.share_url) return json({ ok: true, matched: false })
  if (obj.uuid) {
    const token = await zoomToken().catch(() => null)
    if (token) await allowRecordingDownload(token, String(obj.uuid))
  }

  const pass = obj.recording_play_passcode as string | undefined
  const link = pass ? `${obj.share_url}${obj.share_url.includes('?') ? '&' : '?'}pwd=${encodeURIComponent(pass)}` : obj.share_url
  if (part) await db.from('session_meetings').update({ recording_url: link }).eq('meeting_id', String(obj.id))
  // Several meetings: all recordings go out together, as part 1, part 2 … (also retried every minute).
  if ((s.replacement_links ?? 0) > 0) {
    await db.from('sessions').update({ recording_url: link, recording_ready_at: s.recording_ready_at ?? new Date().toISOString() }).eq('id', s.id)
    await deliverRecordings(db, s.id)
    return json({ ok: true, matched: true, parts: true })
  }
  const first = !s.recording_url
  const readyAt = s.recording_ready_at ?? new Date().toISOString()
  await db.from('sessions').update({ recording_url: link, recording_ready_at: readyAt, ...(s.status === 'scheduled' ? { status: 'completed' } : {}) }).eq('id', s.id)
  // Zoom deletes recordings after 2 days (account setting).
  const until = new Intl.DateTimeFormat('en-GB', { timeZone: s.student_timezone ?? 'Asia/Qatar', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(Date.parse(readyAt) + 48 * 3600e3))

  // Email once (Zoom can resend the event).
  if (first && env('RESEND_API_KEY')) {
    const [{ data: student }, { data: subject }] = await Promise.all([
      db.from('profiles').select('full_name, email').eq('id', s.student_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    if (student?.email) {
      const title = subject?.title ?? 'your session'
      const name = esc((student.full_name ?? '').split(' ')[0] || 'there')
      const html = `<div style="font-family:Helvetica,Arial,sans-serif;max-width:520px;margin:auto;color:#141414;line-height:1.5">
        <p style="margin:0 0 4px;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#C2415F">Recording ready</p>
        <p style="margin:0 0 6px;font-size:22px;font-weight:800">${esc(title)}</p>
        <p style="margin:0 0 18px">Hi ${name}, the recording of your session is ready. It is available for <b>48 hours</b>, until <b>${esc(until)}</b> (your time). You can watch it online or download it to keep a copy.</p>
        <p style="margin:0 0 18px"><a href="${esc(link)}" style="display:inline-block;padding:14px 28px;background:#3A3A38;color:#fff;font-weight:700;text-decoration:none;border-radius:10px">Watch recording</a></p>
        <div dir="rtl" style="text-align:right"><p style="margin:0">تسجيل جلستك جاهز ومتاح لمدة 48 ساعة فقط — <a href="${esc(link)}" style="color:#3A3A38">شاهد التسجيل</a></p></div>
        <p style="margin:22px 0 0;font-size:12px;color:#8A8A85">Axiom Academy · Also in the app under My sessions → Past.</p></div>`
      await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [student.email], subject: `Recording ready: ${title}`, html }),
      })
    }
  }
  // WhatsApp once, claimed first so a resent event can't double-send.
  const { data: claimed } = await db.from('sessions').update({ recording_wa_sent_at: new Date().toISOString() }).eq('id', s.id).is('recording_wa_sent_at', null).select('id')
  if (claimed?.length) {
    const [{ data: student }, { data: subject }] = await Promise.all([
      db.from('profiles').select('phone').eq('id', s.student_id).maybeSingle(),
      s.subject_id ? db.from('subjects').select('title').eq('id', s.subject_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const to = waNumber(student?.phone)
    if (to) {
      const title = subject?.title ?? 'your'
      const sent = await sendSessionUpdate(db, to, 'student', `📹 تسجيل حصة ${title} جاهز، ومتاح لمدة 48 ساعة (حتى ${until}).\n${link}`,
        [{ name: 'session_recording_ready', params: [title, until, link] }])
      if (!sent.id) await notifyAdmin(db, `⚠️ Recording ready but WhatsApp to the student failed (email sent): ${s.id}\n${sent.error ?? ''}`)
    }
  }
  return json({ ok: true, matched: true })
})
