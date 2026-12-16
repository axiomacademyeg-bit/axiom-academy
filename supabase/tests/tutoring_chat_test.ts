import { handleTutoringChat } from '../functions/_shared/tutoring.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
Deno.env.set('OUTBOUND_REVIEW', 'off')

function assert(value: unknown, message: string) { if (!value) throw new Error(message) }

for (const scenario of ['text', 'voice', 'provider failure', 'branded reply', 'assignment request', 'file', 'file failure', 'file unrelated'] as const) {
  Deno.test(`Tutoring conversation: ${scenario}`, async () => {
    const originalFetch = globalThis.fetch
    const keys = ['ANTHROPIC_API_KEY', 'WHATSAPP_PHONE_ID', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
    const originalEnv = keys.map(key => Deno.env.get(key))
    Deno.env.set('ANTHROPIC_API_KEY', 'test-only')
    Deno.env.set('WHATSAPP_PHONE_ID', 'test-tutoring')
    Deno.env.set('SUPABASE_URL', 'https://test.supabase.co')
    Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only')
    const sent: string[] = []
    const updates: Record<string, unknown>[] = []
    const leadWrites: Record<string, unknown>[] = []
    const db = { from(table: string) {
      const chain = {
        select: () => chain, eq: () => chain, not: () => chain,
        order: () => chain, limit: () => chain,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        insert: (row: Record<string, unknown>) => { if (table === 'leads') leadWrites.push(row); return chain },
        update: (row: Record<string, unknown>) => { updates.push(row); return chain },
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve({ data: table === 'whatsapp_inbox' ? [{ body: updates.at(-1)?.body ?? 'ارحب', received_at: new Date().toISOString() }] : [], error: null }).then(resolve)
        },
      }
      return chain
    } } as unknown as SupabaseClient
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://api.anthropic.com/v1/messages') {
        const body = JSON.parse(String(init?.body))
        if (body.system.includes('Classify whether this WhatsApp attachment')) return Response.json({ content: [{ type: 'text', text: JSON.stringify({ work_file: scenario !== 'file unrelated' }) }] })
        assert(body.system.includes('Never reveal any academy/business name'), 'neutral identity instructions')
        assert(body.system.includes('Sara'), 'known student name provided')
        if (scenario === 'file') assert(JSON.stringify(body.messages).includes('Received brief: chemistry.pdf'), 'model sees confirmed file receipt')
        if (scenario === 'provider failure') return Response.json({ error: { message: 'overloaded' } }, { status: 503 })
        return Response.json({ content: [{ type: 'text', text: JSON.stringify({ reply: scenario === 'branded reply' ? 'Hello from Axiom Academy' : 'هلا والله، حياك 😊', escalate: false, intake: scenario === 'assignment request' ? { name: 'Sara', subject: 'Chemistry', deadline: 'Friday at 5 PM Qatar', details: 'Assignment mentoring request' } : null }) }] })
      }
      if (url.includes('generativelanguage')) return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"clear":true,"transcript":"ارحب"}' }] } }] })
      if (scenario === 'file unrelated' && (url.endsWith('/123') || url.includes('googleapis.com') || url.includes('lookaside'))) throw new Error('Unrelated attachments must never be downloaded or archived')
      if (url.endsWith('/123')) return Response.json({ url: 'https://lookaside.fbsbx.com/audio' })
      if (url === 'https://lookaside.fbsbx.com/audio') return new Response(new Uint8Array([1, 2]))
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-drive-token' })
      if (url.startsWith('https://www.googleapis.com/upload/drive/')) {
        assert(!String(init?.body).includes('anyone'), 'brief never publicly shared')
        return Response.json(scenario === 'file failure' ? { error: 'unavailable' } : { id: 'private-brief-file' }, { status: scenario === 'file failure' ? 503 : 200 })
      }
      if (url.includes('graph.facebook.com')) {
        assert(url.includes('/test-tutoring/messages'), 'reply sent from Tutoring only')
        sent.push(JSON.parse(String(init?.body)).text.body)
        return Response.json({ messages: [{ id: 'reply-id' }] })
      }
      if (url.includes('/rest/v1/')) return Response.json({})
      throw new Error(`Unexpected request: ${url}`)
    }
    try {
      await handleTutoringChat(db, { from: '12345', id: 'test-message', type: scenario === 'voice' ? 'audio' : scenario.startsWith('file') ? 'document' : 'text', text: { body: 'ارحب' }, audio: { id: '123', mime_type: 'audio/ogg' }, document: { id: '123', mime_type: 'application/pdf', filename: 'chemistry.pdf' } }, 'Sara')
      assert(sent.length === 1, 'sender gets one reply')
      assert(!sent.some(text => /axiom|أكسيوم/i.test(text)), 'business identity never disclosed')
      if (scenario === 'voice') assert(updates.some(row => row.body === 'ارحب'), 'voice transcription saved')
      if (scenario === 'provider failure') assert(sent[0].includes('هراجع التفاصيل'), 'first-person fallback avoids silent failure')
      if (scenario === 'assignment request') assert(leadWrites.some(row => row.subject === 'Chemistry' && String(row.notes).includes('Friday at 5 PM Qatar')), 'explicit request and deadline saved in CRM')
      if (scenario === 'file') assert(leadWrites.some(row => String(row.notes).includes('private-brief-file')), 'private brief linked to CRM intake')
      if (scenario === 'file unrelated') {
        assert(!leadWrites.length && !updates.length, 'unrelated attachments never archived or saved as briefs')
        assert(sent[0].includes('متعلق بمادة'), 'asks purpose without claiming file was saved')
      }
      if (scenario === 'file failure') {
        assert(sent[0].includes('مقدرتش أحفظ'), 'does not acknowledge receipt when upload fails')
        assert(!leadWrites.length, 'failed file never recorded as saved')
      }
    } finally {
      globalThis.fetch = originalFetch
      keys.forEach((key, index) => originalEnv[index] === undefined ? Deno.env.delete(key) : Deno.env.set(key, originalEnv[index]!))
    }
  })
}
