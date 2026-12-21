import { assert, assertEquals } from 'jsr:@std/assert@1'
import { buildCertificatePdf } from '../functions/_shared/course-certificate-pdf.ts'

Deno.test('buildCertificatePdf emits valid PDF 1.4 with code and titles', () => {
  const bytes = buildCertificatePdf({
    code: 'AX-CERT-AB12CD34',
    studentName: 'Ahmed Hassan',
    courseTitle: 'Linear Algebra (MIT 18.06)',
    issuedDate: '2026-12-21',
  })
  const text = new TextDecoder().decode(bytes)
  assert(text.startsWith('%PDF-1.4\n'), 'PDF header missing')
  assert(text.trimEnd().endsWith('%%EOF'), 'PDF EOF trailer missing')
  assert(text.includes('AXIOM ACADEMY'), 'Brand missing')
  assert(text.includes('AX-CERT-AB12CD34'), 'Verify code missing')
  assert(text.includes('Ahmed Hassan'), 'Student name missing')
  assert(text.includes('Linear Algebra \\(MIT 18.06\\)'), 'Course title escaping failed')
  assert(text.includes('https://axiomacademyeg.com/verify/AX-CERT-AB12CD34'), 'Verify URL missing')
  assertEquals(text.includes('xref'), true)
})
