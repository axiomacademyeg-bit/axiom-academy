// Short tutor messages after a session that are not notes themselves.
export const FINISHED = /^(?:(?:تم\s*)?(?:خلصت|خلصنا|نهيت|أنهيت|انهيت|انتهيت|انتهت|خلصت الحصة|نهيت الحصة|الحصة خلصت|الحصة انتهت)(?:\s*(?:ال)?(?:حصة|حصه|سيشن))?|(?:session\s*)?(?:done|finished|ended|over)(?:\s*the\s*session)?)[\s.!✅👍]*$/i
export const NOTES_LABEL = /^(?:(?:دي|ده|هذه|هذي|هاي|اهي|أهي|هنا)\s*)?(?:ال)?(?:نوتس|نوتات|نوت|ملاحظات|الملاحظات)(?:\s*(?:الحصة|الحصه))?[\s.!:👇]*$|^(?:here\s*(?:are|is)\s*)?(?:the\s*)?notes?[\s.!:👇]*$/i
