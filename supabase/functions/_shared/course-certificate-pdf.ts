// Axiom Academy course completion certificate PDF generator (pdf-lib + fontkit + Amiri-Bold SIL OFL).
// Supports English, shaped RTL Arabic (joined letters + Lam-Alef ligatures), mixed Arabic+Latin BiDi,
// and long names (60+ chars) with automatic shrink-to-fit and 2-line wrapping.
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'npm:pdf-lib@1.17.1'
import fontkit from 'npm:@pdf-lib/fontkit@1.1.1'
import { getAmiriBoldBytes } from './fonts/amiri-bold.ts'

export interface CertificatePdfInput {
  code: string
  studentName: string
  courseTitle: string
  issuedDate: string
}

// Arabic Presentation Forms-B table: [isolated, final, initial, medial].
// Right-joining letters set initial = null and medial = null.
const ARABIC_FORMS: Record<number, [number, number, number | null, number | null]> = {
  0x0621: [0xfe80, 0xfe80, null, null],     // ء
  0x0622: [0xfe81, 0xfe82, null, null],     // آ
  0x0623: [0xfe83, 0xfe84, null, null],     // أ
  0x0624: [0xfe85, 0xfe86, null, null],     // ؤ
  0x0625: [0xfe87, 0xfe88, null, null],     // إ
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // ئ
  0x0627: [0xfe8d, 0xfe8e, null, null],     // ا
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // ب
  0x0629: [0xfe93, 0xfe94, null, null],     // ة
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // ت
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // ث
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // ج
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // ح
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // خ
  0x062f: [0xfea9, 0xfeaa, null, null],     // د
  0x0630: [0xfeab, 0xfeac, null, null],     // ذ
  0x0631: [0xfead, 0xfeae, null, null],     // ر
  0x0632: [0xfeaf, 0xfeb0, null, null],     // ز
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // س
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // ش
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // ص
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // ض
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // ط
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ظ
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ع
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // غ
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // ـ (tatweel)
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // ف
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // ق
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // ك
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // ل
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // م
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // ن
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // ه
  0x0648: [0xfeed, 0xfeee, null, null],     // و
  0x0649: [0xfeef, 0xfef0, null, null],     // ى
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // ي
}

// Mandatory Lam-Alef ligatures: [isolated, final]
const LAM_ALEF: Record<number, [number, number]> = {
  0x0622: [0xfef5, 0xfef6], // لآ
  0x0623: [0xfef7, 0xfef8], // لأ
  0x0625: [0xfef9, 0xfefa], // لإ
  0x0627: [0xfefb, 0xfefc], // لا
}

const isTashkeel = (cp: number) =>
  (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 || (cp >= 0x06d6 && cp <= 0x06ed)

const canJoinNext = (cp: number): boolean => {
  const f = ARABIC_FORMS[cp]
  return Boolean(f && f[2] !== null)
}

const canJoinPrev = (cp: number): boolean => cp in ARABIC_FORMS

const hasArabic = (text: string): boolean =>
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text)

const isArabicLetterOrForm = (ch: string): boolean => {
  const cp = ch.codePointAt(0) ?? 0
  return (cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0xfe70 && cp <= 0xfefc)
}

const isLatinOrDigit = (ch: string): boolean => /[A-Za-z0-9]/.test(ch)

function cleanInput(value: string, fallback: string): string {
  const cleaned = value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return cleaned || fallback
}

/** Shape Arabic characters in logical order to connected Presentation Forms-B (+ Lam-Alef ligatures). */
export function shapeArabic(input: string): string {
  const chars = [...input].filter((ch) => !isTashkeel(ch.codePointAt(0) ?? 0))
  const out: string[] = []
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0) ?? 0
    const forms = ARABIC_FORMS[cp]
    if (!forms) {
      out.push(chars[i])
      continue
    }
    const prevCp = i > 0 ? (chars[i - 1].codePointAt(0) ?? 0) : 0
    const prevJoins = i > 0 && canJoinNext(prevCp)

    // Mandatory Lam-Alef ligature
    if (cp === 0x0644 && i + 1 < chars.length) {
      const nextCp = chars[i + 1].codePointAt(0) ?? 0
      const lig = LAM_ALEF[nextCp]
      if (lig) {
        out.push(String.fromCodePoint(prevJoins ? lig[1] : lig[0]))
        i++
        continue
      }
    }

    const nextCp = i + 1 < chars.length ? (chars[i + 1].codePointAt(0) ?? 0) : 0
    const nextJoins = i + 1 < chars.length && canJoinPrev(nextCp) && forms[2] !== null

    let shaped = forms[0]
    if (prevJoins && nextJoins && forms[3] !== null) shaped = forms[3]
    else if (prevJoins) shaped = forms[1]
    else if (nextJoins && forms[2] !== null) shaped = forms[2]
    out.push(String.fromCodePoint(shaped))
  }
  return out.join('')
}

const MIRROR_BRACKETS: Record<string, string> = {
  '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<',
}

/**
 * Convert a logical string into visual LTR glyph order for PDF drawing.
 * Pure Latin strings are unchanged. Strings containing Arabic use RTL base direction:
 * runs are ordered right-to-left, Arabic runs are reversed, and Latin/number runs stay LTR.
 */
export function visualOrder(logical: string): string {
  const shaped = shapeArabic(logical)
  if (!hasArabic(shaped)) return shaped

  // Split into runs of 'rtl' (Arabic), 'ltr' (Latin/digits/internal punctuation), or 'neutral' (spaces/brackets/dash)
  type Run = { kind: 'rtl' | 'ltr' | 'neutral'; text: string }
  const runs: Run[] = []
  const chars = [...shaped]

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    let kind: Run['kind'] = 'neutral'
    if (isArabicLetterOrForm(ch)) kind = 'rtl'
    else if (isLatinOrDigit(ch)) kind = 'ltr'

    if (runs.length && runs[runs.length - 1].kind === kind) runs[runs.length - 1].text += ch
    else runs.push({ kind, text: ch })
  }

  // Merge spaces/punctuation between two LTR runs into one LTR run (e.g. "MIT 18.06", "Calculus 2").
  for (let i = 1; i < runs.length - 1; i++) {
    if (runs[i].kind === 'neutral' && runs[i - 1].kind === 'ltr' && runs[i + 1].kind === 'ltr') {
      if (!/[()]/.test(runs[i].text)) {
        runs[i - 1].text += runs[i].text + runs[i + 1].text
        runs.splice(i, 2)
        i--
      }
    }
  }

  // Order runs right-to-left; mirror neutral brackets; reverse Arabic runs only.
  return runs
    .reverse()
    .map((r) => {
      if (r.kind === 'rtl') return [...r.text].reverse().join('')
      if (r.kind === 'ltr') return r.text
      return [...r.text].reverse().map((c) => MIRROR_BRACKETS[c] ?? c).join('')
    })
    .join('')
}

/** Fit text to maxWidth by shrinking down to minSize, or wrapping into up to 2 balanced logical lines. */
function fitAndOrderLines(
  logical: string,
  font: PDFFont,
  maxWidth: number,
  startSize: number,
  minSize: number,
): { lines: string[]; size: number } {
  for (let size = startSize; size >= minSize; size -= 2) {
    const vis = visualOrder(logical)
    if (font.widthOfTextAtSize(vis, size) <= maxWidth) {
      return { lines: [vis], size }
    }
  }
  const words = logical.split(' ').filter(Boolean)
  if (words.length <= 1) {
    return { lines: [visualOrder(logical)], size: minSize }
  }
  // Pick the split point that balances the two lines most evenly.
  let bestIdx = Math.ceil(words.length / 2)
  let bestDiff = Infinity
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(' ')
    const l2 = words.slice(i).join(' ')
    const diff = Math.abs(font.widthOfTextAtSize(visualOrder(l1), minSize) - font.widthOfTextAtSize(visualOrder(l2), minSize))
    if (diff < bestDiff) {
      bestDiff = diff
      bestIdx = i
    }
  }
  const line1 = visualOrder(words.slice(0, bestIdx).join(' '))
  const line2 = visualOrder(words.slice(bestIdx).join(' '))
  let size = minSize
  while (
    size > 12 &&
    (font.widthOfTextAtSize(line1, size) > maxWidth || font.widthOfTextAtSize(line2, size) > maxWidth)
  ) {
    size -= 1
  }
  return { lines: [line1, line2], size }
}

function drawCentered(page: PDFPage, text: string, y: number, font: PDFFont, size: number, color: ReturnType<typeof rgb>) {
  const width = font.widthOfTextAtSize(text, size)
  const x = Math.max(40, (842 - width) / 2)
  page.drawText(text, { x, y, size, font, color })
}

export async function buildCertificatePdf(input: CertificatePdfInput): Promise<Uint8Array> {
  const code = cleanInput(input.code, 'AX-CERT-INVALID')
  const rawName = cleanInput(input.studentName, 'Axiom Student')
  const rawCourse = cleanInput(input.courseTitle, 'Axiom Course')
  const issuedDate = cleanInput(input.issuedDate, new Date().toISOString().slice(0, 10))
  const verifyUrl = `https://axiomacademyeg.com/verify/${code}`

  const pdfDoc = await PDFDocument.create()
  pdfDoc.registerFontkit(fontkit)
  const font = await pdfDoc.embedFont(getAmiriBoldBytes(), { subset: false })

  const page = pdfDoc.addPage([842, 595])
  const bg = rgb(0.11, 0.11, 0.11)       // #1C1C1C
  const lime = rgb(0.776, 0.957, 0.196)  // #C6F432
  const offWhite = rgb(0.949, 0.949, 0.925) // #F2F2EC
  const muted = rgb(0.72, 0.72, 0.69)
  const frame = rgb(0.29, 0.29, 0.275)
  const divider = rgb(0.32, 0.32, 0.3)

  // Background canvas + frame + accent bars
  page.drawRectangle({ x: 0, y: 0, width: 842, height: 595, color: bg })
  page.drawRectangle({ x: 28, y: 28, width: 786, height: 539, borderColor: frame, borderWidth: 1.2 })
  page.drawRectangle({ x: 28, y: 559, width: 786, height: 8, color: lime })
  page.drawRectangle({ x: 28, y: 28, width: 786, height: 4, color: lime })

  // Geometric Axiom "A" logo mark centered near top
  page.drawLine({ start: { x: 401, y: 478 }, end: { x: 421, y: 524 }, thickness: 3.5, color: lime })
  page.drawLine({ start: { x: 421, y: 524 }, end: { x: 441, y: 478 }, thickness: 3.5, color: lime })
  page.drawLine({ start: { x: 409, y: 494 }, end: { x: 433, y: 494 }, thickness: 3.5, color: lime })

  drawCentered(page, 'AXIOM ACADEMY', 450, font, 14, lime)
  drawCentered(page, 'CERTIFICATE OF COMPLETION', 402, font, 28, offWhite)
  drawCentered(page, 'This certifies that', 362, font, 13, muted)

  // Student Name (shaped + BiDi + auto-fit / 2-line wrap)
  const nameFit = fitAndOrderLines(rawName, font, 700, 30, 19)
  if (nameFit.lines.length === 1) {
    drawCentered(page, nameFit.lines[0], 310, font, nameFit.size, lime)
  } else {
    drawCentered(page, nameFit.lines[0], 324, font, nameFit.size, lime)
    drawCentered(page, nameFit.lines[1], 298, font, nameFit.size, lime)
  }

  // Divider line
  page.drawLine({ start: { x: 210, y: 282 }, end: { x: 632, y: 282 }, thickness: 1, color: divider })
  drawCentered(page, 'has successfully completed the course', 256, font, 13, muted)

  // Course Title (shaped + BiDi + auto-fit / 2-line wrap)
  const courseFit = fitAndOrderLines(rawCourse, font, 700, 22, 16)
  if (courseFit.lines.length === 1) {
    drawCentered(page, courseFit.lines[0], 212, font, courseFit.size, offWhite)
  } else {
    drawCentered(page, courseFit.lines[0], 224, font, courseFit.size, offWhite)
    drawCentered(page, courseFit.lines[1], 200, font, courseFit.size, offWhite)
  }

  // Footer metadata
  page.drawLine({ start: { x: 72, y: 132 }, end: { x: 770, y: 132 }, thickness: 0.8, color: divider })
  page.drawText('ISSUED DATE', { x: 72, y: 108, size: 10, font, color: muted })
  page.drawText(issuedDate, { x: 72, y: 88, size: 13, font, color: offWhite })
  page.drawText('CERTIFICATE CODE', { x: 540, y: 108, size: 10, font, color: muted })
  page.drawText(code, { x: 540, y: 88, size: 13, font, color: lime })
  page.drawText(`Verify online: ${verifyUrl}`, { x: 72, y: 56, size: 10, font, color: muted })

  return await pdfDoc.save({ useObjectStreams: false })
}
