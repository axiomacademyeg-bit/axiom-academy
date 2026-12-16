import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { CAMPAIGN_PHONE_ID, CONVERSION_API_VERSION, CONVERSION_DATASET, CONVERSION_WABA } from './whatsapp-conversions.ts'

const APP_ID = '__META_APP_ID__'
const digitPhone = (phone: unknown) => String(phone ?? '').replace(/\D/g, '').replace(/^00/, '')
const digest = async (token: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))).map((b) => b.toString(16).padStart(2, '0')).join('')
export type ConnectionCheck = { checked_at: string; token_digest: string; token_valid: boolean; permissions_valid: boolean; phone_valid: boolean; dataset_linked: boolean; error_codes: number[] }
export const connectionReady = (c: Pick<ConnectionCheck, 'token_valid' | 'permissions_valid' | 'phone_valid' | 'dataset_linked'> | null) => Boolean(c?.token_valid && c.permissions_valid && c.phone_valid && c.dataset_linked)

/** No provider messages or response objects leave this module; they can contain personal identifiers. */
export async function checkMetaConnection(token: string, send: typeof fetch = fetch): Promise<ConnectionCheck> {
  const result: ConnectionCheck = { checked_at: new Date().toISOString(), token_digest: await digest(token), token_valid: false, permissions_valid: false, phone_valid: false, dataset_linked: false, error_codes: [] }
  if (!token) return result
  const get = async (path: string): Promise<Record<string, unknown>> => {
    try {
      const response = await send(`https://graph.facebook.com/${CONVERSION_API_VERSION}/${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) })
      const json = await response.json()
      if (json.error) { if (Number.isInteger(json.error.code)) result.error_codes.push(json.error.code); return {} }
      return response.ok ? json : {}
    } catch { return {} }
  }
  const [debug, phones, dataset] = await Promise.all([
    get(`debug_token?input_token=${encodeURIComponent(token)}`),
    get(`${CONVERSION_WABA}/phone_numbers?fields=id,display_phone_number`),
    get(`${CONVERSION_WABA}/dataset`),
  ])
  const data = debug.data as { is_valid?: boolean; app_id?: string; scopes?: string[] } | undefined
  result.token_valid = data?.is_valid === true && String(data.app_id) === APP_ID
  result.permissions_valid = ['whatsapp_business_management', 'whatsapp_business_manage_events'].every((s) => data?.scopes?.includes(s))
  result.phone_valid = Array.isArray(phones.data) && phones.data.some((p: { id?: string; display_phone_number?: string }) => String(p.id) === CAMPAIGN_PHONE_ID && digitPhone(p.display_phone_number) === '201100359496')
  const ids = [dataset, ...(Array.isArray(dataset.data) ? dataset.data : dataset.data ? [dataset.data] : [])] as Array<{ id?: unknown; dataset_id?: unknown }>
  result.dataset_linked = ids.some((d) => String(d.id ?? d.dataset_id) === CONVERSION_DATASET)
  result.error_codes = [...new Set(result.error_codes)].sort((a, b) => a - b)
  return result
}

/** Minute cron caches reads for 30 minutes, but credential replacement always forces a fresh check. */
export async function refreshConversionChecks(db: SupabaseClient, force = false, send: typeof fetch = fetch): Promise<ConnectionCheck> {
  const token = Deno.env.get('META_WHATSAPP_CONVERSIONS_TOKEN')?.trim() ?? ''
  const fingerprint = await digest(token)
  const { data: previous } = await db.from('whatsapp_conversion_checks').select('*').eq('id', true).maybeSingle()
  if (!force && previous?.token_digest === fingerprint && Date.parse(previous.checked_at) > Date.now() - 30 * 60000) return previous
  const check = await checkMetaConnection(token, send)
  const { error } = await db.from('whatsapp_conversion_checks').upsert({ id: true, ...check })
  if (error) throw new Error('conversion connection check could not be saved')
  return check
}

export async function conversionOwner(db: SupabaseClient, by: { id?: string; phone?: string }): Promise<string | null> {
  if (!by.id && !by.phone) return null
  const { data, error } = await db.from('profiles').select('id, phone').eq('role', 'admin').eq('admin_role', 'OWNER')
  if (error) return null
  return (data ?? []).find((p) => by.id ? p.id === by.id : digitPhone(p.phone) === digitPhone(by.phone))?.id ?? null
}

/** Safe for the owner assistant. Never select raw clicks, message IDs, contact hashes, token digests or test codes. */
export async function conversionStatus(db: SupabaseClient) {
  const [settings, checks, capture, clicks, bindings, firstPaid, events] = await Promise.all([
    db.from('whatsapp_conversion_settings').select('enabled, dataset_id, waba_id, verification_event_id, verification_seen_at').eq('id', true).single(),
    db.from('whatsapp_conversion_checks').select('checked_at, token_valid, permissions_valid, phone_valid, dataset_linked, error_codes').eq('id', true).maybeSingle(),
    db.from('whatsapp_capture_health').select('last_inbound_at, last_referral_at, observed_waba_id').eq('phone_number_id', CAMPAIGN_PHONE_ID).maybeSingle(),
    db.from('whatsapp_ad_clicks').select('id', { count: 'exact', head: true }),
    db.from('session_ad_attribution').select('session_id', { count: 'exact', head: true }),
    db.from('whatsapp_first_paid').select('student_id', { count: 'exact', head: true }),
    db.from('whatsapp_purchase_outbox').select('id, session_id, event_id, event_time, amount, currency, state, attempts, error_code, error_subcode, accepted_at, next_attempt_at').order('event_time', { ascending: false }).limit(100),
  ])
  if ([settings, checks, capture, clicks, bindings, firstPaid, events].some((r) => r.error)) return { error: 'conversion_status_unavailable' }
  const codes = new Map<string, number>()
  const ids = [...new Set((events.data ?? []).map((e) => e.session_id))]
  if (ids.length) {
    const { data } = await db.from('sessions').select('id, ref').in('id', ids)
    for (const s of data ?? []) codes.set(s.id, s.ref)
  }
  return {
    settings: settings.data, connection: checks.data,
    connection_fresh: Boolean(checks.data && Date.parse(checks.data.checked_at) > Date.now() - 3600000),
    capture: capture.data, captured_referrals: clicks.count, attributed_bookings: bindings.count, first_paid_records: firstPaid.count,
    events: (events.data ?? []).map(({ session_id, ...e }) => ({ ...e, session: codes.has(session_id) ? `S-${codes.get(session_id)}` : null })),
    verification: 'API acceptance and Events Manager visibility are separate. Never invent a sale; Meta test codes are not a sandbox. Delivery remains disabled until an accepted genuine paid event is confirmed visible by the owner.',
  }
}

export async function ownerConversionRequest(db: SupabaseClient, by: { id?: string; phone?: string }, request: { step?: unknown; event_id?: unknown; test_code?: unknown; confirmed_seen?: unknown }) {
  const owner = await conversionOwner(db, by)
  if (!owner) return { error: 'owner_required' }
  if (request.step === 'check') { await refreshConversionChecks(db, true); return conversionStatus(db) }
  if (!request.step || request.step === 'status') return conversionStatus(db)
  if (!['pause', 'retry', 'verify_send', 'verify_seen', 'enable'].includes(String(request.step))) return { error: 'invalid_action' }
  const event = typeof request.event_id === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(request.event_id) ? request.event_id : null
  if (['retry', 'verify_send', 'verify_seen'].includes(String(request.step)) && !event) return { error: 'event_required' }
  if (['retry', 'verify_send', 'enable'].includes(String(request.step))) await refreshConversionChecks(db, true)
  const { data, error } = await db.rpc('whatsapp_conversion_action', {
    p_actor: owner, p_action: String(request.step), p_event: event,
    p_test_code: typeof request.test_code === 'string' ? request.test_code : null,
    p_confirm_seen: request.confirmed_seen === true,
  })
  return error ? { error: 'conversion_action_failed' } : data
}
