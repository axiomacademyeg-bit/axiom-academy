import { useI18n } from './i18n'
import { MoonStar } from 'lucide-react'
import { endsLate } from '../lib/time'

/** The academy's preference, not a rule: sessions should end by midnight, Cairo time. Both sides may still agree to a later one. */
export default function LateNote({ at, minutes }: { at: Date | null; minutes: number }) {
  const ar = useI18n().lang === 'ar'
  if (!at || Number.isNaN(at.getTime()) || !endsLate(at, minutes)) return null
  return (
    <p className="late-note" role="status">
      <MoonStar size={16} aria-hidden />
      <span>{ar ? 'يُفضّل إن الحصة تخلص قبل 12 منتصف الليل بتوقيت القاهرة. تقدر تكمل لو الميعاد مناسب.' : 'We prefer sessions to end by midnight, Cairo time. You can still continue if this time suits you.'}</span>
    </p>
  )
}
