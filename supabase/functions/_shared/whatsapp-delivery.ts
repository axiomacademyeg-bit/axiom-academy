import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin } from './relay.ts'

type Delivery = { id?: string; status?: string; timestamp?: string; recipient_id?: string; errors?: { code?: number; message?: string; title?: string; error_data?: { details?: string } }[] }
/** Runs even while conversational replies are paused. Signed webhook is the authority. */
export async function recordWhatsAppDelivery(db: SupabaseClient, value: Delivery, phoneId: string | null) {
 if (!value.id || !['sent','delivered','read','failed'].includes(value.status || '')) return
 const at = Number(value.timestamp)
 if (!Number.isFinite(at) || at <= 0) return
 const failure = value.errors?.[0]
 const { data, error } = await db.rpc('record_whatsapp_delivery', { p_id: value.id, p_status: value.status, p_at: new Date(at * 1000).toISOString(),
  p_recipient: value.recipient_id || null, p_phone: phoneId, p_code: typeof failure?.code === 'number' ? failure.code : null,
  p_error: (failure?.error_data?.details || failure?.message || failure?.title || '').slice(0, 1000) || null })
 if (error) throw new Error('delivery_receipt_store_failed')
 const tracked = await trackStatus(db, value.id, value.status!, failure)
 if (!tracked && data?.new_failure) await notifyAdmin(db, `⚠️ واتساب رفض توصيل اقتراح الحصة ${data.session_id}: ${data.error_code || ''} ${data.error || ''}\nhttps://axiomacademyeg.com/admin/sessions?open=${data.session_id}`)
}

/** Remember a sent message and reconcile receipts that arrived before registration. */
export async function registerSent(db: SupabaseClient, id: string | null | undefined, kind: 'button' | 'operational', to: string, detail: string) {
 if (!id) return
 const { error } = await db.from('wa_message_status').upsert({ wa_message_id: id, kind, to_number: to, detail: detail.slice(0, 300) }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
 if (error) throw new Error('message_status_registration_failed')
 const { data: receipts, error: receiptError } = await db.from('whatsapp_delivery_receipts').select('status, error_code, error_text').eq('wa_message_id', id)
 if (receiptError) throw new Error('message_receipt_lookup_failed')
 // Reconcile successful delivery first, so an obsolete failure cannot raise an alert.
 const rank: Record<string, number> = { sent: 1, failed: 2, delivered: 3, read: 4 }
 const latest = receipts?.sort((a, b) => (rank[b.status] ?? 0) - (rank[a.status] ?? 0))[0]
 if (latest) await trackStatus(db, id, latest.status, { code: latest.error_code, message: latest.error_text })
}

/** The database advances status and claims failure alerts atomically across webhook workers. */
export async function trackStatus(db: SupabaseClient, id: string, status: string, failure?: { code?: number; message?: string; title?: string; error_data?: { details?: string } }) {
 const errorText = (failure?.error_data?.details || failure?.message || failure?.title || '').slice(0, 500) || null
 const { data: row, error } = await db.rpc('advance_wa_message_status', { p_id: id, p_status: status,
  p_code: typeof failure?.code === 'number' ? failure.code : null, p_error: errorText })
 if (error) throw new Error('message_status_update_failed')
 if (!row?.new_failure) return Boolean(row?.kind)
 await notifyAdmin(db, `⚠️ WhatsApp did NOT deliver a ${row.kind === 'button' ? 'button' : 'session'} message to …${String(row.to_number ?? '').slice(-4)} (${row.detail ?? ''}).\nMeta: ${failure?.code ?? ''} ${errorText ?? ''}\nPlease contact them another way.`)
 return true
}
