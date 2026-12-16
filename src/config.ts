// =========================================================
// REPLACE ALL VALUES MARKED "REPLACE_ME" BEFORE LAUNCHING
// =========================================================

export const WHATSAPP = {
  UK:     '201100359496',    // UK button redirects to the Qatar number
  QATAR:  '201100359496',
  KUWAIT: '201000000001',
  USA:    '201000000001',    // USA button redirects to the Kuwait number
  EGYPT:  '201100359496',    // Egypt button redirects to the Qatar number
} as const

export const SOCIAL = {
  INSTAGRAM: 'https://www.instagram.com/axiomacademy/',
  TWITTER:   'https://www.instagram.com/axiomacademy/?s=20',
  LINKTREE:  'https://www.instagram.com/axiomacademy/',
} as const

export const whatsappUrl = (number: string, message?: string) => {
  const base = `https://wa.me/${number}`
  return message ? `${base}?text=${encodeURIComponent(message)}` : base
}
