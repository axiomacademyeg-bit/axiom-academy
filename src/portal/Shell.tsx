import type { ReactNode } from 'react'
import { Globe, LogOut } from 'lucide-react'
import Background from '../components/Background'
import { Link } from '../lib/router'
import { useAuth } from '../lib/auth'
import { useI18n } from './i18n'

export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="12" fill="#F2F2EC" />
      <path d="M19.5 50V14H34a10.5 10.5 0 0 1 0 21H19.5" fill="none" stroke="#3A3A38" strokeWidth="7" />
      <path d="M36 46l7 7 13-16" fill="none" stroke="#3A3A38" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/* Shared frame for /login, /dashboard, /admin: brand header, language toggle, RTL-aware root. */
export default function Shell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { t, lang, toggle } = useI18n()
  const { session, signOut } = useAuth()

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="portal" style={{ position: 'relative', minHeight: '100vh' }}>
      <Background />
      <header style={{ position: 'relative', zIndex: 2, padding: '14px 16px' }}>
        <div className="glass-pill" style={{ maxWidth: wide ? 1280 : 1040, margin: '0 auto', borderRadius: 999, padding: '8px 10px 8px 14px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit' }} aria-label={t.backToSite}>
            <LogoMark />
            <span style={{ fontWeight: 800, fontSize: 'var(--fs-md)' }}>{t.brand}</span>
          </Link>
          <span style={{ flex: 1 }} />
          <button className="portal-btn ghost" onClick={toggle} aria-label="Language">
            <Globe size={16} /> {t.lang}
          </button>
          {session && (
            <button className="portal-btn ghost" onClick={signOut}>
              <LogOut size={16} style={{ transform: lang === 'ar' ? 'scaleX(-1)' : undefined }} /> <span className="hide-sm">{t.signOut}</span>
            </button>
          )}
        </div>
      </header>
      <main style={{ position: 'relative', zIndex: 2, maxWidth: wide ? 1280 : 1040, margin: '0 auto', padding: '12px 16px 64px' }}>
        {children}
      </main>
    </div>
  )
}

export function Card({ title, action, children }: { title?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="glass-card" style={{ padding: 'clamp(16px, 2.5vw, 24px)', marginBottom: 20 }}>
      {(title || action) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
          {title && <h2 style={{ fontSize: 'var(--fs-md)', fontWeight: 700 }}>{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--fs-base)' }}>{children}</p>
}

export function Badge({ tone = 'teal', children }: { tone?: 'teal' | 'rose' | 'amber' | 'muted' | 'green'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function CenterMessage({ children }: { children: ReactNode }) {
  return <div style={{ minHeight: '50vh', display: 'grid', placeItems: 'center', textAlign: 'center', color: 'var(--color-text-muted)' }}>{children}</div>
}
