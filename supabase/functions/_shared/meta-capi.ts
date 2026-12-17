import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

/** Axiom's own pixel/dataset id (secret META_PIXEL_ID). Unset = no events are sent. */
export const PIXEL_ID = Deno.env.get('META_PIXEL_ID')?.trim() ?? ''
const GRAPH_VERSION = 'v21.0'

export type CapiEventName = 'Purchase' | 'Schedule' | 'Lead' | 'CompleteRegistration' | 'SubmitAssignmentRequest'

export async function sha256Normalized(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Normalize email per Meta CAPI spec: trim and lowercase. */
export async function hashEmail(email: string | null | undefined): Promise<string | null> {
  const clean = (email ?? '').trim().toLowerCase()
  if (!clean || !clean.includes('@')) return null
  return sha256Normalized(clean)
}

/** Normalize phone per Meta CAPI spec: digits only, strip leading 00, include country code. */
export async function hashPhone(phone: string | null | undefined): Promise<string | null> {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^00/, '')
  if (digits.length < 8 || digits.startsWith('0')) return null
  return sha256Normalized(digits)
}

export async function enqueueMetaCapiEvent(
  db: SupabaseClient,
  opts: {
    eventId: string
    eventName: CapiEventName
    actionSource?: 'system_generated' | 'website' | 'app' | 'business_messaging'
    studentId?: string | null
    sessionId?: string | null
    email?: string | null
    phone?: string | null
    value?: number | null
    currency?: string | null
    customData?: Record<string, unknown>
  },
): Promise<{ queued: boolean; sent: boolean }> {
  let email = opts.email ?? null
  let phone = opts.phone ?? null
  if (opts.studentId && (!email || !phone)) {
    const { data: student } = await db
      .from('profiles')
      .select('email, phone, analytics_opt_out')
      .eq('id', opts.studentId)
      .maybeSingle()
    if (student?.analytics_opt_out) {
      return { queued: false, sent: false }
    }
    email = email ?? student?.email ?? null
    phone = phone ?? student?.phone ?? null
  }

  const [emHash, phHash] = await Promise.all([hashEmail(email), hashPhone(phone)])
  const userData: Record<string, unknown> = {}
  if (emHash) userData.em = [emHash]
  if (phHash) userData.ph = [phHash]
  if (opts.studentId) userData.external_id = [await sha256Normalized(opts.studentId)]

  const eventTime = Math.floor(Date.now() / 1000)
  const customData: Record<string, unknown> = { ...(opts.customData ?? {}) }
  if (typeof opts.value === 'number') customData.value = opts.value
  if (opts.currency) customData.currency = opts.currency

  const eventPayload = {
    event_name: opts.eventName,
    event_time: eventTime,
    event_id: opts.eventId,
    action_source: opts.actionSource ?? 'system_generated',
    user_data: userData,
    custom_data: customData,
  }

  const { data: inserted, error } = await db
    .from('meta_capi_events')
    .upsert(
      {
        event_id: opts.eventId,
        pixel_id: PIXEL_ID,
        event_name: opts.eventName,
        action_source: opts.actionSource ?? 'system_generated',
        student_id: opts.studentId ?? null,
        session_id: opts.sessionId ?? null,
        value: opts.value ?? null,
        currency: opts.currency ?? null,
        payload: eventPayload,
      },
      { onConflict: 'event_id', ignoreDuplicates: true },
    )
    .select('id, status')
    .maybeSingle()

  if (error || !inserted) return { queued: false, sent: false }
  if (inserted.status === 'sent') return { queued: true, sent: true }

  const sent = await deliverMetaCapiRow(db, inserted.id, eventPayload)
  return { queued: true, sent }
}

async function deliverMetaCapiRow(
  db: SupabaseClient,
  rowId: string,
  eventPayload: Record<string, unknown>,
  send: typeof fetch = fetch,
): Promise<boolean> {
  const token = Deno.env.get('META_CAPI_ACCESS_TOKEN')?.trim()
  if (!token || !PIXEL_ID) return false

  try {
    const res = await send(`https://graph.facebook.com/${GRAPH_VERSION}/${PIXEL_ID}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: [eventPayload],
        access_token: token,
      }),
      signal: AbortSignal.timeout(8000),
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok) {
      await db
        .from('meta_capi_events')
        .update({
          status: 'sent',
          attempts: 1,
          response_code: res.status,
          sent_at: new Date().toISOString(),
          error_message: null,
        })
        .eq('id', rowId)
      return true
    }
    await db
      .from('meta_capi_events')
      .update({
        status: 'failed',
        response_code: res.status,
        error_message: String(body?.error?.message ?? `HTTP ${res.status}`).slice(0, 300),
      })
      .eq('id', rowId)
    return false
  } catch (err) {
    await db
      .from('meta_capi_events')
      .update({
        status: 'failed',
        error_message: String(err).slice(0, 300),
      })
      .eq('id', rowId)
    return false
  }
}

/** Retries pending/failed Meta CAPI events when META_CAPI_ACCESS_TOKEN is configured. */
export async function flushMetaCapiEvents(db: SupabaseClient, send: typeof fetch = fetch): Promise<number> {
  const token = Deno.env.get('META_CAPI_ACCESS_TOKEN')?.trim()
  if (!token || !PIXEL_ID) return 0

  const { data: rows } = await db
    .from('meta_capi_events')
    .select('id, attempts, payload')
    .in('status', ['pending', 'failed'])
    .lt('attempts', 5)
    .order('created_at', { ascending: true })
    .limit(20)

  let sentCount = 0
  for (const r of rows ?? []) {
    await db.from('meta_capi_events').update({ attempts: (r.attempts ?? 0) + 1 }).eq('id', r.id)
    const ok = await deliverMetaCapiRow(db, r.id, r.payload as Record<string, unknown>, send)
    if (ok) sentCount++
  }
  return sentCount
}

/**
 * Phase 5: Nightly sync of student value tiers (new, active, loyal) to Meta Custom Audiences
 * when META_AD_ACCOUNT_ID and META_CAPI_ACCESS_TOKEN are configured.
 * Respects analytics_opt_out and sends SHA-256 hashed email & phone only.
 */
export async function syncMetaCustomAudiences(db: SupabaseClient, send: typeof fetch = fetch): Promise<{ synced: boolean; counts: Record<string, number> }> {
  const token = Deno.env.get('META_CAPI_ACCESS_TOKEN')?.trim()
  const adAccount = Deno.env.get('META_AD_ACCOUNT_ID')?.trim()?.replace(/^act_/, '')
  const counts: Record<string, number> = { new: 0, active: 0, loyal: 0 }
  if (!token || !adAccount) return { synced: false, counts }

  const { data: students } = await db
    .from('profiles')
    .select('id, email, phone, analytics_opt_out, signup_source')
    .eq('role', 'student')
    .in('signup_source', ['web', 'ios', 'android'])

  const { data: paidSessions } = await db
    .from('sessions')
    .select('student_id')
    .eq('payment_state', 'paid')
    .eq('is_test', false)

  const paidMap = new Map<string, number>()
  for (const s of paidSessions ?? []) {
    paidMap.set(s.student_id, (paidMap.get(s.student_id) ?? 0) + 1)
  }

  const buckets: Record<'new' | 'active' | 'loyal', string[][]> = { new: [], active: [], loyal: [] }
  const optOutRows: string[][] = []

  for (const st of students ?? []) {
    const [em, ph] = await Promise.all([hashEmail(st.email), hashPhone(st.phone)])
    if (!em && !ph) continue
    const row = [em ?? '', ph ?? '']
    if (st.analytics_opt_out) {
      optOutRows.push(row)
      continue
    }
    const paid = paidMap.get(st.id) ?? 0
    const tier: 'new' | 'active' | 'loyal' = paid >= 3 ? 'loyal' : paid >= 1 ? 'active' : 'new'
    buckets[tier].push(row)
    counts[tier]++
  }

  const audienceIds: Record<'new' | 'active' | 'loyal', string | undefined> = {
    new: Deno.env.get('META_AUDIENCE_NEW_ID')?.trim(),
    active: Deno.env.get('META_AUDIENCE_ACTIVE_ID')?.trim(),
    loyal: Deno.env.get('META_AUDIENCE_LOYAL_ID')?.trim(),
  }

  for (const tier of ['new', 'active', 'loyal'] as const) {
    const audId = audienceIds[tier]
    if (!audId) continue
    if (buckets[tier].length > 0) {
      await send(`https://graph.facebook.com/${GRAPH_VERSION}/${audId}/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: { schema: ['EMAIL', 'PHONE'], data: buckets[tier] },
          access_token: token,
        }),
      }).catch(() => {})
    }
    if (optOutRows.length > 0) {
      await send(`https://graph.facebook.com/${GRAPH_VERSION}/${audId}/users`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: { schema: ['EMAIL', 'PHONE'], data: optOutRows },
          access_token: token,
        }),
      }).catch(() => {})
    }
  }

  return { synced: true, counts }
}
