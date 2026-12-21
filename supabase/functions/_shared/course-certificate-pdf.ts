// Pure Deno PDF 1.4 generator for Axiom Academy course completion certificates.
// Emits an A4 landscape (842 x 595 pt) PDF with Axiom branding (#1C1C1C, #C6F432),
// geometric "A" vector mark, student name, course title, issue date, and verification link.

export interface CertificatePdfInput {
  code: string
  studentName: string
  courseTitle: string
  issuedDate: string
}

/** Keep Base-14 Helvetica text ASCII/WinAnsi safe so PDF streams never corrupt. */
function pdfText(value: string, fallback: string): string {
  const cleaned = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const safe = cleaned || fallback
  return safe.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function centerX(text: string, fontSize: number, pageWidth = 842): number {
  const approxWidth = text.length * fontSize * 0.52
  return Math.max(48, Math.round((pageWidth - approxWidth) / 2))
}

export function buildCertificatePdf(input: CertificatePdfInput): Uint8Array {
  const code = pdfText(input.code, 'AX-CERT-INVALID')
  const studentName = pdfText(input.studentName, 'Axiom Student')
  const courseTitle = pdfText(input.courseTitle, 'Axiom Course')
  const issuedDate = pdfText(input.issuedDate, new Date().toISOString().slice(0, 10))
  const verifyUrl = `https://axiomacademyeg.com/verify/${code}`

  // Colors in 0..1 RGB: #1C1C1C = (0.110, 0.110, 0.110), #C6F432 = (0.776, 0.957, 0.196), #F2F2EC = (0.949, 0.949, 0.925)
  const ops: string[] = [
    // Dark background canvas
    '0.110 0.110 0.110 rg 0 0 842 595 re f',
    // Subtle outer frame
    '0.290 0.290 0.275 RG 1.2 w 28 28 786 539 re S',
    // Lime inner corner accent band at top
    '0.776 0.957 0.196 rg 28 559 786 8 re f',
    // Bottom lime thin bar
    '0.776 0.957 0.196 rg 28 28 786 4 re f',
    // Geometric Axiom "A" logo mark centered near top (x=421, y=476..522)
    '0.776 0.957 0.196 RG 3.5 w',
    '401 478 m 421 524 l 441 478 l S',
    '409 494 m 433 494 l S',
    // Brand heading
    'BT /F2 15 Tf 0.776 0.957 0.196 rg 345 450 Td (AXIOM ACADEMY) Tj ET',
    // Title
    'BT /F2 30 Tf 0.949 0.949 0.925 rg 194 398 Td (CERTIFICATE OF COMPLETION) Tj ET',
    // Subtitle
    'BT /F1 13 Tf 0.720 0.720 0.690 rg 314 358 Td (This certifies that) Tj ET',
    // Student Name
    `BT /F2 32 Tf 0.776 0.957 0.196 rg ${centerX(studentName, 32)} 310 Td (${studentName}) Tj ET`,
    // Divider line
    '0.320 0.320 0.300 RG 1 w 210 290 m 632 290 l S',
    // Completion line
    'BT /F1 13 Tf 0.720 0.720 0.690 rg 295 262 Td (has successfully completed the course) Tj ET',
    // Course Title
    `BT /F2 22 Tf 0.949 0.949 0.925 rg ${centerX(courseTitle, 22)} 222 Td (${courseTitle}) Tj ET`,
    // Meta footer: Date & Verification code
    '0.260 0.260 0.245 RG 0.8 w 72 132 m 770 132 l S',
    'BT /F1 10 Tf 0.650 0.650 0.620 rg 72 108 Td (ISSUED DATE) Tj ET',
    `BT /F2 13 Tf 0.949 0.949 0.925 rg 72 88 Td (${issuedDate}) Tj ET`,
    'BT /F1 10 Tf 0.650 0.650 0.620 rg 540 108 Td (CERTIFICATE CODE) Tj ET',
    `BT /F2 13 Tf 0.776 0.957 0.196 rg 540 88 Td (${code}) Tj ET`,
    // Verification URL
    `BT /F1 10 Tf 0.650 0.650 0.620 rg 72 56 Td (Verify online: ${pdfText(verifyUrl, 'https://axiomacademyeg.com/verify')}) Tj ET`,
  ]
  const stream = ops.join('\n')
  const streamBytes = new TextEncoder().encode(stream)

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ]

  let body = '%PDF-1.4\n'
  const offsets: number[] = [0]
  const enc = new TextEncoder()
  for (const obj of objects) {
    offsets.push(enc.encode(body).length)
    body += obj
  }
  const xrefPos = enc.encode(body).length
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  return enc.encode(body + xref + trailer)
}
