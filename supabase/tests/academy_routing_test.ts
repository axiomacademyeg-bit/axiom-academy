import { handleAcademy, isTutorContact, academyText } from '../functions/_shared/academy.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

function assert(value: unknown, message: string) { if (!value) throw new Error(message) }
function tutorDb(fail = false) {
  const rows: Record<string, unknown>[] = []
  const db = { from(table: string) {
    const chain = {
      select: () => chain, eq: () => chain, not: () => chain,
      maybeSingle: () => Promise.resolve({ data: null }),
      insert: (row: Record<string, unknown>) => { rows.push(row); return chain },
      then(resolve: (value: unknown) => unknown) {
        return Promise.resolve({ data: table === 'profiles' ? [{ phone: '+20 100 000 0000', wa_user_id: 'tutor-user' }] : [], error: fail ? { message: 'database unavailable' } : null }).then(resolve)
      },
    }
    return chain
  } } as unknown as SupabaseClient
  return { db, rows }
}

Deno.test('public line recognises tutor phone formatting and linked usernames', async () => {
  const { db } = tutorDb()
  assert(await isTutorContact(db, '00201100359496'), 'international prefix normalised')
  assert(await isTutorContact(db, '', 'tutor-user'), 'linked username recognised')
  assert(!await isTutorContact(db, '97412345678'), 'different number allowed')
})

Deno.test('public line blocks tutor messages from both AI and admin assistant', async () => {
  const { db } = tutorDb()
  for (const author of ['ai', 'assistant'] as const) {
    const result = await academyText(db, '201100359496', 'must never be sent', author)
    assert(!result.id && result.error?.includes('Tutoring number'), 'send blocked before network access')
  }
})

Deno.test('public line fails closed when recipient lookup fails', async () => {
  const { db } = tutorDb(true)
  let rejected = false
  try { await academyText(db, '201100359496', 'must never be sent', 'ai') } catch { rejected = true }
  assert(rejected, 'lookup failure blocks send')
})

Deno.test('incoming tutor never reaches branded receptionist, typing or voice transcription', async () => {
  // The notification looks up admins; return no admins so the test sends nothing.
  const { db: original, rows } = tutorDb()
  const db = { from(table: string) {
    if (table === 'profiles') {
      const chain = {
        select: () => chain,
        eq: (_column: string, role: string) => { currentRole = role; return chain },
        not: () => chain,
        then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: currentRole === 'tutor' ? [{ phone: '201100359496' }] : [], error: null }).then(resolve) },
      }
      let currentRole = ''
      return chain
    }
    return original.from(table)
  } } as unknown as SupabaseClient
  await handleAcademy(db, { from: '201100359496', id: 'tutor-audio', type: 'audio', audio: { id: '123' } })
  assert(rows.some(row => row.wa_message_id === 'tutor-audio' && row.direction === 'in'), 'incoming message preserved')
  assert(rows.some(row => row.role === 'assistant' && String(row.body).includes('Tutoring number only')), 'admin notified to use tutoring line')
  assert(!rows.some(row => row.direction === 'out'), 'no public-line reply')
})
