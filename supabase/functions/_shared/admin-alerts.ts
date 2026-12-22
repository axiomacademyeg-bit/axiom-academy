// The owner's rule: WhatsApp only gets what needs them. Everything is still logged in assistant_log (CRM activity list).
export type AlertRoute = { level: 'send' | 'record'; key: string | null }

const SMALL_TALK = /^(hi|hello|hey|thanks?|thank you|ok(ay)?|good (morning|evening)|السلام عليكم|سلام|اهلا|أهلا|مساء الخير|مساء النور|صباح الخير|صباح النور|شكرا|شكرًا|تمام|ماشي|اوك|أوك|[👍🙏🌷❤️]+)[\s.!؟?]*$/iu

/** A chat is known by its number, else its request code, else the start of the alert. */
const chatKey = (text: string) => text.match(/\+?\d{9,}/)?.[0]?.replace('+', '') ?? text.match(/\bA-\d+/)?.[0] ?? text.slice(0, 40)

export function routeAlert(text: string): AlertRoute {
  if (/Reply \*yes\*/.test(text)) return { level: 'send', key: null }
  // Progress the owner doesn't act on, or a second alert about something already alerted.
  if (/^👍 /.test(text) || /^✅ .*tutor accepted/.test(text) || /^✅ \*?تم الاتفاق/.test(text)) return { level: 'record', key: null }
  if (/^⚠️ A-\d+: Not sent \(Held by the reviewer/.test(text)) return { level: 'record', key: null }
  if (/^📥 (Axiom|Tutoring):.* for \*/.test(text)) return { level: 'record', key: null }
  if (/^🛑 \*Message held/.test(text)) {
    // A retry in another format repeats the same message, usually with a different reason.
    const [to] = text.match(/\+\d+/) ?? ['']
    const first = text.split('\n').slice(3).find((l) => l.trim()) ?? ''
    return { level: 'send', key: `held:${to}:${first.slice(0, 40)}` }
  }
  if (/^💬 /.test(text)) {
    const said = text.match(/"([\s\S]*)"/)?.[1] ?? ''
    if (SMALL_TALK.test(said.trim())) return { level: 'record', key: null }
    return { level: 'send', key: `chat:${text.slice(2, text.indexOf('"')).trim()}` }
  }
  // One alert per chat until the owner answers: help requests, unknown numbers, reminders, stray files.
  if (/^(🙋|⏰ [+\S]|📩|📎|📥 (Axiom|Tutoring):|📥 \*Request from an unverified|Tutoring: )/.test(text) && !/^⏰ \*Deadline/.test(text)) {
    return { level: 'send', key: `chat:${chatKey(text)}` }
  }
  return { level: 'send', key: null }
}

/** Repeats stay quiet for this long, unless the owner has written since. */
export const REPEAT_WINDOW_MIN = 120
export const isRepeat = (lastSent: string | null | undefined, lastAdminMessage: string | null | undefined, now = Date.now()) => {
  if (!lastSent) return false
  if (now - Date.parse(lastSent) > REPEAT_WINDOW_MIN * 60000) return false
  return !lastAdminMessage || Date.parse(lastAdminMessage) <= Date.parse(lastSent)
}
