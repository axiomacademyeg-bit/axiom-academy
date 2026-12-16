import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useEffect, useState } from 'react'

const SEEN_KEY = 'pa-intro-seen'
const ease = [0.22, 1, 0.36, 1] as const
const zoomEase = [0.76, 0, 0.24, 1] as const
const TILE = 120 // logo tile size in px

function alreadySeen() {
  if (typeof window === 'undefined') return true
  try { return sessionStorage.getItem(SEEN_KEY) === '1' } catch { return false }
}

/*
 * Logo intro: the P draws itself, the teal check lands, the wordmark rises.
 * Then the logo tile becomes a window — it expands to fill the screen and the site shows through it.
 */
export default function IntroLoader({ onReveal }: { onReveal: () => void }) {
  const reduce = useReducedMotion()
  const [phase, setPhase] = useState<'draw' | 'reveal' | 'done'>(() => (alreadySeen() ? 'done' : 'draw'))
  const [size] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }))

  // Let the page start its own entrance animations as soon as the window begins to open
  useEffect(() => {
    if (phase !== 'draw' || reduce) onReveal()
  }, [phase, reduce, onReveal])

  useEffect(() => {
    if (phase === 'done' || reduce) return   // reduced motion: the overlay never renders (see below)
    try { sessionStorage.setItem(SEEN_KEY, '1') } catch { /* private mode */ }
    document.body.style.overflow = 'hidden'
    const t1 = setTimeout(() => setPhase('reveal'), 2000)
    const t2 = setTimeout(() => setPhase('done'), 3100)
    return () => { clearTimeout(t1); clearTimeout(t2); document.body.style.overflow = '' }
  }, [phase, reduce])

  const cx = size.w / 2
  const cy = size.h / 2
  const fullScale = (Math.hypot(size.w, size.h) / TILE) * 1.15
  const revealing = phase === 'reveal'

  return (
    <AnimatePresence>
      {phase !== 'done' && !reduce && (
        <motion.div
          key="intro"
          aria-hidden
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          style={{ position: 'fixed', inset: 0, zIndex: 1000, pointerEvents: revealing ? 'none' : 'auto' }}
        >
          {/* Curtain with a logo-shaped hole that grows on reveal */}
          <svg width={size.w} height={size.h} style={{ position: 'absolute', inset: 0 }}>
            <defs>
              <radialGradient id="intro-bg" cx="50%" cy="45%" r="75%">
                <stop offset="0%" stopColor="#2A2A2A" />
                <stop offset="55%" stopColor="#1C1C1C" />
                <stop offset="100%" stopColor="#22070F" />
              </radialGradient>
              <radialGradient id="intro-glow">
                <stop offset="0%" stopColor="#3A3A38" stopOpacity="0.55" />
                <stop offset="100%" stopColor="#3A3A38" stopOpacity="0" />
              </radialGradient>
              <mask id="intro-hole">
                <rect width="100%" height="100%" fill="white" />
                <g transform={`translate(${cx} ${cy})`}>
                  <motion.rect
                    x={-TILE / 2} y={-TILE / 2} width={TILE} height={TILE} rx={22}
                    fill="black"
                    initial={{ scale: 0 }}
                    animate={{ scale: revealing ? fullScale : 0 }}
                    transition={revealing ? { duration: 1.05, ease: zoomEase } : { duration: 0 }}
                  />
                </g>
              </mask>
            </defs>
            <g mask="url(#intro-hole)">
              <rect width="100%" height="100%" fill="url(#intro-bg)" />
              <motion.circle
                cx={cx} cy={cy} r={260} fill="url(#intro-glow)"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 1.4, ease }}
                style={{ transformOrigin: `${cx}px ${cy}px` }}
              />
            </g>
          </svg>

          {/* The logo mark, centred exactly over the hole */}
          <motion.svg
            width={TILE} height={TILE} viewBox="0 0 64 64"
            style={{ position: 'absolute', left: cx - TILE / 2, top: cy - TILE / 2, overflow: 'visible' }}
            initial={{ scale: 0.8, rotate: -6 }}
            animate={revealing ? { scale: fullScale * 0.35, opacity: 0, rotate: 0 } : { scale: 1, rotate: 0 }}
            transition={revealing ? { duration: 0.7, ease: zoomEase } : { duration: 0.9, ease }}
          >
            <motion.rect
              width="64" height="64" rx="12" fill="#F2F2EC"
              initial={{ opacity: 0, scale: 0.4 }}
              animate={{ opacity: revealing ? 0 : 1, scale: 1 }}
              transition={revealing ? { duration: 0.15 } : { duration: 0.5, ease }}
              style={{ transformOrigin: '32px 32px' }}
            />
            <motion.path
              d="M19.5 50V14H34a10.5 10.5 0 0 1 0 21H19.5"
              fill="none" stroke="#3A3A38" strokeWidth="7"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ delay: 0.35, duration: 0.8, ease: 'easeInOut' }}
            />
            <motion.path
              d="M36 46l7 7 13-16"
              fill="none" stroke="#3A3A38" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ delay: 1.1, duration: 0.35, ease: 'easeOut' }}
            />
          </motion.svg>

          {/* Wordmark below the tile; slides away just before the window opens */}
          <motion.div
            animate={revealing ? { opacity: 0, y: 20 } : { opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            style={{
              position: 'absolute', left: 0, right: 0, top: cy + TILE / 2 + 22,
              textAlign: 'center', lineHeight: 1.05,
            }}
          >
            <div style={{ overflow: 'hidden' }}>
              <motion.div
                initial={{ y: '110%' }}
                animate={{ y: 0 }}
                transition={{ delay: 1.2, duration: 0.6, ease }}
                style={{ fontFamily: "'Cairo', sans-serif", fontWeight: 800, fontSize: 40, color: '#F2F2EC' }}
              >
                Axiom
              </motion.div>
            </div>
            <motion.div
              initial={{ opacity: 0, letterSpacing: '0.1em' }}
              animate={{ opacity: 1, letterSpacing: '0.5em' }}
              transition={{ delay: 1.4, duration: 0.7, ease }}
              style={{ fontFamily: "'IBM Plex Mono', monospace", fontWeight: 500, fontSize: 13, color: '#C6F432', marginTop: 6, paddingLeft: '0.5em' }}
            >
              ACADEMY
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
