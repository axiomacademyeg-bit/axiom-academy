import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { notifyAdmin, waNumber } from './relay.ts'
import { emailShell } from './email-shell.ts'
import { pushUser } from './push.ts'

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
export async function registerSent(db: SupabaseClient, id: string | null | undefined, kind: 'button' | 'operational', to: string, detail: string, body?: string) {
 if (!id) return
 const { error } = await db.from('wa_message_status').upsert({ wa_message_id: id, kind, to_number: to, detail: detail.slice(0, 300), body: body ? body.slice(0, 4000) : null }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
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
 if (row?.kind && (status === 'delivered' || status === 'read')) await clearFlag(db, row.to_number).catch(() => {})
 if (!row?.new_failure) return Boolean(row?.kind)
 // Scenario 49: an alert that did not reach an admin goes to that admin by email, never as another WhatsApp alert (no loop).
 const who = await personFor(db, row.to_number)
 if (who?.role === 'admin') { await emailAdminCopy(db, id, who, failure?.code ?? null, errorText).catch((e) => console.error('[delivery] admin copy', e)); return true }
 const fb = await fallbackDelivery(db, id, row.to_number, failure?.code ?? null, errorText).catch((e) => { console.error('[delivery] fallback', e); return { person: null, email: false, push: 0 } })
 const how = [fb.email ? 'email' : null, fb.push ? 'app notification' : null].filter(Boolean).join(' + ')
 await notifyAdmin(db, `⚠️ WhatsApp did NOT deliver a ${row.kind === 'button' ? 'button' : 'session'} message to ${fb.person ? `${fb.person} ` : ''}…${String(row.to_number ?? '').slice(-4)} (${row.detail ?? ''}).\nMeta: ${failure?.code ?? ''} ${errorText ?? ''}\n${how ? `Sent instead by ${how}. They are flagged in the CRM until WhatsApp reaches them again.` : 'No email or app on file: please contact them another way.'}`)
 return true
}

/** Profiles saved as 010… and WhatsApp's 2010… are the same person: match on the national tail. */
async function personFor(db: SupabaseClient, to: string | null | undefined) {
 const tail = String(to ?? '').replace(/\D/g, '').slice(-9)
 if (tail.length < 9) return null
 const { data } = await db.from('profiles').select('id, role, full_name, email, phone').ilike('phone', `%${tail}`).limit(3)
 return (data ?? []).find((p: { phone: string | null }) => waNumber(p.phone) === waNumber(to)) ?? (data?.length === 1 ? data[0] : null)
}

async function clearFlag(db: SupabaseClient, to: string | null | undefined) {
 const p = await personFor(db, to)
 if (p) await db.from('profiles').update({ whatsapp_failed_at: null, whatsapp_fail_reason: null }).eq('id', p.id).not('whatsapp_failed_at', 'is', null)
}

/** Scenarios 50 / 7: the same message by email (students; tutors' email stays unused) and app notification, and a CRM flag. */
export async function fallbackDelivery(db: SupabaseClient, id: string, to: string | null | undefined, code: number | null, error: string | null, body?: string, flag = true) {
 const p = await personFor(db, to)
 if (!p) return { person: null, email: false, push: 0 }
 const { data: msg } = body ? { data: null } : await db.from('wa_message_status').select('body, detail').eq('wa_message_id', id).maybeSingle()
 const text = String(body || msg?.body || msg?.detail || '').trim()
 if (flag) await db.from('profiles').update({ whatsapp_failed_at: new Date().toISOString(), whatsapp_fail_reason: `${code ?? ''} ${error ?? ''}`.trim().slice(0, 200) || 'failed' }).eq('id', p.id)
 const student = p.role === 'student'
 const url = student ? '/dashboard/sessions' : '/tutor'
 const first = text.split('\n')[0].slice(0, 120) || (student ? 'تحديث عن حصتك' : 'تحديث عن حصة')
 const push = await pushUser(db, p.id, { url, ar: { title: 'رسالة ما وصلتش على واتساب', body: first }, en: { title: 'A WhatsApp message did not reach you', body: first } }).catch(() => 0)
 let email = false
 const key = Deno.env.get('RESEND_API_KEY')
 if (student && key && p.email && text) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  const html = emailShell({ cmd: 'message --resend', kicker: 'WhatsApp did not reach you', title: 'Your message from Axiom Academy',
   body: 'WhatsApp could not deliver this message to your number, so here it is by email. If your number has changed, please update it in your account.', box: esc(text),
   cta: { href: `https://axiomacademyeg.com${url}`, label: 'Open my sessions' },
   ar: 'تعذّر توصيل هذه الرسالة إلى رقمك على واتساب، لذا أرسلناها إليك بالبريد الإلكتروني. إذا تغيّر رقمك فيُرجى تحديثه من حسابك.' })
  try {
   const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [p.email], subject: 'A WhatsApp message did not reach you · رسالة لم تصلك على واتساب', html }) })
   email = r.ok
  } catch { email = false }
 }
 return { person: p.full_name as string | null, email, push }
}

async function emailAdminCopy(db: SupabaseClient, id: string, admin: { id: string; email: string | null }, code: number | null, error: string | null) {
 await db.from('profiles').update({ whatsapp_failed_at: new Date().toISOString(), whatsapp_fail_reason: `${code ?? ''} ${error ?? ''}`.trim().slice(0, 200) || 'failed' }).eq('id', admin.id)
 const key = Deno.env.get('RESEND_API_KEY')
 if (!key || !admin.email) return
 const { data: msg } = await db.from('wa_message_status').select('body, detail').eq('wa_message_id', id).maybeSingle()
 const text = String(msg?.body || msg?.detail || '').trim()
 if (!text) return
 const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
 const subject = `Admin alert (WhatsApp did not deliver): ${text.split('\n')[0].replace(/[*_]/g, '').slice(0, 90)}`
 const html = emailShell({ cmd: 'crm --alert', kicker: `WhatsApp refused this alert (${code ?? 'error'})`, title: esc(subject), body: `<div style="white-space:pre-wrap">${esc(text.slice(0, 4000))}</div>`, cta: { href: 'https://axiomacademyeg.com/admin', label: 'Open the CRM' } })
 await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ from: 'Axiom Academy <customerservice@axiomacademyeg.com>', to: [admin.email], subject, html }) })
}
