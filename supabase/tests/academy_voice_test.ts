import { handleAcademy } from '../functions/_shared/academy.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

function assert(value: unknown, message: string) { if (!value) throw new Error(message) }

for (const scenario of ['clear', 'unclear', 'staff handling'] as const) {
  Deno.test(`public receptionist voice: ${scenario}`, async () => {
    const originalFetch = globalThis.fetch
    const originalKey = Deno.env.get('ANTHROPIC_API_KEY')
    Deno.env.set('ANTHROPIC_API_KEY', 'test-only')
    const transcript = 'My name is Sara. Can you help me with engineering?'
    const rows: Record<string, unknown>[] = []
    const leadUpdates: Record<string, unknown>[] = []
    const sent: string[] = []
    let transcriptions = 0
    let claudeCalls = 0
    const db = { from(table: string) {
      let operation = 'select'
      let update: Record<string, unknown> = {}
      const result = () => ({ error: null, data: table === 'academy_messages' ? rows : table === 'leads' ? { name: 'Old display name', subject: 'Engineering', country: 'Qatar', message: 'Earlier enquiry' } : [] })
      const chain = {
        select: () => chain, eq: () => chain, not: () => chain, gte: () => chain,
        gt: () => chain, is: () => chain, order: () => chain, limit: () => chain,
        insert(row: Record<string, unknown>) { rows.push(row); return chain },
        upsert: () => chain,
        update(row: Record<string, unknown>) { operation = 'update'; update = row; return chain },
        maybeSingle: () => Promise.resolve({ data: table === 'academy_threads'
          ? { lead_id: 'existing-lead', human_until: scenario === 'staff handling' ? new Date(Date.now() + 3600000).toISOString() : null }
          : table === 'chat_modes' ? (scenario === 'staff handling' ? { human_until: new Date(Date.now() + 3600000).toISOString() } : null)
          : table === 'assistant_state' ? { value: 'test-academy-phone' } : table === 'leads' ? { name: 'Old display name' } : null }),
        then(resolve: (value: ReturnType<typeof result>) => unknown) {
          if (operation === 'update' && table === 'academy_messages') Object.assign(rows[0], update)
          if (operation === 'update' && table === 'leads') leadUpdates.push(update)
          return Promise.resolve(result()).then(resolve)
        },
      }
      return chain
    } } as unknown as SupabaseClient
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('generativelanguage')) {
        transcriptions++
        return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ clear: scenario === 'clear', transcript }) }] } }] })
      }
      if (url === 'https://api.anthropic.com/v1/messages') {
        claudeCalls++
        const body = JSON.parse(String(init?.body))
        assert(JSON.stringify(body.messages).includes(transcript), 'Haiku receives the transcript')
        return Response.json({ content: [{ type: 'text', text: JSON.stringify({ reply: 'Of course!', escalate: false, lead: { name: 'Sara' } }) }] })
      }
      if (url.endsWith('/123')) return Response.json({ url: 'https://lookaside.fbsbx.com/audio', file_size: 3 })
      if (url === 'https://lookaside.fbsbx.com/audio') return new Response(new Uint8Array([1, 2, 3]))
      if (url.includes('graph.facebook.com') && url.endsWith('/messages')) {
        const body = JSON.parse(String(init?.body))
        if (body.text?.body) sent.push(body.text.body)
        return Response.json({})
      }
      throw new Error(`Unexpected network request: ${url}`)
    }
    try {
      await handleAcademy(db, { from: '12345', id: 'test-audio', type: 'audio', audio: { id: '123', mime_type: 'audio/ogg; codecs=opus' } })
      if (scenario === 'clear') {
        assert(transcriptions === 1 && claudeCalls === 1, 'audio passes through transcription into receptionist')
        assert(rows[0].body === transcript && rows[0].kind === 'audio', 'transcript saved with audio kind')
        assert(sent.includes('Of course!'), 'normal receptionist reply sent')
        assert(leadUpdates.some(row => row.name === 'Sara'), 'explicitly introduced name replaces WhatsApp display name in CRM')
        assert(!sent.some(text => text.includes('phone app')), 'no unsupported audio notification')
      } else if (scenario === 'unclear') {
        assert(transcriptions === 1 && claudeCalls === 0, 'unclear audio never passed to Haiku')
        assert(sent.some(text => text.includes('couldn’t hear')), 'asks sender to resend')
      } else {
        // HUMAN mode: the voice note is still saved (transcribed), but the AI neither answers nor sends anything.
        assert(claudeCalls === 0 && !sent.length, 'staff takeover pause respected')
      }
    } finally {
      globalThis.fetch = originalFetch
      if (originalKey === undefined) Deno.env.delete('ANTHROPIC_API_KEY')
      else Deno.env.set('ANTHROPIC_API_KEY', originalKey)
    }
  })
}
