/** The viewer's device timezone, e.g. "Africa/Cairo". */
export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/** "Cairo", "Doha", "London" — readable city from an IANA zone. */
export const zoneCity = (tz: string) => (tz.split('/').pop() ?? tz).replace(/_/g, ' ')

/** Format an instant in a specific timezone. */
export function fmtIn(iso: string, tz: string, locale: string, withDate = true) {
  return new Date(iso).toLocaleString(locale, {
    timeZone: tz, ...(withDate ? { weekday: 'short', day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit',
  })
}

/** True when a session runs past midnight or starts before 6:00, Cairo time. */
export function endsLate(start: Date, minutes: number) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(start).split(':').map(Number)
  return h < 6 || h * 60 + m + minutes > 1440
}
