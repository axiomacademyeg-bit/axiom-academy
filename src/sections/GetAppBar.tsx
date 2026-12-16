import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Smartphone, X } from 'lucide-react'

const KEY = 'pa-getapp-dismissed'

/** Phone-only nudge to /app. Hidden once installed (standalone) or dismissed. Sits left of the WhatsApp button. */
export default function GetAppBar() {
  const isPhone = typeof navigator !== 'undefined' && /Android|iPhone|iPod/.test(navigator.userAgent)
  const installed = typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(KEY) === '1' } catch { return false }
  })
  if (!isPhone || installed) return null

  const dismiss = () => {
    setHidden(true)
    try { localStorage.setItem(KEY, '1') } catch { /* ignore */ }
  }

  return (
    <AnimatePresence>
      {!hidden && (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0, transition: { delay: 1.2, duration: 0.35 } }}
          exit={{ opacity: 0, y: 24 }}
          className="glass-pill"
          style={{
            position: 'fixed', left: 16, right: 96, bottom: 28, zIndex: 60,
            display: 'flex', alignItems: 'center', gap: 6, padding: '6px 6px 6px 14px', borderRadius: 999,
          }}
        >
          <a href="/app" style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, color: '#F2F2EC', textDecoration: 'none', fontWeight: 700, fontSize: 14.5 }}>
            <Smartphone size={18} color="#C6F432" aria-hidden />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Get the app</span>
            <span style={{ marginInlineStart: 'auto', padding: '7px 14px', borderRadius: 999, background: '#3A3A38', fontSize: 13 }}>Install</span>
          </a>
          <button onClick={dismiss} aria-label="Dismiss" style={{ all: 'unset', cursor: 'pointer', display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 999, color: '#DADAD2' }}>
            <X size={16} />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
