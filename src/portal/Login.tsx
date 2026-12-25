import { useEffect, useState, type FormEvent } from 'react'
import { Capacitor } from '@capacitor/core'
import { supabase, supabaseConfigured } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { homeFor, Link, navigate, safeNext } from '../lib/router'
import { authRedirect, ExternalLink, isNative, openExternal } from '../lib/native'
import { isDesktopApp } from '../lib/courseGuard'
import { captureReferralFromUrl, consumePendingReferralCode, requestTrackingAfterAuth, trackGrowthEvent } from '../lib/analytics'
import Shell, { CenterMessage, LogoMark } from './Shell'
import { useI18n } from './i18n'

type Mode = 'sign-in' | 'register'
type State = { kind: 'idle' } | { kind: 'busy'; what: string } | { kind: 'sent'; email: string } | { kind: 'error'; message: string }

const FACEBOOK_ON = import.meta.env.VITE_AUTH_FACEBOOK === '1'
const IOS_APP = isNative && Capacitor.getPlatform() === 'ios'
const DESKTOP_APP = isDesktopApp()

function AppleIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
      <path d="M16.37 12.62c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.78-3.32-1.8-1.41-.14-2.76.83-3.47.83-.72 0-1.82-.81-2.99-.79-1.54.02-2.96.9-3.75 2.27-1.6 2.78-.41 6.89 1.15 9.14.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.77.74 2.98.72 1.23-.02 2.01-1.12 2.76-2.23.87-1.28 1.23-2.52 1.25-2.58-.03-.01-2.39-.92-2.4-3.66ZM14.1 5.86c.63-.77 1.06-1.83.94-2.89-.91.04-2.01.61-2.66 1.37-.58.67-1.1 1.76-.96 2.8 1.01.08 2.05-.52 2.68-1.28Z" />
    </svg>
  )
}

/** Supabase reports a failed/expired email link in the URL (hash for implicit, query for PKCE). */
function linkErrorFromUrl(): string | null {
  const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search)
  return params.get('error_code') ?? params.get('error')
}

export default function Login() {
  const { t } = useI18n()
  const { session, profile } = useAuth()
  const params = new URLSearchParams(window.location.search)
  const next = safeNext(params.get('next'))
  // Coming from "Book a session": one screen, no Sign in / Register choice (both create the account).
  const booking = Boolean(next?.startsWith('/dashboard/book'))

  const [mode, setMode] = useState<Mode>(params.get('mode') === 'register' ? 'register' : 'sign-in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [state, setState] = useState<State>(() => {
    const code = linkErrorFromUrl()
    if (!code) return { kind: 'idle' }
    return { kind: 'error', message: /expired|invalid|otp/i.test(code) ? t.errLinkExpired : t.errSignIn }
  })
  const busy = state.kind === 'busy'

  useEffect(() => {
    captureReferralFromUrl()
  }, [])

  // Signed in → staff to /admin, everyone else to their dashboard (role from the profiles row).
  useEffect(() => {
    if (!session || !profile) return
    void requestTrackingAfterAuth()
    void consumePendingReferralCode()
    if (profile.created_at && Date.now() - Date.parse(profile.created_at) < 120_000) {
      const regKey = `pa_reg_${profile.id}`
      if (!localStorage.getItem(regKey)) {
        localStorage.setItem(regKey, '1')
        trackGrowthEvent({ name: 'CompleteRegistration' })
      }
    }
    // Honour ?next only when this role may open it; a student never lands on /admin.
    const allowed = next && (profile.role === 'admin' || !next.startsWith('/admin'))
    navigate(allowed ? next : homeFor(profile.role))
  }, [session, profile, next])

  const redirectTo = authRedirect(next)

  const oauth = async (provider: 'google' | 'facebook') => {
    setState({ kind: 'busy', what: provider })
    // In the app Google must run in the system browser (it blocks embedded WebViews); it returns via the app's URL scheme.
    const { data, error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: isNative } })
    if (error) return setState({ kind: 'error', message: t.errOAuth })
    if (isNative && data.url) { await openExternal(data.url); setState({ kind: 'idle' }) }
  }

  // iPhone app: native Sign in with Apple (App Store rule when Google/Facebook are offered).
  // Apple gets the SHA-256 of the nonce, Supabase the raw nonce; Apple shares the name only on the first sign-in.
  const apple = async () => {
    setState({ kind: 'busy', what: 'apple' })
    try {
      const { SignInWithApple } = await import('@capacitor-community/apple-sign-in')
      const raw = crypto.randomUUID()
      const hashed = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, '0')).join('')
      const { response } = await SignInWithApple.authorize({ clientId: 'com.axiomacademyeg.app', redirectURI: '', scopes: 'email name', nonce: hashed })
      const { error } = await supabase.auth.signInWithIdToken({ provider: 'apple', token: response.identityToken, nonce: raw })
      if (error) return setState({ kind: 'error', message: t.errOAuth })
      const fullName = [response.givenName, response.familyName].filter(Boolean).join(' ')
      if (fullName) await supabase.auth.updateUser({ data: { full_name: fullName } })
      setState({ kind: 'idle' })
    } catch (e) {
      // Closing Apple's sheet is not an error.
      setState(/cancel|1001/i.test(String(e)) ? { kind: 'idle' } : { kind: 'error', message: t.errOAuth })
    }
  }

  const sendCode = async (e: FormEvent) => {
    e.preventDefault()
    const address = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setState({ kind: 'error', message: t.errEmail })
    if (mode === 'register' && !booking && !name.trim()) return setState({ kind: 'error', message: t.errName })
    setState({ kind: 'busy', what: 'email' })
    const { error } = await supabase.auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: redirectTo, shouldCreateUser: true, data: mode === 'register' ? { full_name: name.trim() } : undefined },
    })
    if (error) return setState({ kind: 'error', message: /rate|seconds/i.test(error.message) ? t.errRate : t.errSend })
    setState({ kind: 'sent', email: address })
  }

  if (!supabaseConfigured) return <Shell><CenterMessage>{t.notConfigured}</CenterMessage></Shell>

  return (
    <Shell>
      <div style={{ display: 'grid', placeItems: 'center', minHeight: '72vh' }}>
        <div className="glass-card ax-frame" style={{ width: 'min(100%, 430px)', padding: 'clamp(24px, 5vw, 36px)' }}>
          <i /><i /><i /><i />
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}><LogoMark size={56} /></div>
          <p className="ax-eyebrow" style={{ textAlign: 'center', marginBottom: 18 }}>{t.lang === 'English' ? 'بوابة أكسيوم' : 'Axiom portal'}</p>

          {state.kind === 'sent' ? (
            <CodeStep email={state.email} redirectTo={redirectTo} onBack={() => setState({ kind: 'idle' })} />
          ) : (
            <>
              {booking ? (
                <>
                  <h1 style={{ fontSize: 'var(--fs-xl)', fontWeight: 600, textAlign: 'center' }}>{t.bookTitle}</h1>
                  <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-base)', textAlign: 'center', margin: '8px 0 20px' }}>{t.bookSub}</p>
                </>
              ) : (<>
              <div role="tablist" className="tabs" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', marginBottom: 18 }}>
                {(['sign-in', 'register'] as const).map((m) => (
                  <button key={m} role="tab" type="button" aria-selected={mode === m} className={mode === m ? 'active' : ''} style={{ textAlign: 'center' }}
                    onClick={() => { setMode(m); if (state.kind === 'error') setState({ kind: 'idle' }) }}>
                    {m === 'sign-in' ? t.loginTitle : t.register}
                  </button>
                ))}
              </div>
              <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-base)', textAlign: 'center', marginBottom: 20 }}>
                {mode === 'sign-in' ? t.loginSub : t.registerSub}
              </p>
              </>)}

              <div style={{ display: 'grid', gap: 10 }}>
                {IOS_APP && (
                  <button type="button" className="portal-btn provider" disabled={busy} onClick={apple} style={{ background: '#000', color: '#fff' }}>
                    <AppleIcon /> {state.kind === 'busy' && state.what === 'apple' ? t.opening : t.apple}
                  </button>
                )}
                {!DESKTOP_APP && <button type="button" className="portal-btn ghost provider" disabled={busy} onClick={() => oauth('google')}>
                  <GoogleIcon /> {state.kind === 'busy' && state.what === 'google' ? t.opening : t.google}
                </button>}
                {!DESKTOP_APP && FACEBOOK_ON && (
                  <button type="button" className="portal-btn ghost provider" disabled={busy} onClick={() => oauth('facebook')}>
                    <FacebookIcon /> {state.kind === 'busy' && state.what === 'facebook' ? t.opening : t.facebook}
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '20px 0', color: 'var(--color-text-muted)', fontSize: 'var(--fs-xs)' }}>
                <span style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.15)' }} />{t.orEmail}
                <span style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.15)' }} />
              </div>

              <form onSubmit={sendCode} noValidate style={{ display: 'grid', gap: 12 }}>
                {mode === 'register' && !booking && (
                  <label className="field">
                    <span>{t.fullName}</span>
                    <input className="neon-input" autoComplete="name" dir="auto" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
                  </label>
                )}
                <label className="field">
                  <span>{t.email}</span>
                  <input className="neon-input" type="email" inputMode="email" autoComplete="email" dir="ltr"
                    value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                </label>
                <button className="portal-btn solid" type="submit" disabled={busy} style={{ justifyContent: 'center' }}>
                  {state.kind === 'busy' && state.what === 'email' ? t.sending : t.sendCode}
                </button>
                <p className="muted" style={{ textAlign: 'center' }}>{t.noPassword}</p>
              </form>
              {!isNative && !booking && (
                <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-sm)', textAlign: 'center', marginTop: 16 }}>
                  <ExternalLink href="https://wa.me/201100359496?text=dashboard">{t.lang === 'English' ? 'مدرّس معانا؟ اطلب لينك الداشبورد على الواتساب' : 'A tutor with us? Get your dashboard link on WhatsApp'}</ExternalLink>
                </p>
              )}

              <p role="status" aria-live="polite" style={{ minHeight: 20, marginTop: 10, textAlign: 'center', color: '#F3A6B5', fontSize: 'var(--fs-sm)' }}>
                {state.kind === 'error' && state.message}
              </p>
              <p className="muted" style={{ textAlign: 'center', fontSize: 'var(--fs-xs)', marginTop: 6 }}>
                <Link href="/privacy" style={{ textDecoration: 'underline' }}>Privacy Policy · سياسة الخصوصية</Link>
              </p>
            </>
          )}
        </div>
      </div>
    </Shell>
  )
}

/** After sending: type the 6-digit code, or tap the link in the same email. */
function CodeStep({ email, redirectTo, onBack }: { email: string; redirectTo: string; onBack: () => void }) {
  const { t } = useI18n()
  const [code, setCode] = useState('')
  const [status, setStatus] = useState<'idle' | 'busy' | 'error' | 'resent'>('idle')

  const verify = async (e: FormEvent) => {
    e.preventDefault()
    const token = code.replace(/\D/g, '')
    if (token.length < 6) return setStatus('error')
    setStatus('busy')
    // App Store review account: it cannot receive our email, so its fixed "code" is its password.
    const { error } = email.trim().toLowerCase() === REVIEW_EMAIL
      ? await supabase.auth.signInWithPassword({ email: REVIEW_EMAIL, password: token })
      : await supabase.auth.verifyOtp({ email, token, type: 'email' })
    // Success: AuthProvider picks up the session and Login's effect routes by role.
    if (error) setStatus('error')
  }

  const resend = async () => {
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo } })
    setStatus(error ? 'error' : 'resent')
  }

  return (
    <div style={{ textAlign: 'center' }}>
      <h1 style={{ fontSize: 'var(--fs-xl)', fontWeight: 600 }}>{t.enterCode}</h1>
      <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-base)', margin: '10px 0 20px' }}>
        {t.codeSentTo} <bdi style={{ color: '#F2F2EC' }}>{email}</bdi>. {t.codeOrLink}
      </p>
      <form onSubmit={verify} noValidate style={{ display: 'grid', gap: 12 }}>
        <label htmlFor="otp" className="sr-only">{t.enterCode}</label>
        <input id="otp" className="neon-input" inputMode="numeric" autoComplete="one-time-code" maxLength={10} autoFocus dir="ltr"
          style={{ textAlign: 'center', fontSize: 'var(--fs-xl)', letterSpacing: '0.5em', fontFamily: "'Chakra Petch', monospace" }}
          value={code} placeholder="••••••" aria-invalid={status === 'error'}
          onChange={(e) => { setCode(e.target.value.replace(/[^\d]/g, '')); if (status === 'error') setStatus('idle') }} />
        <button className="portal-btn solid" type="submit" disabled={status === 'busy'} style={{ justifyContent: 'center' }}>
          {status === 'busy' ? t.checking : t.loginTitle}
        </button>
      </form>
      <p role="status" aria-live="polite" style={{ minHeight: 20, marginTop: 12, fontSize: 'var(--fs-sm)' }}>
        {status === 'error' && <span style={{ color: '#F3A6B5' }}>{t.errCode}</span>}
        {status === 'resent' && <span className="muted">{t.codeResent}</span>}
      </p>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 20, marginTop: 6, flexWrap: 'wrap' }}>
        <button type="button" className="text-btn" onClick={resend}>{t.resend}</button>
        <button type="button" className="text-btn" onClick={onBack}>{t.otherEmail}</button>
      </div>
    </div>
  )
}

const REVIEW_EMAIL = 'appreview@axiomacademyeg.com'

function GoogleIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="18" height="18">
      <path fill="#4285F4" d="M21.6 12.23c0-.68-.06-1.36-.18-2.02H12v3.83h5.4a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.9-1.75 2.96-4.33 2.96-7.33Z" />
      <path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.63-2.43l-3.24-2.5c-.9.6-2.05.96-3.39.96-2.6 0-4.81-1.76-5.6-4.12H3.06v2.58A10 10 0 0 0 12 22Z" />
      <path fill="#FBBC05" d="M6.4 13.91a6 6 0 0 1 0-3.82V7.51H3.06a10 10 0 0 0 0 8.98l3.34-2.58Z" />
      <path fill="#EA4335" d="M12 5.97c1.47 0 2.79.5 3.83 1.5l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.94 5.51l3.34 2.58C7.19 7.73 9.4 5.97 12 5.97Z" />
    </svg>
  )
}

function FacebookIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="18" height="18">
      <path fill="#1877F2" d="M24 12a12 12 0 1 0-13.88 11.85v-8.38H7.08V12h3.04V9.36c0-3 1.8-4.67 4.54-4.67 1.31 0 2.68.24 2.68.24v2.95h-1.5c-1.5 0-1.96.93-1.96 1.88V12h3.33l-.53 3.47h-2.8v8.38A12 12 0 0 0 24 12Z" />
    </svg>
  )
}
