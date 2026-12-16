import { useScroll, useTransform, motion, AnimatePresence } from 'framer-motion'
import { useState } from 'react'
import { Menu, Smartphone, X } from 'lucide-react'
import NeonButton from '../components/NeonButton'
import { CONTENT } from '../content'

export default function Navbar() {
  const { scrollY } = useScroll()
  const [mobileOpen, setMobileOpen] = useState(false)

  const bgOpacity = useTransform(scrollY, [0, 80], [0, 1])
  const borderOpacity = useTransform(scrollY, [0, 80], [0, 1])

  return (
    <motion.header
      style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 50 }}
    >
      {/* Glass background fades in on scroll */}
      <motion.div
        className="glass-pill"
        style={{
          position: 'absolute',
          top: 10,
          left: 'max(12px, calc(50% - 600px))',
          right: 'max(12px, calc(50% - 600px))',
          bottom: 'auto',
          height: 60,
          borderRadius: 999,
          opacity: bgOpacity,
        }}
      />
      <motion.div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: '1px',
          background: 'transparent',
          opacity: borderOpacity,
        }}
      />

      <div
        style={{
          position: 'relative',
          maxWidth: '1200px',
          margin: '0 auto',
          padding: '0 24px',
          height: '80px',
          paddingTop: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        {/* Logo */}
        <a
          href="#"
          style={{ display: 'flex', alignItems: 'center', gap: 12, textDecoration: 'none' }}
          aria-label="Axiom Academy home"
        >
          <svg width="38" height="38" viewBox="0 0 64 64" aria-hidden>
            <rect width="64" height="64" rx="8" fill="#F2F2EC" />
            <path d="M19.5 50V14H34a10.5 10.5 0 0 1 0 21H19.5" fill="none" stroke="#3A3A38" strokeWidth="7" />
            <path d="M36 46l7 7 13-16" fill="none" stroke="#3A3A38" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.05 }}>
            <span style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 20, color: '#F2F2EC' }}>Axiom</span>
            <span style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 500, fontSize: 9.5, letterSpacing: '0.34em', color: '#C6F432' }}>ACADEMY</span>
          </span>
        </a>

        {/* Desktop nav */}
        <nav
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '32px',
          }}
          className="hidden-mobile"
        >
          {CONTENT.nav.links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              style={{
                color: '#DADAD2',
                textDecoration: 'none',
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 500,
                fontSize: '14px',
                letterSpacing: '0.03em',
                textTransform: 'uppercase',
                transition: 'color 0.2s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.color = '#C6F432')}
              onMouseLeave={(e) => (e.currentTarget.style.color = '#DADAD2')}
            >
              {link.label}
            </a>
          ))}
          <a href="/ar" style={{ color: '#C6F432', textDecoration: 'none', fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: 14 }}>العربية</a>
          <a href="/app" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#C6F432', textDecoration: 'none', fontWeight: 600, fontSize: 14 }}><Smartphone size={16} aria-hidden /> Get the app</a>
          <a href="/login" style={{ color: '#F2F2EC', textDecoration: 'none', fontWeight: 600, fontSize: 14 }}>Log in</a>
          <NeonButton variant="solid" href={CONTENT.nav.ctaHref}>
            {CONTENT.nav.cta}
          </NeonButton>
        </nav>

        {/* Mobile hamburger */}
        <button
          onClick={() => setMobileOpen((v) => !v)}
          style={{
            display: 'none',
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: '#C6F432',
            padding: '8px',
          }}
          className="mobile-menu-btn"
          aria-label="Toggle menu"
        >
          {mobileOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* Mobile menu */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            style={{
              position: 'relative',
              background: 'rgba(42,10,20,0.97)',
              backdropFilter: 'blur(20px)',
              borderBottom: '1px solid rgba(108,198,211,0.15)',
              padding: '16px 24px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            {CONTENT.nav.links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                style={{
                  color: '#DADAD2',
                  textDecoration: 'none',
                  fontFamily: "'Cairo', sans-serif",
                  fontWeight: 500,
                  fontSize: '15px',
                  padding: '8px 0',
                  borderBottom: '1px solid rgba(108,198,211,0.08)',
                }}
              >
                {link.label}
              </a>
            ))}
            <a href="/ar" onClick={() => setMobileOpen(false)} style={{ color: '#C6F432', textDecoration: 'none', fontFamily: "'Cairo', sans-serif", fontWeight: 700, fontSize: 16 }}>العربية</a>
            <a href="/app" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: '#C6F432', textDecoration: 'none', fontWeight: 600, fontSize: 16 }}><Smartphone size={18} aria-hidden /> Get the app</a>
            <a href="/login" style={{ color: '#F2F2EC', textDecoration: 'none', fontWeight: 600, fontSize: 16 }}>Log in</a>
            <NeonButton variant="solid" href={CONTENT.nav.ctaHref} onClick={() => setMobileOpen(false)}>
              {CONTENT.nav.cta}
            </NeonButton>
          </motion.div>
        )}
      </AnimatePresence>

      <style>{`
        @media (max-width: 768px) {
          .hidden-mobile { display: none !important; }
          .mobile-menu-btn { display: block !important; }
        }
      `}</style>
    </motion.header>
  )
}
