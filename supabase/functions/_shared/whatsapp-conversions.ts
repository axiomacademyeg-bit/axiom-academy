import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const CONVERSION_DATASET = '1725154105992335'
export const CONVERSION_WABA = '__WA_WABA_ID__'
export const CAMPAIGN_PHONE_ID = '__WA_PHONE_ID__'
export const CONVERSION_API_VERSION = 'v27.0'

export type ClickMessage = { id?: string; from?: string; timestamp?: string; _phoneId?: string; _wabaId?: string; referral?: { ctwa_clid?: unknown } }
/** Only non-personal channel metadata is retained; failures never stop an ordinary message. */
export async function observeCampaignInbound(db: SupabaseClient, m: ClickMessage): Promise<void> {
  if (m._phoneId !== CAMPAIGN_PHONE_ID) return
  try { await db.rpc('observe_whatsapp_capture', { p_waba: m._wabaId ?? null, p_referral: typeof m.referral?.ctwa_clid === 'string' && Boolean(m.referral.ctwa_clid) }) } catch { /* No payload logging. */ }
}

/** Called after signature verification, before acknowledging Meta, including while replies are paused. */
export async function captureAdClick(db: SupabaseClient, m: ClickMessage): Promise<void> {
  const click = m.referral?.ctwa_clid
  if (m._phoneId !== CAMPAIGN_PHONE_ID || m._wabaId !== CONVERSION_WABA || typeof click !== 'string' || !click || click.length > 2048) return
  if (!m.id || !/^[1-9]\d{7,14}$/.test(m.from ?? '') || !/^\d{10}$/.test(m.timestamp ?? '')) return
  const { error } = await db.rpc('capture_whatsapp_ad_click', {
    p_message_id: m.id, p_phone: m.from, p_click: click,
    p_at: new Date(Number(m.timestamp) * 1000).toISOString(), p_phone_id: m._phoneId, p_waba: m._wabaId,
  })
  // No provider response/payload/identifier is logged, including on database failure.
  if (error) throw new Error('ad attribution persistence failed')
}

type Purchase = { event_id: string; event_time: string; amount: number; currency: string }
export function purchasePayload(p: Purchase, click: string, testCode?: string) {
  return {
    data: [{ event_name: 'Purchase', event_id: p.event_id, event_time: Math.floor(Date.parse(p.event_time) / 1000),
      action_source: 'business_messaging', messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: CONVERSION_WABA, ctwa_clid: click },
      custom_data: { currency: p.currency, value: Number(p.amount) } }],
    ...(testCode ? { test_event_code: testCode } : {}),
  }
}

export type Delivery = { state: 'accepted' | 'retry' | 'blocked' | 'unknown'; code?: number; subcode?: number }
/** Meta Business Messaging does not promise event-ID deduplication. Never resend an uncertain acceptance. */
export async function deliverPurchase(payload: ReturnType<typeof purchasePayload>, token: string, send: typeof fetch = fetch): Promise<Delivery> {
  try {
    const res = await send(`https://graph.facebook.com/${CONVERSION_API_VERSION}/${CONVERSION_DATASET}/events`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
    })
    // JSON parsing or a 5xx could follow acceptance; keep the outcome uncertain.
    const j = await res.json()
    if (res.ok && j.events_received === 1) return { state: 'accepted' }
    const code = typeof j.error?.code === 'number' ? j.error.code : undefined
    const subcode = typeof j.error?.error_subcode === 'number' ? j.error.error_subcode : undefined
    if (res.status >= 500 || !j.error) return { state: 'unknown', code, subcode }
    const retryable = res.status === 429 || [4, 17, 32, 613].includes(code ?? 0) || j.error?.is_transient === true
    return { state: retryable ? 'retry' : 'blocked', code, subcode }
  } catch { return { state: 'unknown' } }
}

/** Runs from the existing authenticated minute cron. No Meta dependency in the payment transaction. */
export async function runWhatsAppPurchases(db: SupabaseClient): Promise<void> {
  const { refreshConversionChecks, connectionReady } = await import('./whatsapp-conversion-operations.ts')
  const { error: maintenanceError } = await db.rpc('maintain_whatsapp_conversions')
  if (maintenanceError) throw new Error('conversion maintenance failed')
  const connection = await refreshConversionChecks(db)
  const token = Deno.env.get('META_WHATSAPP_CONVERSIONS_TOKEN')?.trim()
  if (!token || !connectionReady(connection)) return // Never assume the existing WhatsApp sending credential has conversion permission.
  for (let i = 0; i < 10; i++) {
    const { data: rows, error } = await db.rpc('claim_whatsapp_purchase')
    if (error) throw new Error('purchase claim failed')
    const row = rows?.[0]
    if (!row) return
    const { data: click, error: clickError } = await db.from('whatsapp_ad_clicks').select('ctwa_clid').eq('id', row.click_id).single()
    const { data: settings, error: settingsError } = await db.from('whatsapp_conversion_settings').select('enabled, verification_event_id, verification_test_code').eq('id', true).single()
    if (settingsError) throw new Error('conversion settings unavailable')
    const testCode = !settings.enabled && settings.verification_event_id === row.id ? settings.verification_test_code : undefined
    const result: Delivery = clickError || !click?.ctwa_clid ? { state: 'blocked' } : await deliverPurchase(purchasePayload(row, click.ctwa_clid, testCode ?? undefined), token)
    const { error: saveError } = await db.from('whatsapp_purchase_outbox').update({
      state: result.state, error_code: result.code ?? null, error_subcode: result.subcode ?? null,
      accepted_at: result.state === 'accepted' ? new Date().toISOString() : null,
      next_attempt_at: new Date(Date.now() + Math.min(6 * 3600, 60 * 2 ** Math.min(row.attempts, 8)) * 1000).toISOString(),
    }).eq('id', row.id).eq('state', 'sending').eq('claim_token', row.claim_token)
    if (saveError) throw new Error('purchase outcome persistence failed') // Stale sending becomes unknown, never automatic replay.
  }
}
