// Phone push notifications for the Axiom Academy app.
// iOS: straight to Apple (APNs, token-based .p8 key). Android: Firebase Cloud Messaging HTTP v1.
// Secrets: APNS_KEY_P8, APNS_KEY_ID, APPLE_TEAM_ID, FCM_SERVICE_ACCOUNT (the Firebase service-account JSON).
// A push never throws and never blocks the WhatsApp/email message it accompanies.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

const BUNDLE_ID = 'com.axiomacademyeg.app'
const env = (k: string) => Deno.env.get(k) ?? ''

export type PushText = { title: string; body: string }
/** url: an in-app path opened on tap. open: an https payment page opened instead (Ziina only, checked in the app). */
export type Push = { en: PushText; ar: PushText; url?: string; open?: string }

const b64url = (b: Uint8Array | string) => {
  const bytes = typeof b === 'string' ? new TextEncoder().encode(b) : b
  let s = ''
  for (const x of bytes) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const pemBytes = (pem: string) => Uint8Array.from(atob(pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0))

async function signJwt(header: Record<string, unknown>, claims: Record<string, unknown>, pem: string, alg: 'ES256' | 'RS256') {
  const key = await crypto.subtle.importKey('pkcs8', pemBytes(pem),
    alg === 'ES256' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`
  const sig = await crypto.subtle.sign(alg === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input))
  return `${input}.${b64url(new Uint8Array(sig))}`
}

// Apple accepts one provider token for up to an hour; refresh after 40 minutes.
let apns: { jwt: string; at: number } | null = null
async function apnsJwt() {
  if (apns && Date.now() - apns.at < 40 * 60e3) return apns.jwt
  const jwt = await signJwt({ alg: 'ES256', kid: env('APNS_KEY_ID') }, { iss: env('APPLE_TEAM_ID'), iat: Math.floor(Date.now() / 1000) }, env('APNS_KEY_P8'), 'ES256')
  apns = { jwt, at: Date.now() }
  return jwt
}

let fcm: { token: string; exp: number; project: string } | null = null
async function fcmAuth() {
  if (fcm && Date.now() < fcm.exp) return fcm
  const sa = JSON.parse(env('FCM_SERVICE_ACCOUNT'))
  const now = Math.floor(Date.now() / 1000)
  const assertion = await signJwt({ alg: 'RS256', typ: 'JWT' }, {
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }, sa.private_key, 'RS256')
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  const j = await r.json()
  if (!j.access_token) throw new Error(`fcm auth: ${JSON.stringify(j).slice(0, 200)}`)
  fcm = { token: j.access_token, exp: Date.now() + 50 * 60e3, project: sa.project_id }
  return fcm
}

/** 'gone' means the token is dead and is deleted. */
async function sendApns(token: string, t: PushText, url?: string, open?: string): Promise<'ok' | 'gone' | 'error'> {
  const payload = JSON.stringify({ aps: { alert: { title: t.title, body: t.body }, sound: 'default' }, url, open })
  // TestFlight and App Store builds use production; a build run from Xcode uses the sandbox.
  for (const host of ['api.push.apple.com', 'api.sandbox.push.apple.com']) {
    const r = await fetch(`https://${host}/3/device/${token}`, {
      method: 'POST',
      headers: { authorization: `bearer ${await apnsJwt()}`, 'apns-topic': BUNDLE_ID, 'apns-push-type': 'alert', 'apns-priority': '10' },
      body: payload,
    })
    if (r.ok) return 'ok'
    const reason = (await r.json().catch(() => ({})))?.reason ?? r.status
    if (reason === 'BadDeviceToken') continue                    // maybe the other environment
    if (r.status === 410 || reason === 'Unregistered') return 'gone'
    console.error('[push] apns', host, reason)
    return 'error'
  }
  return 'gone'
}

async function sendFcm(token: string, t: PushText, url?: string, open?: string): Promise<'ok' | 'gone' | 'error'> {
  const auth = await fcmAuth()
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${auth.project}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title: t.title, body: t.body }, data: { ...(url ? { url } : {}), ...(open ? { open } : {}) }, android: { priority: 'HIGH', notification: { sound: 'default' } } } }),
  })
  if (r.ok) return 'ok'
  const text = await r.text()
  if (r.status === 404 || text.includes('UNREGISTERED')) return 'gone'
  console.error('[push] fcm', r.status, text.slice(0, 300))
  return 'error'
}

/** Sends to every phone the user is signed in on, in the language each phone uses. Returns how many got it. */
export async function pushUser(db: SupabaseClient, userId: string | null | undefined, p: Push): Promise<number> {
  if (!userId) return 0
  try {
    const { data: rows } = await db.from('push_tokens').select('token, platform, lang').eq('user_id', userId)
    let sent = 0
    for (const row of rows ?? []) {
      const t = row.lang === 'ar' ? p.ar : p.en
      try {
        if (row.platform === 'ios' && !env('APNS_KEY_P8')) continue
        if (row.platform === 'android' && !env('FCM_SERVICE_ACCOUNT')) continue
        const res = row.platform === 'ios' ? await sendApns(row.token, t, p.url, p.open) : await sendFcm(row.token, t, p.url, p.open)
        if (res === 'ok') sent++
        if (res === 'gone') await db.from('push_tokens').delete().eq('token', row.token)
      } catch (e) { console.error('[push] send', row.platform, e) }
    }
    return sent
  } catch (e) {
    console.error('[push]', e)
    return 0
  }
}
