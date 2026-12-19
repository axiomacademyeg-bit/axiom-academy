// Tutor sign-in without email: a one-time link sent to the tutor's own WhatsApp. Only the hash is stored.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const TUTOR_URL = 'https://axiomacademyeg.com/tutor'
const DAYS = 7

async function sha256(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** A personal link, valid 7 days and for one sign-in. The token sits after # so no server logs it. */
export async function tutorLink(db: SupabaseClient, tutorId: string): Promise<string> {
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const { error } = await db.from('tutor_login_links').insert({ token_hash: await sha256(token), tutor_id: tutorId, expires_at: new Date(Date.now() + DAYS * 864e5).toISOString() })
  if (error) { console.error('[tutor-link]', error.message); return TUTOR_URL }
  return `${TUTOR_URL}/enter#${token}`
}

/** Spends the link and returns a Supabase token hash the browser exchanges for a session; null when used, expired or unknown. */
export async function redeemTutorLink(db: SupabaseClient, token: unknown): Promise<string | null> {
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) return null
  const token_hash = await sha256(token)
  const { data: link } = await db.from('tutor_login_links').update({ used_at: new Date().toISOString() })
    .eq('token_hash', token_hash).is('used_at', null).gt('expires_at', new Date().toISOString()).select('tutor_id').maybeSingle()
  if (!link) return null
  const giveBack = () => db.from('tutor_login_links').update({ used_at: null }).eq('token_hash', token_hash)
  const { data: p } = await db.from('profiles').select('role').eq('id', link.tutor_id).maybeSingle()
  if (p?.role !== 'tutor') return null
  const { data: u } = await db.auth.admin.getUserById(link.tutor_id)
  if (!u?.user) return null
  let email = u.user.email
  if (!email) {
    // Phone-only logins need an address for Supabase to mint a session. Nothing is ever sent to it, and the profile keeps no email.
    email = `tutor-${link.tutor_id}@login.axiomacademyeg.com`
    const { error } = await db.auth.admin.updateUserById(link.tutor_id, { email, email_confirm: true })
    if (error) { console.error('[tutor-link] address', error.message); await giveBack(); return null }
  }
  const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email })
  if (error || !data?.properties?.hashed_token) { console.error('[tutor-link] mint', error?.message); await giveBack(); return null }
  return data.properties.hashed_token
}

export const asksForDashboard = (text: string) => /^\s*(?:my\s+)?(?:dashboard|داشبورد|الداشبورد|داش\s*بورد)\s*[.!؟?]*\s*$/i.test(text)
