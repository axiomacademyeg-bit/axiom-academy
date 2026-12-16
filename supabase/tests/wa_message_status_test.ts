import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { registerSent } from '../functions/_shared/whatsapp-delivery.ts'

Deno.test('Early receipts reconcile after registration; delivery outranks an older failure', async () => {
 const calls: { name: string; args: Record<string, unknown> }[] = []
 const receipts = [
  { status: 'failed', error_code: 131047, error_text: 'Window closed' },
  { status: 'read', error_code: null, error_text: null },
  { status: 'sent', error_code: null, error_text: null },
 ]
 let registered = false
 const db = {
  from(table: string) {
   const chain = {
    upsert: () => { registered = true; return Promise.resolve({ error: null }) },
    select: () => chain,
    eq: () => {
     if (table !== 'whatsapp_delivery_receipts' || !registered) throw new Error('receipt lookup must follow registration')
     return Promise.resolve({ data: receipts, error: null })
    },
   }
   return chain
  },
  rpc: (name: string, args: Record<string, unknown>) => { calls.push({ name, args }); return Promise.resolve({ data: {}, error: null }) },
 } as unknown as SupabaseClient
 await registerSent(db, 'early-message', 'button', '0000', 'Tutor offer')
 if (calls.length !== 1 || calls[0].name !== 'advance_wa_message_status' || calls[0].args.p_status !== 'read') throw new Error('early receipt was lost or an obsolete failure was applied')
})
