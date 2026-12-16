import type { ReactNode } from 'react'
import { Globe, LogOut } from 'lucide-react'
import { Link } from '../lib/router'
import { useAuth } from '../lib/auth'
import { useI18n } from './i18n'
import './axiom.css'

/** Axiom mark: three lime books, charcoal A, lime triangle (same as the public site). */
export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden>
      <rect x="8" y="10" width="104" height="32" rx="6" fill="#C6F432" /><rect x="20" y="10" width="2.5" height="32" fill="#93B51E" /><rect x="26" y="10" width="2.5" height="32" fill="#93B51E" /><rect x="94" y="10" width="2.5" height="32" fill="#93B51E" /><rect x="100" y="10" width="2.5" height="32" fill="#93B51E" /><rect x="4" y="44" width="104" height="32" rx="6" fill="#C6F432" /><rect x="16" y="44" width="2.5" height="32" fill="#93B51E" /><rect x="22" y="44" width="2.5" height="32" fill="#93B51E" /><rect x="90" y="44" width="2.5" height="32" fill="#93B51E" /><rect x="96" y="44" width="2.5" height="32" fill="#93B51E" /><rect x="11" y="78" width="104" height="32" rx="6" fill="#C6F432" /><rect x="23" y="78" width="2.5" height="32" fill="#93B51E" /><rect x="29" y="78" width="2.5" height="32" fill="#93B51E" /><rect x="97" y="78" width="2.5" height="32" fill="#93B51E" /><rect x="103" y="78" width="2.5" height="32" fill="#93B51E" />
      <path d="M60 12 L100 108 H81 L60 58 L39 108 H20 Z" fill="#93B51E" transform="translate(0 3)" />
      <path d="M60 12 L100 108 H81 L60 58 L39 108 H20 Z" fill="#1C1C1C" />
      <path d="M60 80 L70 108 H50 Z" fill="#C6F432" />
    </svg>
  )
}

const PIXELS = Array.from({ length: 18 }, (_, i) => ({ left: `${(i * 37) % 100}%`, top: `${20 + ((i * 53) % 75)}%`, delay: `${-(i * 0.9) % 9}s` }))

/** Charcoal pixel grid with a few drifting lime pixels. */
function PixelBackdrop() {
  return (
    <div className="ax-bg" aria-hidden>
      {PIXELS.map((p, i) => <span key={i} style={{ left: p.left, top: p.top, animationDelay: p.delay }} />)}
    </div>
  )
}

/* Shared frame for /login, /dashboard, /admin: brand header, language toggle, RTL-aware root. */
export default function Shell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const { t, lang, toggle } = useI18n()
  const { session, signOut } = useAuth()

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="portal" style={{ position: 'relative', minHeight: '100vh' }}>
      <PixelBackdrop />
      <header style={{ position: 'relative', zIndex: 2, padding: '14px 16px' }}>
        <div className="glass-pill" style={{ maxWidth: wide ? 1280 : 1040, margin: '0 auto', padding: '8px 10px 8px 14px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit' }} aria-label={t.backToSite}>
            <LogoMark />
            <span style={{ fontWeight: 600, fontSize: 'var(--fs-md)', letterSpacing: '.18em', textTransform: 'uppercase' }}>{t.brand}</span>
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
