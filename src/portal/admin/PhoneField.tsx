/* eslint-disable react-refresh/only-export-components -- the field and its phone helpers live together */
import { useState } from 'react'

// Country calling codes. Egypt is the default (most tutors); the rest are alphabetical by name.
export const COUNTRIES: { code: string; dial: string; name: string; flag: string }[] = [
  { code: 'EG', dial: '20', name: 'Egypt', flag: '🇪🇬' },
  ...[
    { code: 'DZ', dial: '213', name: 'Algeria', flag: '🇩🇿' }, { code: 'AU', dial: '61', name: 'Australia', flag: '🇦🇺' },
    { code: 'AT', dial: '43', name: 'Austria', flag: '🇦🇹' }, { code: 'BH', dial: '973', name: 'Bahrain', flag: '🇧🇭' },
    { code: 'BD', dial: '880', name: 'Bangladesh', flag: '🇧🇩' }, { code: 'BE', dial: '32', name: 'Belgium', flag: '🇧🇪' },
    { code: 'BR', dial: '55', name: 'Brazil', flag: '🇧🇷' }, { code: 'CA', dial: '1', name: 'Canada', flag: '🇨🇦' },
    { code: 'CN', dial: '86', name: 'China', flag: '🇨🇳' }, { code: 'CY', dial: '357', name: 'Cyprus', flag: '🇨🇾' },
    { code: 'DK', dial: '45', name: 'Denmark', flag: '🇩🇰' }, { code: 'FI', dial: '358', name: 'Finland', flag: '🇫🇮' },
    { code: 'FR', dial: '33', name: 'France', flag: '🇫🇷' }, { code: 'DE', dial: '49', name: 'Germany', flag: '🇩🇪' },
    { code: 'GR', dial: '30', name: 'Greece', flag: '🇬🇷' }, { code: 'IN', dial: '91', name: 'India', flag: '🇮🇳' },
    { code: 'ID', dial: '62', name: 'Indonesia', flag: '🇮🇩' }, { code: 'IQ', dial: '964', name: 'Iraq', flag: '🇮🇶' },
    { code: 'IE', dial: '353', name: 'Ireland', flag: '🇮🇪' }, { code: 'IT', dial: '39', name: 'Italy', flag: '🇮🇹' },
    { code: 'JP', dial: '81', name: 'Japan', flag: '🇯🇵' }, { code: 'JO', dial: '962', name: 'Jordan', flag: '🇯🇴' },
    { code: 'KE', dial: '254', name: 'Kenya', flag: '🇰🇪' }, { code: 'KW', dial: '965', name: 'Kuwait', flag: '🇰🇼' },
    { code: 'LB', dial: '961', name: 'Lebanon', flag: '🇱🇧' }, { code: 'LY', dial: '218', name: 'Libya', flag: '🇱🇾' },
    { code: 'MY', dial: '60', name: 'Malaysia', flag: '🇲🇾' }, { code: 'MA', dial: '212', name: 'Morocco', flag: '🇲🇦' },
    { code: 'NL', dial: '31', name: 'Netherlands', flag: '🇳🇱' }, { code: 'NZ', dial: '64', name: 'New Zealand', flag: '🇳🇿' },
    { code: 'NG', dial: '234', name: 'Nigeria', flag: '🇳🇬' }, { code: 'NO', dial: '47', name: 'Norway', flag: '🇳🇴' },
    { code: 'OM', dial: '968', name: 'Oman', flag: '🇴🇲' }, { code: 'PK', dial: '92', name: 'Pakistan', flag: '🇵🇰' },
    { code: 'PS', dial: '970', name: 'Palestine', flag: '🇵🇸' }, { code: 'PH', dial: '63', name: 'Philippines', flag: '🇵🇭' },
    { code: 'PL', dial: '48', name: 'Poland', flag: '🇵🇱' }, { code: 'PT', dial: '351', name: 'Portugal', flag: '🇵🇹' },
    { code: 'QA', dial: '974', name: 'Qatar', flag: '🇶🇦' }, { code: 'RO', dial: '40', name: 'Romania', flag: '🇷🇴' },
    { code: 'RU', dial: '7', name: 'Russia', flag: '🇷🇺' }, { code: 'SA', dial: '966', name: 'Saudi Arabia', flag: '🇸🇦' },
    { code: 'SG', dial: '65', name: 'Singapore', flag: '🇸🇬' }, { code: 'ZA', dial: '27', name: 'South Africa', flag: '🇿🇦' },
    { code: 'KR', dial: '82', name: 'South Korea', flag: '🇰🇷' }, { code: 'ES', dial: '34', name: 'Spain', flag: '🇪🇸' },
    { code: 'SD', dial: '249', name: 'Sudan', flag: '🇸🇩' }, { code: 'SE', dial: '46', name: 'Sweden', flag: '🇸🇪' },
    { code: 'CH', dial: '41', name: 'Switzerland', flag: '🇨🇭' }, { code: 'SY', dial: '963', name: 'Syria', flag: '🇸🇾' },
    { code: 'TN', dial: '216', name: 'Tunisia', flag: '🇹🇳' }, { code: 'TR', dial: '90', name: 'Türkiye', flag: '🇹🇷' },
    { code: 'AE', dial: '971', name: 'UAE', flag: '🇦🇪' }, { code: 'GB', dial: '44', name: 'United Kingdom', flag: '🇬🇧' },
    { code: 'US', dial: '1', name: 'United States', flag: '🇺🇸' }, { code: 'YE', dial: '967', name: 'Yemen', flag: '🇾🇪' },
  ],
]
const DEFAULT = COUNTRIES[0]

/** Split a stored "+20 1001234567" into country + local digits. Unknown or empty → Egypt. */
export function splitPhone(value: string | null | undefined, fallback = DEFAULT.code) {
  const def = COUNTRIES.find((c) => c.code === fallback) ?? DEFAULT
  const digits = (value ?? '').replace(/\D/g, '')
  if (!value?.trim().startsWith('+') || !digits) return { country: def, local: digits }
  const match = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => digits.startsWith(c.dial))
  return match ? { country: match, local: digits.slice(match.dial.length) } : { country: def, local: digits }
}

/** "+<dial> <local>" with the domestic leading 0 dropped (Egyptian 010… → +20 10…). Empty local → ''. */
export function joinPhone(dial: string, local: string) {
  const d = local.replace(/\D/g, '').replace(/^0+/, '')
  return d ? `+${dial} ${d}` : ''
}

/** Countries matching what was typed in the code box: digits match the dial code, letters match the name. Pure. */
export function matchCountries(query: string) {
  const q = query.trim().replace(/^\+/, '').toLowerCase()
  if (!q) return COUNTRIES
  if (/^\d+$/.test(q)) return COUNTRIES.filter((c) => c.dial.startsWith(q)).sort((a, b) => a.dial.length - b.dial.length)
  return COUNTRIES.filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q)
}

/** WhatsApp number = country code (type it or pick from the list; Egypt by default) + local number. */
export default function PhoneField({ value, onChange, onBlur, label, defaultCountry }: {
  value: string; onChange?: (v: string) => void; onBlur?: (v: string) => void; label: string; defaultCountry?: string
}) {
  const start = splitPhone(value, defaultCountry)
  const [dial, setDial] = useState(start.country.dial)
  const [code, setCode] = useState<string | null>(start.country.code)
  const [query, setQuery] = useState<string | null>(null) // non-null while the code box is being edited
  const [local, setLocal] = useState(start.local)
  const country = COUNTRIES.find((c) => c.code === code)
  const list = query === null ? [] : matchCountries(query)

  const emit = (d: string, l: string, done = false) => { onChange?.(joinPhone(d, l)); if (done) onBlur?.(joinPhone(d, l)) }
  const pick = (c: (typeof COUNTRIES)[number]) => { setDial(c.dial); setCode(c.code); setQuery(null); emit(c.dial, local, true) }
  const typeCode = (text: string) => {
    setQuery(text)
    const digits = text.replace(/\D/g, '').slice(0, 4)
    if (!digits) return
    // Any typed code is accepted; the flag shows when it's a known country.
    const exact = COUNTRIES.filter((c) => c.dial === digits)
    setDial(digits); setCode(exact.length ? (exact.find((c) => c.code === code) ?? exact[0]).code : null)
    emit(digits, local)
  }
  const typeLocal = (text: string) => {
    // A full international number pasted or typed into the number box splits itself.
    if (text.trim().startsWith('+') || text.trim().startsWith('00')) {
      const s = splitPhone(`+${text.replace(/\D/g, '').replace(/^00/, '')}`)
      if (s.country && s.local) { setDial(s.country.dial); setCode(s.country.code); setLocal(s.local); emit(s.country.dial, s.local); return }
    }
    setLocal(text); emit(dial, text)
  }

  return (
    <div className="phone-field" dir="ltr">
      <div className="pf-code">
        {country && query === null && <span className="pf-flag" aria-hidden>{country.flag}</span>}
        <input aria-label={`${label} — country code`} role="combobox" aria-expanded={list.length > 0} inputMode="text" autoComplete="off"
          value={query ?? `+${dial}`}
          onFocus={(e) => { setQuery(''); e.currentTarget.select() }}
          onChange={(e) => typeCode(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) { e.preventDefault(); pick(list[0]) } if (e.key === 'Escape') setQuery(null) }}
          onBlur={() => { setTimeout(() => setQuery(null), 150); onBlur?.(joinPhone(dial, local)) }} />
        {list.length > 0 && (
          <ul className="pf-list" role="listbox">
            {list.map((c) => (
              <li key={c.code} role="option" aria-selected={c.code === code} onMouseDown={(e) => { e.preventDefault(); pick(c) }}>
                <span>{c.flag}</span><b>+{c.dial}</b><span className="pf-name">{c.name}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <input aria-label={label} inputMode="tel" maxLength={22} placeholder={code === 'EG' ? '10 0000 0000' : ''} value={local}
        onChange={(e) => typeLocal(e.target.value)}
        onBlur={() => onBlur?.(joinPhone(dial, local))} />
    </div>
  )
}
