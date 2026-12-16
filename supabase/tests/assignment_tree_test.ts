import { assertEquals } from 'jsr:@std/assert@1'
import { buildTree, mentioned, type TreeSource } from '../../src/portal/admin/treeBuilder.ts'

const people = { code: 'A-1013', ref: 13, student: '965', tutor: '20', admins: ['2011'] }
const empty: TreeSource = { inbox: [], outbox: [], academy: [], alerts: [], steps: [] }
const at = (min: number) => new Date(Date.UTC(2026, 10, 6, 22, min)).toISOString()

Deno.test('both code forms mean the same request', () => {
  assertEquals(mentioned('📝 *A-1013* · x').assignments, [13])
  assertEquals(mentioned('(#A13)').assignments, [13])
  assertEquals(mentioned('MEA13 and 2 AED 100').assignments, [])
})

Deno.test('messages land in the right lane, on either line, in time order', () => {
  const out = buildTree({ ...empty,
    inbox: [{ id: '1', from_number: '20', kind: 'text', body: 'done', received_at: at(3) }],
    outbox: [{ id: '2', to_number: '965', author: 'system', kind: 'text', body: 'price', created_at: at(2) }],
    academy: [{ id: '3', number: '965', direction: 'in', author: 'customer', kind: 'image', body: null, created_at: at(1) }],
    steps: [{ id: '4', event: 'SEND_STUDENT_QUOTE', created_at: at(4) }],
  }, people)
  assertEquals(out.map((i) => [i.lane, i.incoming, i.line]), [['student', true, 'academy'], ['student', false, 'tutoring'], ['tutor', true, 'tutoring'], ['admin', false, null]])
  assertEquals(out[3].kind, 'step')
})

Deno.test('other work and unrelated admin chat stay out, unless all is asked for', () => {
  const src: TreeSource = { ...empty,
    inbox: [{ id: 'a', from_number: '965', kind: 'text', body: 'about A-1020', received_at: at(1) }, { id: 'b', from_number: '2011', kind: 'text', body: 'yes', received_at: at(10) }, { id: 'c', from_number: '2011', kind: 'text', body: 'how are sales', received_at: at(40) }],
    outbox: [{ id: 'd', to_number: '2011', author: 'system', kind: 'text', body: '✅ A-1013: 180 AED sent.', created_at: at(11) }, { id: 'e', to_number: '965', author: 'system', kind: 'text', body: 'S-1014 booked', created_at: at(20) }],
  }
  assertEquals(buildTree(src, people).map((i) => i.key), ['ib', 'od'])
  assertEquals(buildTree(src, people, true).length, 5)
})

Deno.test('an alert kept off WhatsApp shows once and is marked', () => {
  const out = buildTree({ ...empty,
    outbox: [{ id: '1', to_number: '2011', author: 'system', kind: 'text', body: '💰 A-1013: tutor asks 500 EGP.', created_at: at(1) }],
    alerts: [{ id: '2', body: '💰 A-1013: tutor asks 500 EGP.', created_at: at(1) }, { id: '3', body: '👍 A-1013: the student accepted.', created_at: at(2) }, { id: '4', body: '👍 A-1020: other', created_at: at(3) }],
  }, people)
  assertEquals(out.map((i) => [i.key, i.crmOnly]), [['o1', false], ['l3', true]])
})
