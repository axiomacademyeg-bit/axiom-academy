import { Globe, LogOut } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { useT } from './api'

export default function Profile() {
  const { s, toggle } = useT()
  const { profile, signOut } = useAuth()
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo'

  return (
    <div className="tutor-home">
      <section className="tutor-card">
        <div className="tutor-card-head">
          <h2>{s.profileTitle}</h2>
        </div>
        <p className="hint">{s.profileSub}</p>
        <div className="tutor-kv">
          <div><span>{s.profileName}</span><b dir="auto">{profile?.full_name ?? '—'}</b></div>
          <div><span>{s.profileTimezone}</span><b dir="ltr">{profile?.timezone || tz}</b></div>
          <div>
            <span>{s.profileLanguage}</span>
            <button className="btn sm" onClick={toggle}><Globe size={15} aria-hidden /> {s.lang}</button>
          </div>
        </div>
        <p className="hint">{s.profileHint}</p>
        <div className="tutor-actions">
          <button className="btn" onClick={signOut}><LogOut size={16} className="flip" aria-hidden /> {s.signOut}</button>
        </div>
      </section>
      <section className="tutor-card">
        <p className="hint">{s.profileAvailabilitySoon}</p>
      </section>
    </div>
  )
}
