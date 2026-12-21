import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert@1'
import { buildCertificatePdf, shapeArabic, visualOrder } from '../functions/_shared/course-certificate-pdf.ts'

Deno.test('shapeArabic connects Arabic letters and applies Lam-Alef ligatures', () => {
  const la = shapeArabic('لا')
  assertEquals(la.codePointAt(0), 0xfefb)
  const word = shapeArabic('طالب')
  assertEquals(word.length, 4)
  // ط initial (FEC3), ا final (FE8E), ل initial (FEDF), ب final (FE90)
  assertEquals(word.codePointAt(0), 0xfec3)
  assertEquals(word.codePointAt(1), 0xfe8e)
  assertEquals(word.codePointAt(2), 0xfedf)
  assertEquals(word.codePointAt(3), 0xfe90)
})

Deno.test('visualOrder keeps pure Latin LTR and preserves Latin order inside RTL mixed strings', () => {
  assertEquals(visualOrder('Ahmed Hassan'), 'Ahmed Hassan')
  const mixed = visualOrder('طالب تجريبي (Test)')
  assert(mixed.includes('(Test)'), `Expected (Test) kept LTR, got: ${mixed}`)
  assertNotEquals(mixed.indexOf('(Test)'), -1)
  // RTL base direction places (Test) on the left of the Arabic words.
  assert(mixed.startsWith('(Test)'), `Expected (Test) at visual left, got: ${mixed}`)
})

Deno.test('buildCertificatePdf embeds TrueType font and creates non-empty Arabic & English PDFs', async () => {
  const cases = [
    { code: 'AX-CERT-AR123456', studentName: 'أحمد محمد عبد الرحمن', courseTitle: 'مبادئ الهندسة الكهربائية' },
    { code: 'AX-CERT-EN123456', studentName: 'Ahmed Hassan', courseTitle: 'Linear Algebra (MIT 18.06)' },
    { code: 'AX-CERT-MX123456', studentName: 'طالب تجريبي (Test)', courseTitle: 'Calculus 2 (التفاضل والتكامل)' },
    { code: 'AX-CERT-LN123456', studentName: 'عبد الرحمن محمد إبراهيم محمود السعيد الشربيني المنصوري القاهري', courseTitle: 'Introduction to Signals, Systems, and Applied Electrical Engineering' },
  ]
  for (const c of cases) {
    const bytes = await buildCertificatePdf({ ...c, issuedDate: '2026-12-21' })
    assert(bytes.length > 5_000, `PDF too small (${bytes.length} bytes) — font not embedded?`)
    const latin = new TextDecoder('latin1').decode(bytes)
    assert(latin.startsWith('%PDF-'), 'PDF header missing')
    assert(latin.trimEnd().endsWith('%%EOF'), 'PDF EOF trailer missing')
    // Embedded TrueType font descriptors produced by pdf-lib + fontkit
    assert(latin.includes('/FontFile2'), 'Embedded TrueType FontFile2 missing')
    assert(latin.includes('Amiri'), 'Embedded Amiri font reference missing')
    assert(latin.includes('/ToUnicode'), 'ToUnicode text-layer CMap missing')
  }
})
