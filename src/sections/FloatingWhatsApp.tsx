import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { MessageCircle, X } from 'lucide-react'
import { CONTENT } from '../content'
import { WHATSAPP, whatsappUrl } from '../config'

export default function FloatingWhatsApp() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    if (open) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const options = CONTENT.whatsappPopover.options

  return (
    <div
      ref={ref}
      style={{
        position: 'fixed',
        bottom: '24px',
        right: '24px',
        zIndex: 200,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: '12px',
      }}
    >
      {/* Popover */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.95 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            style={{
              background: 'rgba(42,10,20,0.97)',
              backdropFilter: 'blur(24px)',
              border: '1px solid rgba(108,198,211,0.25)',
              borderRadius: '20px',
              padding: '20px',
              minWidth: '220px',
              boxShadow: '0 16px 48px rgba(0,0,0,0.6), 0 0 32px rgba(108,198,211,0.1)',
            }}
          >
            <p
              style={{
                fontFamily: "'Cairo', sans-serif",
                fontWeight: 700,
                fontSize: '12px',
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                color: '#DADAD2',
                marginBottom: '14px',
              }}
            >
              {CONTENT.whatsappPopover.title}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {options.map((opt) => (
                <a
                  key={opt.key}
                  href={whatsappUrl(
                    WHATSAPP[opt.key],
                    'Hello, I found you through Axiom Academy website.'
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '12px 14px',
                    borderRadius: '12px',
                    background: 'rgba(108,198,211,0.06)',
                    border: '1px solid rgba(108,198,211,0.12)',
                    textDecoration: 'none',
                    transition: 'background 0.2s ease, border-color 0.2s ease',
                  }}
                  onMouseEnter={(e) => {
                    ;(e.currentTarget as HTMLElement).style.background = 'rgba(108,198,211,0.12)'
                    ;(e.currentTarget as HTMLElement).style.borderColor = 'rgba(108,198,211,0.3)'
                  }}
                  onMouseLeave={(e) => {
                    ;(e.currentTarget as HTMLElement).style.background = 'rgba(108,198,211,0.06)'
                    ;(e.currentTarget as HTMLElement).style.borderColor = 'rgba(108,198,211,0.12)'
                  }}
                >
                  <span style={{ fontSize: '22px' }}>{opt.flag}</span>
                  <span
                    style={{
                      fontFamily: "'Cairo', sans-serif",
                      fontSize: '14px',
                      fontWeight: 500,
                      color: '#F2F2EC',
                    }}
                  >
                    {opt.label}
                  </span>
                  <MessageCircle size={14} color="#C6F432" style={{ marginLeft: 'auto' }} />
                </a>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main button */}
      <motion.button
        onClick={() => setOpen((v) => !v)}
        animate={
          open
            ? { scale: 1 }
            : {
                scale: [1, 1.08, 1],
                transition: { duration: 2, repeat: Infinity, ease: 'easeInOut' },
              }
        }
        whileHover={{ scale: 1.12 }}
        whileTap={{ scale: 0.95 }}
        aria-label="Open WhatsApp contact options"
        style={{
          width: 'clamp(52px, 8vw, 60px)',
          height: 'clamp(52px, 8vw, 60px)',
          borderRadius: '50%',
          background: 'rgba(108,198,211,0.12)',
          border: '1px solid rgba(108,198,211,0.4)',
          backdropFilter: 'blur(12px)',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 0 24px rgba(108,198,211,0.25)',
        }}
      >
        <AnimatePresence mode="wait">
          {open ? (
            <motion.span
              key="close"
              initial={{ rotate: -90, opacity: 0 }}
              animate={{ rotate: 0, opacity: 1 }}
              exit={{ rotate: 90, opacity: 0 }}
              transition={{ duration: 0.18 }}
            >
              <X size={22} color="#C6F432" />
            </motion.span>
          ) : (
            <motion.span
              key="wa"
              initial={{ rotate: 90, opacity: 0 }}
              animate={{ rotate: 0, opacity: 1 }}
              exit={{ rotate: -90, opacity: 0 }}
              transition={{ duration: 0.18 }}
            >
              <MessageCircle size={22} color="#C6F432" />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
    </div>
  )
}
