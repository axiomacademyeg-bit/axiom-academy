import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
export const WHATSAPP_PAUSE_KEY = 'whatsapp_replies_paused'

export async function readWhatsAppReplyState(db: SupabaseClient) {
  const { data, error } = await db.from('assistant_state').select('value, updated_at').eq('key', WHATSAPP_PAUSE_KEY).limit(1)
  if (error) throw new Error('whatsapp_status_unavailable')
  return { paused: data?.[0]?.value === 'true', updated_at: data?.[0]?.updated_at ?? null }
}

/** 'human': people answer every chat, the AI writes to nobody. Session messages, buttons and reminders are separate and keep working. */
export async function agentOff(db: SupabaseClient) {
  const { data, error } = await db.from('assistant_state').select('value').eq('key', 'agent_mode').maybeSingle()
  return Boolean(error) || data?.value === 'human'
}

/** Fresh check immediately before an AI reply; no cached flag and no sends on errors. */
export async function whatsAppRepliesPaused(db: SupabaseClient) {
  try { return (await readWhatsAppReplyState(db)).paused } catch { return true }
}
