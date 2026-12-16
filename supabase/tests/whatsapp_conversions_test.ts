import { assertEquals, assertRejects } from 'jsr:@std/assert'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { captureAdClick, CONVERSION_DATASET, deliverPurchase, purchasePayload } from '../functions/_shared/whatsapp-conversions.ts'

const purchase = { event_id: 'pa-wa-first-paid-fixture', event_time: '2026-11-08T12:00:00Z', amount: 75, currency: 'AED' }
const message = { id: 'wamid.fixture', from: '97455500001', timestamp: '1794139200', _phoneId: '__WA_PHONE_ID__', _wabaId: '__WA_WABA_ID__', referral: { ctwa_clid: 'synthetic-test-click' } }
Deno.test('capture ignores ordinary messages and other business numbers/accounts', async () => {
  let calls = 0
  const db = { rpc: () => { calls++; return { error: null } } } as unknown as SupabaseClient
  await captureAdClick(db, { ...message, referral: undefined })
  await captureAdClick(db, { ...message, _phoneId: 'other' })
  await captureAdClick(db, { ...message, _wabaId: 'other' })
  await captureAdClick(db, { ...message, from: 'not-a-phone' })
  assertEquals(calls, 0)
  await captureAdClick(db, message)
  assertEquals(calls, 1)
})
Deno.test('capture database failure propagates a sanitized error to request a webhook retry', async () => {
  const db = { rpc: () => ({ error: { message: 'sensitive database detail' } }) } as unknown as SupabaseClient
  await assertRejects(() => captureAdClick(db, message), Error, 'ad attribution persistence failed')
})
Deno.test('minimal Business Messaging Purchase targets only the separate dataset', async () => {
  const payload = purchasePayload(purchase, 'synthetic-test-click')
  assertEquals(payload.data[0].user_data, { whatsapp_business_account_id: '__WA_WABA_ID__', ctwa_clid: 'synthetic-test-click' })
  assertEquals(payload.data[0].custom_data, { value: 75, currency: 'AED' })
  assertEquals(payload.data[0].action_source, 'business_messaging')
  assertEquals(payload.data[0].messaging_channel, 'whatsapp')
  assertEquals('test_event_code' in payload, false)
  const result = await deliverPurchase(payload, 'fixture-token', ((url: string | URL | Request, init?: RequestInit) => {
    assertEquals(String(url), `https://graph.facebook.com/v27.0/${CONVERSION_DATASET}/events`)
    assertEquals((init?.headers as Record<string, string>).Authorization, 'Bearer fixture-token')
    assertEquals(JSON.parse(String(init?.body)), payload)
    return Promise.resolve(Response.json({ events_received: 1 }))
  }) as typeof fetch)
  assertEquals(result.state, 'accepted')
})
Deno.test('explicit rate-limit rejection followed by retry preserves the event and accepts once', async () => {
  const payload = purchasePayload(purchase, 'synthetic-test-click')
  let calls = 0
  const send = (() => Promise.resolve(++calls === 1 ? Response.json({ error: { code: 4 } }, { status: 429 }) : Response.json({ events_received: 1 }))) as typeof fetch
  assertEquals(await deliverPurchase(payload, 'fixture-token', send), { state: 'retry', code: 4, subcode: undefined })
  assertEquals(await deliverPurchase(payload, 'fixture-token', send), { state: 'accepted' })
  assertEquals(calls, 2)
})
Deno.test('permission rejection blocks; timeout, 5xx and malformed acceptance cannot auto-resend', async () => {
  const payload = purchasePayload(purchase, 'synthetic-test-click')
  assertEquals((await deliverPurchase(payload, 'x', (() => Promise.resolve(Response.json({ error: { code: 190 } }, { status: 400 }))) as typeof fetch)).state, 'blocked')
  assertEquals((await deliverPurchase(payload, 'x', (() => Promise.reject(new Error('timeout'))) as typeof fetch)).state, 'unknown')
  assertEquals((await deliverPurchase(payload, 'x', (() => Promise.resolve(Response.json({ error: { code: 2 } }, { status: 503 }))) as typeof fetch)).state, 'unknown')
  const malformed = (() => Promise.resolve(new Response('invalid'))) as typeof fetch
  assertEquals((await deliverPurchase(payload, 'x', malformed)).state, 'unknown')
})
Deno.test('test code is explicit and does not change purchase value or identity', () => {
  const payload = purchasePayload(purchase, 'synthetic-test-click', 'TEST_FIXTURE')
  assertEquals(payload.test_event_code, 'TEST_FIXTURE')
  assertEquals(payload.data, purchasePayload(purchase, 'synthetic-test-click').data)
})
