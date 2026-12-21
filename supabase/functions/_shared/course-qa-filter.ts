// Contact-sharing and price-talk filter for course Q&A and reviews.
// Reuses ruleFlags from transcript-scan.ts and money patterns aligned with outbound-review.ts.
import { asciiDigits, ruleFlags } from './transcript-scan.ts'

const FOREIGN_LATIN = 'AED|SAR|QAR|KWD|OMR|BHD|USD|EUR|GBP'
const FOREIGN_AR = 'درهم|ريال|دينار|دولار|يورو'
const MONEY_AMOUNT = new RegExp(
  `\\d\\s*(?:${FOREIGN_LATIN}|EGP|LE)\\b|\\b(?:${FOREIGN_LATIN}|EGP|LE)\\s*\\d|\\d\\s*(?:${FOREIGN_AR}|جنيه|ج\\.م)|(?:${FOREIGN_AR}|جنيه|ج\\.م)\\s*\\d`,
  'i',
)
const PRICE_WORDS = /(?:^|[\s.,!?()،؟])(سعر|أسعار|اسعار|فلوس|تكلفة|خصم|كوبون|دفع|ادفع|استرداد|فودافون|انستا ?باي|إنستا ?باي|حول|تحويل|price|cost|pricing|fee|fees|discount|coupon|refund|payment|pay|paid|vodafone ?cash|instapay)(?:$|[\s.,!?()،؟])/i
const BARE_EGP = /(?:^|[\s.,!?()،؟])(egp|جنيه|ج\.م)(?:$|[\s.,!?()،؟])/i

export type CourseFilterViolation =
  | 'email'
  | 'phone'
  | 'link'
  | 'handle'
  | 'offer_contact'
  | 'move_off_platform'
  | 'price_talk'
  | 'other'

/** Returns a violation kind if text shares contact details, attempts to move off-platform, or discusses price/payment. */
export function scanCourseText(raw: string): CourseFilterViolation | null {
  const text = raw.trim()
  if (!text) return null
  const flags = ruleFlags([{ sec: 0, speaker: 'user', text }])
  if (flags.length > 0) return flags[0].kind
  const normalized = asciiDigits(text)
  if (MONEY_AMOUNT.test(normalized) || BARE_EGP.test(normalized) || PRICE_WORDS.test(normalized)) {
    return 'price_talk'
  }
  return null
}
