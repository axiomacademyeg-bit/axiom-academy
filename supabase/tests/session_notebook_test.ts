import { assert, assertEquals } from 'jsr:@std/assert@1'
import { PDFDocument } from 'npm:pdf-lib@1.17.1'
import { buildNotebookPdf, createSessionNotebook, NOTEBOOK_PAGES } from '../functions/_shared/session-notebook.ts'

const base = { subject: 'Physics', tutor: 'Sara', date: 'Thu, 24 Dec 2026', time: '8:00 PM (Cairo)' }

Deno.test('notebook is a 30-page A4 PDF', async () => {
  const bytes = await buildNotebookPdf({ ...base, student: 'Omar' })
  assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-')
  const doc = await PDFDocument.load(bytes)
  assertEquals(doc.getPageCount(), NOTEBOOK_PAGES)
  assertEquals(NOTEBOOK_PAGES, 30)
  const { width, height } = doc.getPage(0).getSize()
  assertEquals([Math.round(width), Math.round(height)], [595, 842])
})

Deno.test('Arabic and very long names render without throwing', async () => {
  const ar = await buildNotebookPdf({ ...base, student: 'محمد أحمد' })
  const long = await buildNotebookPdf({ ...base, student: 'x'.repeat(200), subject: 'y'.repeat(200) })
  assert(ar.length > 1000 && long.length > 1000)
})

function fakeDb(row: Record<string, unknown> | null, claimError: { code: string } | null = null) {
  const calls: string[] = []
  const chain = (table: string): any => ({
    select: () => chain(table), eq: () => chain(table), maybeSingle: async () => ({ data: table === 'sessions' ? row : null, error: null }),
    insert: () => { calls.push(`insert:${table}`); return { select: () => ({ maybeSingle: async () => ({ data: null, error: claimError }) }) } },
  })
  return { db: { from: (t: string) => chain(t) } as any, calls }
}

Deno.test('test sessions, cancelled sessions and missing tutors are skipped without writing', async () => {
  for (const [row, why] of [
    [{ id: 's', tutor_id: 't', is_test: true }, 'test_session'],
    [{ id: 's', tutor_id: 't', is_test: false, status: 'cancelled' }, 'cancelled'],
    [{ id: 's', tutor_id: null, is_test: false }, 'no_tutor'],
  ] as const) {
    const { db, calls } = fakeDb(row as any)
    const r = await createSessionNotebook(db, 's')
    assertEquals(r.skipped, why)
    assertEquals(calls, [])
  }
})

Deno.test('a second call for the same session is a no-op (unique claim)', async () => {
  const { db } = fakeDb({ id: 's', tutor_id: 't', student_id: 'u', is_test: false, status: 'scheduled', starts_at: '2026-12-24T18:00:00Z' }, { code: '23505' })
  const r = await createSessionNotebook(db, 's')
  assertEquals(r.skipped, 'already_created')
})
