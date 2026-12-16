import { assertEquals } from 'jsr:@std/assert@1'
import { mapFields, normalizePhone } from './map.ts'

Deno.test('maps standard and custom fields without fixed keys', () => {
  const m = mapFields([
    { name: 'full_name', values: ['Sara Ali'] },
    { name: 'phone_number', values: ['+965 5000 0000'] },
    { name: 'what_do_you_need?', values: ['Exam revision'] },
    { name: 'which_subject?', values: ['Calculus 2'] },
  ])
  assertEquals(m, { full_name: 'Sara Ali', phone: '+965 5000 0000', need: 'Exam revision', subject: 'Calculus 2' })
})

Deno.test('recognises the need by its answer when the key is odd', () => {
  const m = mapFields([{ name: 'q1_xyz', values: ['1-on-1 session'] }, { name: 'q2_abc', values: ['Physics'] }])
  assertEquals(m.need, '1-on-1 session')
  assertEquals(m.subject, 'Physics')
})

Deno.test('first + last name', () => {
  assertEquals(mapFields([{ name: 'first_name', values: ['Omar'] }, { name: 'last_name', values: ['K'] }]).full_name, 'Omar K')
})

Deno.test('normalises phones', () => {
  assertEquals(normalizePhone('+965 5000 0000'), '+96550000000')
  assertEquals(normalizePhone('00966501234567'), '+966501234567')
  assertEquals(normalizePhone('966 0501234567'), '+966501234567')
  assertEquals(normalizePhone('+971501234567'), '+971501234567')
  assertEquals(normalizePhone('97433001122'), '+97433001122')
  assertEquals(normalizePhone('07700900123'), '+447700900123')
  assertEquals(normalizePhone('+44 7700 900123'), '+447700900123')
  assertEquals(normalizePhone('01001234567'), '+201001234567')
  assertEquals(normalizePhone('50000000'), null)
  assertEquals(normalizePhone('0501234567'), null)
  assertEquals(normalizePhone(''), null)
})
