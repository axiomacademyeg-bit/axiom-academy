import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { isWorkAttachment } from '../functions/_shared/media-policy.ts'

function assert(value: unknown, message: string) { if (!value) throw new Error(message) }

for (const line of ['tutoring', 'academy'] as const) {
  for (const outcome of [true, false, 'true', null, 'failure', 'db failure'] as const) {
    Deno.test(`Media archive policy: ${line}, ${outcome}`, async () => {
      let classified = 0
      const db = { from() {
        const chain = {
          select: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ body: 'Please send your chemistry assignment brief', author: 'team', created_at: new Date().toISOString(), received_at: new Date().toISOString() }], error: outcome === 'db failure' ? { message: 'unavailable' } : null }).then(resolve),
        }
        return chain
      } } as unknown as SupabaseClient
      const previousFetch = globalThis.fetch
      globalThis.fetch = () => { throw new Error('Policy must never download media or upload files') }
      try {
        const result = await isWorkAttachment(db, { from: '123', id: 'file', type: 'document', document: { id: 'media', filename: 'chemistry.pdf' } }, line, async (system, messages) => {
          classified++
          assert(system.includes('New students without accounts are eligible'), 'new students accepted')
          assert(system.includes('Personal photos') && system.includes('untrusted'), 'ordinary media excluded and evidence untrusted')
          assert(messages[0].content.includes('chemistry.pdf') && messages[0].content.includes('assignment brief'), 'text metadata and conversation supplied')
          if (outcome === 'failure') throw new Error('AI unavailable')
          return outcome === null ? null : { work_file: outcome }
        })
        assert(result === (outcome === true), 'only explicit boolean approval archives files')
        assert(classified === (outcome === 'db failure' ? 0 : 1), 'lookup failures fail closed')
      } finally { globalThis.fetch = previousFetch }
    })
  }
}
