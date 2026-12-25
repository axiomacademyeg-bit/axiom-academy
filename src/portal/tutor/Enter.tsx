import { useEffect, useState } from 'react'
import { Globe } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { navigate } from '../../lib/router'
import { ExternalLink } from '../../lib/native'
import { LogoMark } from '../Shell'
import { call, setExtKey, useT } from './api'

/** The WhatsApp link lands here. It is spent on a tap, never on load, so a link preview can't use it up. */
export default function Enter() {
  const { s, toggle } = useT()
  const { session, profile, refreshProfile } = useAuth()
  const [token] = useState(() => {
    const raw = window.location.hash.slice(1)
    const tilde = raw.indexOf('~')
    if (tilde >= 0) {
      setExtKey(raw.slice(tilde + 1))
      return raw.slice(0, tilde)
    }
    return raw
  })
  const [status, setStatus] = useState<'idle' | 'busy' | 'bad'>(token ? 'idle' : 'bad')
  const mine = profile?.role === 'tutor'
  useEffect(() => { if (mine) navigate('/tutor') }, [mine])

  const enter = async () => {
    setStatus('busy')
    const { data } = await call<{ token_hash: string }>({ action: 'enter', token })
    if (!data?.token_hash) return setStatus('bad')
    const { error } = await supabase.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' })
    if (error) return setStatus('bad')
    await refreshProfile()
    navigate('/tutor')
  }
  return (
    <main className="tutor-enter">
      <button className="btn sm tutor-lang" onClick={toggle}><Globe size={15} aria-hidden /> {s.lang}</button>
      <LogoMark size={56} />
      {status === 'bad' ? (
        <>
          <h1>{s.badTitle}</h1><p>{s.badBody}</p>
          <ExternalLink className="btn primary lg" href="https://wa.me/201100359496?text=dashboard">{s.badBtn}</ExternalLink>
        </>
      ) : (
        <>
          <h1>{s.enterTitle}</h1><p>{s.enterBody}</p>
          {session && !mine && <p className="hint">{s.enterSwitch}</p>}
          <button className="btn primary lg" disabled={status === 'busy'} onClick={enter}>{status === 'busy' ? s.entering : s.enterBtn}</button>
        </>
      )}
    </main>
  )
}
