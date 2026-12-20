import { asciiDigits, mergeFlags, parseVtt, ruleFlags, scanTranscripts } from '../functions/_shared/transcript-scan.ts'

const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`) }
const VTT = `WEBVTT

1
00:00:05.000 --> 00:00:09.000
Dr Omar: Today we solve the integral of x squared.

2
00:12:30.000 --> 00:12:35.000
Dr Omar: Take my number, 010 1234 5678, call me on WhatsApp.

3
00:14:02.000 --> 00:14:06.000
Sara: ok my email is sara.k@gmail.com

4
00:20:00.000 --> 00:20:04.000
Dr Omar: ممكن نكمل برا المنصة وأنا أديك رقمي على واتساب

5
00:25:00.000 --> 00:25:04.000
Dr Omar: ٠١٠٢٣٤٥٦٧٨٩ ده رقمي
`

Deno.test('parseVtt reads time, speaker and text', () => {
  const c = parseVtt(VTT)
  eq(c.length, 5, 'cues'); eq(c[1].sec, 750, 'seconds'); eq(c[1].speaker, 'Dr Omar', 'speaker'); eq(asciiDigits('٠١٢'), '012', 'digits')
})

Deno.test('rules flag a number, an email, an offer to chat elsewhere, and ignore plain teaching', () => {
  const kinds = ruleFlags(parseVtt(VTT)).map((f) => `${f.kind}@${f.at_second}`)
  for (const k of ['phone@750', 'offer_contact@750', 'email@842', 'move_off_platform@1200', 'phone@1500']) if (!kinds.includes(k)) throw new Error(`missing ${k}: ${kinds}`)
  eq(ruleFlags(parseVtt(VTT)).some((f) => f.at_second === 5), false, 'teaching line is clean')
})

Deno.test('AI findings are merged without duplicating what the rules already caught', () => {
  const rules = ruleFlags(parseVtt(VTT))
  const merged = mergeFlags(rules, [{ kind: 'phone', severity: 'high', speaker: 'Dr Omar', at_second: 755, quote: 'dup', via: 'ai' }, { kind: 'handle', severity: 'low', speaker: 'Sara', at_second: 2000, quote: 'find me on insta', via: 'ai' }])
  eq(merged.filter((f) => f.via === 'ai').length, 1, 'only the new AI finding is kept')
})

function fixture(text: string) {
  const flags: Record<string, unknown>[] = []; const state = { scanned_at: null as string | null, scan_attempts: 0, scan_error: null as string | null }
  const q = (table: string) => {
    const api: Record<string, unknown> = {}
    const ret = () => api
    Object.assign(api, {
      select: ret, is: ret, lt: ret, order: ret, eq: ret,
      limit: () => Promise.resolve({ data: state.scanned_at ? [] : [{ id: 't1', session_id: 's1', text, scan_attempts: state.scan_attempts }] }),
      update: (v: Record<string, unknown>) => { Object.assign(state, v); const r: Record<string, unknown> = { eq: () => r, select: () => Promise.resolve({ data: [{ id: 't1' }] }), then: (f: (x: unknown) => unknown) => Promise.resolve({}).then(f) }; return r },
      insert: (rows: Record<string, unknown>[]) => { if (table === 'transcript_flags') flags.push(...rows); return Promise.resolve({}) },
      maybeSingle: () => Promise.resolve({ data: null }),
    })
    return api
  }
  return { db: { from: q } as never, flags, state }
}

Deno.test('a scan stores the flags, alerts once, and marks the transcript scanned', async () => {
  const f = fixture(VTT); const alerts: string[] = []
  const r = await scanTranscripts(f.db, { ai: async () => [], alert: async (_d, t) => { alerts.push(t) } })
  eq(r.scanned, 1, 'scanned'); eq(r.flagged, 1, 'flagged'); eq(alerts.length, 1, 'one alert')
  if (!alerts[0].includes('Dr Omar') || !alerts[0].includes('🔎')) throw new Error('alert content')
  if (f.flags.length < 4) throw new Error('flags stored')
  if (!f.state.scanned_at) throw new Error('marked scanned')
})

Deno.test('a clean transcript scans silently; an AI outage retries once before settling on the rules', async () => {
  const clean = fixture('WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nAli: the derivative of x is one'); const a1: string[] = []
  await scanTranscripts(clean.db, { ai: async () => [], alert: async (_d, t) => { a1.push(t) } })
  eq(a1.length, 0, 'no alert'); if (!clean.state.scanned_at) throw new Error('scanned')
  const down = fixture('WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nAli: fine')
  await scanTranscripts(down.db, { ai: async () => null, alert: async () => {} }); eq(down.state.scanned_at, null, 'first outage waits')
  await scanTranscripts(down.db, { ai: async () => null, alert: async () => {} }); if (!down.state.scanned_at) throw new Error('second try settles'); eq(down.state.scan_error, 'ai_unavailable', 'error kept')
})
