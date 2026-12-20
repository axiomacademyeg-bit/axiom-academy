// Short tutor messages after a session that are not notes themselves.
export const FINISHED = /^(?:(?:تم\s*)?(?:خلصت|خلصنا|نهيت|أنهيت|انهيت|انتهيت|انتهت|خلصت الحصة|نهيت الحصة|الحصة خلصت|الحصة انتهت)(?:\s*(?:ال)?(?:حصة|حصه|سيشن))?|(?:session\s*)?(?:done|finished|ended|over)(?:\s*the\s*session)?)[\s.!✅👍]*$/i
export const NOTES_LABEL = /^(?:(?:دي|ده|هذه|هذي|هاي|اهي|أهي|هنا)\s*)?(?:ال)?(?:نوتس|نوتات|نوت|ملاحظات|الملاحظات)(?:\s*(?:الحصة|الحصه))?[\s.!:👇]*$|^(?:here\s*(?:are|is)\s*)?(?:the\s*)?notes?[\s.!:👇]*$/i

export type DashboardNoteFields = { covered: string; practise: string; next: string }
const MARKER = '[Dashboard]'
const LABELS = { covered: 'Covered:', practise: 'Practise:', next: 'Next:' } as const

/** Split sessions.notes into the single dashboard block (if any) and all WhatsApp note paragraphs. */
export function parseDashboardNotes(existing: string | null | undefined): DashboardNoteFields & { whatsapp: string } {
  const parts = String(existing ?? '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const wa: string[] = []
  const fields: DashboardNoteFields = { covered: '', practise: '', next: '' }
  for (const p of parts) {
    if (p.startsWith(MARKER)) {
      const body = p.slice(MARKER.length).trim()
      let current: keyof DashboardNoteFields | null = null
      for (const line of body.split('\n')) {
        const hit = (Object.keys(LABELS) as (keyof DashboardNoteFields)[]).find((k) => line.startsWith(LABELS[k]))
        if (hit) {
          current = hit
          fields[hit] = line.slice(LABELS[hit].length).trim()
        } else if (current) {
          fields[current] = [fields[current], line].filter(Boolean).join('\n')
        }
      }
    } else {
      wa.push(p)
    }
  }
  return { ...fields, whatsapp: wa.join('\n\n') }
}

/** Merge structured dashboard notes into sessions.notes without overwriting or duplicating WhatsApp notes. */
export function mergeDashboardNotes(existing: string | null | undefined, entry: DashboardNoteFields): string | null {
  const { whatsapp } = parseDashboardNotes(existing)
  const lines = [
    entry.covered.trim() ? `${LABELS.covered} ${entry.covered.trim()}` : '',
    entry.practise.trim() ? `${LABELS.practise} ${entry.practise.trim()}` : '',
    entry.next.trim() ? `${LABELS.next} ${entry.next.trim()}` : '',
  ].filter(Boolean)
  const blocks = [whatsapp, lines.length ? `${MARKER}\n${lines.join('\n')}` : ''].filter(Boolean)
  return blocks.length ? blocks.join('\n\n') : null
}

export const TUTOR_MAX_FILE_BYTES = 20 * 1024 * 1024

/** Run a contact-detail filter on session notes while keeping leading [YYYY-MM-DD HH:MM] WhatsApp timestamps intact. */
export function cleanNotesText(raw: string | null | undefined, filterFn: (t: string) => string): string {
  return String(raw ?? '')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const m = block.match(/^(\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]\s*)([\s\S]*)$/)
      if (!m) return filterFn(block).trim()
      const body = filterFn(m[2]).trim()
      return body ? `${m[1]}${body}` : m[1].trim()
    })
    .filter(Boolean)
    .join('\n\n')
}
export const TUTOR_UPLOAD_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
}

/** Strip contact details from the filename stem while keeping a safe extension. */
export function sanitizeUploadName(raw: string, cleanFn: (t: string) => string): { name: string; ext: string; mime: string } | null {
  const base = String(raw ?? '').split(/[\\/]/).pop()?.trim().slice(0, 220) ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return null
  const ext = base.slice(dot + 1).toLowerCase()
  const mime = TUTOR_UPLOAD_TYPES[ext]
  if (!mime) return null
  const stem = cleanFn(base.slice(0, dot)).replace(/\s+/g, ' ').trim().slice(0, 180)
  return { name: `${stem || 'Material'}.${ext}`, ext, mime }
}
