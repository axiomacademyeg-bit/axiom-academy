// Pure helpers for meta-leads-webhook: map Instant Form field_data to columns and normalise phones to E.164.
// Question keys are never hardcoded: custom questions get Meta-generated keys (e.g. "what_do_you_need?"),
// so we match on words in the key and fall back to the answer itself.

export type Field = { name: string; values?: string[] }
export type Mapped = { full_name?: string; phone?: string; email?: string; need?: string; subject?: string }

const NEEDS = ['1-on-1 session', 'assignment guidance', 'exam revision']
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim()

export function mapFields(fields: Field[]): Mapped {
  const out: Mapped = {}
  const first: Record<string, string> = {}
  const rest: [string, string][] = []
  for (const f of fields) {
    const v = (f.values ?? []).map((x) => String(x).trim()).filter(Boolean).join(', ')
    if (!v) continue
    const k = norm(f.name)
    if (k === 'full name' || k === 'name') out.full_name ??= v
    else if (k === 'first name') first.first = v
    else if (k === 'last name') first.last = v
    else if (k.includes('phone') || k.includes('mobile') || k.includes('whatsapp')) out.phone ??= v
    else if (k === 'email' || k.includes('e mail') || k.includes('email')) out.email ??= v
    else rest.push([k, v])
  }
  if (!out.full_name && (first.first || first.last)) out.full_name = [first.first, first.last].filter(Boolean).join(' ')
  for (const [k, v] of rest) {
    const answer = norm(v)
    if (!out.need && (/\bneed\b|\bhelp\b|\bservice\b|\blooking\b/.test(k) || NEEDS.some((n) => answer === norm(n)))) out.need = v
    else if (!out.subject && /subject|course|module|class|مادة/.test(k)) out.subject = v
  }
  // Any custom answer still unplaced becomes the subject (the form's other short-answer question).
  if (!out.subject) { const left = rest.find(([, v]) => v !== out.need); if (left) out.subject = left[1] }
  return out
}

// Country code → national significant number lengths.
const CODES: Record<string, number[]> = { '965': [8], '44': [10], '966': [9], '971': [9], '974': [8], '973': [8], '968': [8], '20': [10] }

/** E.164 ("+96550000000") or null when the country can't be told safely. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null
  let d = String(input).replace(/[^\d+]/g, '')
  const plus = d.startsWith('+')
  d = d.replace(/\D/g, '').replace(/^00/, '')
  if (!d) return null
  // Already international: a known code followed by a right-length number (a trunk 0 after the code is dropped).
  for (const [cc, lens] of Object.entries(CODES)) {
    if (!d.startsWith(cc)) continue
    let n = d.slice(cc.length)
    if (n.startsWith('0') && lens.includes(n.length - 1)) n = n.slice(1)
    if (lens.includes(n.length)) return `+${cc}${n}`
  }
  if (plus && d.length >= 8 && d.length <= 15) return `+${d}`
  // Local formats that are unambiguous.
  if (/^07\d{9}$/.test(d)) return `+44${d.slice(1)}`        // UK mobile
  if (/^7\d{9}$/.test(d)) return `+44${d}`                   // UK mobile without 0
  if (/^01\d{9}$/.test(d)) return `+20${d.slice(1)}`         // Egypt mobile
  // 8-digit Gulf numbers (KW/QA/BH/OM) and 05… (KSA/UAE) are ambiguous without a country: leave as typed.
  return null
}
