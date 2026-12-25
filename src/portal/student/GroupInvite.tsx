import { useState } from 'react'
import { useT } from './data'
import { ExternalLink } from '../../lib/native'

/** The invite link of a group class: copy it or share it on WhatsApp. */
export default function GroupInvite({ code, subject, start }: { code: string; subject: string; start: Date }) {
  const { s, lang } = useT()
  const [copied, setCopied] = useState(false)
  const locale = lang === 'ar' ? 'ar' : 'en-GB'
  const link = `https://axiomacademyeg.com/dashboard/join/${code}`
  const when = `${start.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}, ${start.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
  const msg = s.inviteMsg.replace('{subject}', subject).replace('{when}', when).replace('{link}', link)
  return (
    <div className="invite-box" style={{ display: 'grid', gap: 6, margin: '8px 0' }}>
      <small className="muted">{s.inviteTitle}</small>
      <input readOnly dir="ltr" value={link} onFocus={(e) => e.currentTarget.select()} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn sm" onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true) }}>{copied ? s.copied : s.copyLink}</button>
        <ExternalLink className="btn sm primary" href={`https://wa.me/?text=${encodeURIComponent(msg)}`}>{s.shareWa}</ExternalLink>
      </div>
    </div>
  )
}
