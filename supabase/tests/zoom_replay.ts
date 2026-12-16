// Dry run: replays fake Zoom events through the live disruption rules and prints what would be sent.
// Nothing touches the database, Zoom or WhatsApp.
//   deno run supabase/tests/zoom_replay.ts                 → every built-in scenario
//   deno run --allow-read supabase/tests/zoom_replay.ts my.json
// my.json: { "duration": 60, "steps": [ { "min": 0, "zoom": "started" }, { "min": 0, "zoom": "joined", "role": "tutor" },
//            { "min": 20, "zoom": "left", "role": "tutor" }, { "min": 24, "tick": true }, { "min": 25, "tutor": "1" } ] }
import { messageText, type Msg } from '../functions/_shared/disruption-core.ts'
import { Sim } from '../functions/_shared/disruption-sim.ts'

type Step = { min: number; zoom?: 'started' | 'ended' | 'joined' | 'left'; role?: 'tutor' | 'student'; meeting?: string; tick?: boolean; tutor?: string }
const T0 = Date.parse('2026-11-06T16:00:00Z')

function replay(name: string, duration: number, steps: Step[]) {
  const s = new Sim(T0, T0 + duration * 60000)
  console.log(`\n▶ ${name}`)
  let shown = 0
  for (const st of [...steps, { min: duration + 30, tick: true }]) {
    const now = T0 + st.min * 60000
    if (st.zoom) s.zoom({ kind: st.zoom === 'started' || st.zoom === 'ended' ? `meeting.${st.zoom}` as const : st.zoom, meeting_id: st.meeting ?? 'm1', at: now, role: st.role, participant: st.role })
    if (st.tutor) { console.log(`  ${String(st.min).padStart(3)}m  tutor writes: "${st.tutor}"`); s.tutorSays(st.tutor, now) }
    for (let m = st.min; st.tick && m <= st.min; m++) s.tick(now)
    if (st.zoom) console.log(`  ${String(st.min).padStart(3)}m  zoom: ${st.zoom}${st.role ? ` (${st.role})` : ''}${st.meeting ? ` [${st.meeting}]` : ''}`)
    for (const o of s.out.slice(shown)) {
      const [to, what] = o.line.split(': ')
      const text = (to === 'tutor' || to === 'student') && !what.includes(' ') ? messageText(what as Msg, to, { title: 'Maths', code: 'S-1001', link: 'https://zoom.us/j/123' }) : what
      console.log(`        → ${to}: ${text?.replace(/\n/g, ' ⏎ ')}`)
    }
    shown = s.out.length
  }
  console.log(`  result: ${s.finished ? 'finished' : 'not finished'}${s.incident ? `, open: ${s.incident.kind}/${s.incident.step}` : ''}, links ${s.links}${s.makeup ? ', make-up flagged' : ''}`)
}

const base: Step[] = [{ min: 0, zoom: 'started' }, { min: 0, zoom: 'joined', role: 'tutor' }, { min: 1, zoom: 'joined', role: 'student' }]
const every = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ min: from + i, tick: true }))
const SCENARIOS: Record<string, Step[]> = {
  '1 early end → problem → new link': [...base, { min: 30, zoom: 'ended' }, { min: 31, tutor: '1' }, { min: 32, zoom: 'started', meeting: 'new1' }, { min: 32, zoom: 'joined', role: 'tutor', meeting: 'new1' }, { min: 33, zoom: 'joined', role: 'student', meeting: 'new1' }, { min: 60, zoom: 'ended', meeting: 'new1' }],
  '1 early end → no reply': [...base, { min: 30, zoom: 'ended' }, ...every(31, 36)],
  '2 tutor drops and never returns': [...base, { min: 20, zoom: 'left', role: 'tutor' }, ...every(21, 34)],
  '3 student drops, tutor waits then ends': [...base, { min: 20, zoom: 'left', role: 'student' }, ...every(21, 28), { min: 29, tutor: '1' }, ...every(30, 34), { min: 35, tutor: '3' }],
  '4 both drop': [...base, { min: 20, zoom: 'left', role: 'tutor' }, { min: 20, zoom: 'left', role: 'student' }, ...every(21, 23)],
  '5 student no-show': [{ min: 0, zoom: 'started' }, { min: 0, zoom: 'joined', role: 'tutor' }, ...every(1, 16)],
  '6 normal finish': [...base, { min: 58, zoom: 'ended' }],
  '7 tutor says finished early': [...base, { min: 40, tutor: 'نهيت الحصة' }, { min: 45, zoom: 'ended' }],
  '8 problem near the end': [...base, { min: 52, tutor: 'النت فصل عندي' }, { min: 53, tutor: '2' }],
  '9 repeated disruptions': [...base, { min: 10, tutor: 'مشكلة' }, { min: 20, tutor: 'مشكلة' }, { min: 30, tutor: 'مشكلة' }],
  'duplicates + out of order': [{ min: 1, zoom: 'joined', role: 'student' }, { min: 0, zoom: 'joined', role: 'tutor' }, { min: 0, zoom: 'started' }, { min: 1, zoom: 'joined', role: 'student' }, { min: 59, zoom: 'ended' }, { min: 59, zoom: 'ended' }],
}

if (Deno.args[0]) {
  const f = JSON.parse(await Deno.readTextFile(Deno.args[0]))
  replay(Deno.args[0], f.duration ?? 60, f.steps)
} else for (const [name, steps] of Object.entries(SCENARIOS)) replay(name, 60, steps)
